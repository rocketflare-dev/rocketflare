/**
 * `Cloudflare.Env`-shaped test bindings: in-memory KV, a 404 ASSETS fetcher, the database
 * for the driver `.env.test` selects (a HYPERDRIVE stub pointing at the test Postgres under
 * `postgres`; `DATABASE_URL` + `NEON_LOCAL_PROXY` under `neon`), a recording Queue, an in-memory R2 bucket, a recording DO namespace,
 * a recording Workers AI stub, a recording Workflow namespace, and vars from `process.env` (loaded
 * from .env.test by dotenv-cli). The AI stub also answers `toMarkdown` (uploads). Tests may
 * read `process.env`; `src/` may not.
 *
 * Also `createExecutionContext()` — `waitUntil` collects promises so `waitOnExecutionContext`
 * can drain them; this is how the per-request DB close (middleware/database.ts) is awaited.
 *
 * This file is the Cloudflare platform's testing entry, not the test kit's: every binding a test
 * env carries is faked and read HERE (`stubs(env)`, the members built over the fakes, and
 * `scriptPlatformChat`, which scripts the Workers AI fake). The test kit hands these on and reads
 * no binding itself; the neutral fakes it builds on are kit-core's (`./runs`, `./storage`, …).
 */

import { deterministicEmbedding } from '@rocketflare/kit-ai/models/internal/deterministic-embedding'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type {
  Locks,
  ModelRuntime,
  RateLimiter,
  RealtimeHub,
  RunEngine,
} from '@rocketflare/kit-core/platform/types'
import {
  headersOfRawEmail,
  type InboundEmailInit,
} from '@rocketflare/kit-core/testing/internal/email'
import {
  type RecordedDelivery,
  recordDelivery,
} from '@rocketflare/kit-core/testing/internal/jobs-queue'
import {
  decisionAnswer,
  defaultChatAnswer,
  rerankAnswer,
  workersAiChatAnswer,
} from '@rocketflare/kit-core/testing/internal/models'
import { RecordingRunEngine } from '@rocketflare/kit-core/testing/internal/runs'
import { kvLocks, kvRateLimiter } from '../../internal/rate-limits'
import { createNotificationsHub } from '../../notifications-hub'
import { cloudflareRealtime, type HubBindings } from '../../realtime'
import { cloudflareRuns, type RunBindings } from '../../runs'

// ---- KV -----------------------------------------------------------------------------------

interface KvEntry {
  value: string
  expiresAt?: number
  metadata?: unknown
}

/** Enough of KVNamespace for rate limiting and operation locks. */
export class MemoryKV {
  readonly store = new Map<string, KvEntry>()

  private live(key: string): KvEntry | undefined {
    const entry = this.store.get(key)
    if (!entry) return undefined
    if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
      this.store.delete(key)
      return undefined
    }
    return entry
  }

  async get(key: string, type?: string | { type?: string }): Promise<unknown> {
    const entry = this.live(key)
    if (!entry) return null
    const t = typeof type === 'string' ? type : type?.type
    if (t === 'json') return JSON.parse(entry.value)
    if (t === 'arrayBuffer') return new TextEncoder().encode(entry.value).buffer
    return entry.value
  }

  async getWithMetadata(key: string, type?: string) {
    const entry = this.live(key)
    return {
      value: entry ? await this.get(key, type) : null,
      metadata: entry?.metadata ?? null,
      cacheStatus: null,
    }
  }

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream,
    options?: { expirationTtl?: number; expiration?: number; metadata?: unknown }
  ): Promise<void> {
    const text =
      typeof value === 'string'
        ? value
        : value instanceof ArrayBuffer
          ? new TextDecoder().decode(value)
          : ArrayBuffer.isView(value)
            ? new TextDecoder().decode(value)
            : await new Response(value).text()
    const expiresAt = options?.expirationTtl
      ? Date.now() + options.expirationTtl * 1000
      : options?.expiration
        ? options.expiration * 1000
        : undefined
    this.store.set(key, { value: text, expiresAt, metadata: options?.metadata })
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key)
  }

  async list(options?: { prefix?: string; limit?: number; cursor?: string }) {
    const prefix = options?.prefix ?? ''
    const keys = [...this.store.keys()]
      .filter(k => k.startsWith(prefix) && this.live(k))
      .sort()
      .slice(0, options?.limit ?? 1000)
      .map(name => ({
        name,
        expiration: this.store.get(name)?.expiresAt,
        metadata: this.store.get(name)?.metadata,
      }))
    return { keys, list_complete: true as const, cacheStatus: null }
  }
}

// ---- Queue ---------------------------------------------------------------------------------

export interface RecordedMessage<T = unknown> {
  body: T
  options?: unknown
}

/**
 * Records `send`/`sendBatch` calls so tests can assert what routes enqueued: one entry per message,
 * `options` the delay it waits (`{ delaySeconds }`; a send's options as given). As Queues does, a
 * body is serialised at the send (a structured clone: mutating the sent object afterwards changes
 * nothing recorded, and a body Queues cannot serialise throws), and in a batch a message's own
 * `delaySeconds` wins over the call's.
 */
export class RecordingQueue<T = unknown> {
  readonly messages: RecordedMessage<T>[] = []
  async send(body: T, options?: QueueSendOptions): Promise<void> {
    this.messages.push({ body: structuredClone(body), options })
  }
  async sendBatch(
    messages: Iterable<{ body: T; delaySeconds?: number }>,
    options?: QueueSendBatchOptions
  ): Promise<void> {
    const recorded = [...messages].map(m => {
      const delaySeconds = m.delaySeconds ?? options?.delaySeconds
      return {
        body: structuredClone(m.body),
        options: delaySeconds === undefined ? undefined : { delaySeconds },
      }
    })
    this.messages.push(...recorded)
  }
  /**
   * Everything sent so far, delivered once as the Workers runtime hands a consumer a
   * `MessageBatch` (`queue` is its name): give `batch` to the queue entry, then read how each
   * message was settled from `outcomes`. Nothing is taken off `messages`.
   */
  deliver(queue = 'jobs'): RecordedDelivery<MessageBatch<T>> {
    const timestamp = new Date()
    const { messages, outcomes } = recordDelivery(
      this.messages.map(m => structuredClone(m.body)),
      message => ({ ...message, timestamp }) as unknown as Message<T>
    )
    const batch = {
      queue,
      messages,
      ackAll: () => {
        for (const message of messages) message.ack()
      },
      retryAll: (options?: QueueRetryOptions) => {
        for (const message of messages) message.retry(options)
      },
    } as unknown as MessageBatch<T>
    return { batch, outcomes }
  }
  clear(): void {
    this.messages.length = 0
  }
}

// ---- R2 -----------------------------------------------------------------------------------

interface R2Entry {
  body: Uint8Array
  httpMetadata?: R2HTTPMetadata
  customMetadata?: Record<string, string>
  uploaded: Date
  /** A digest of the bytes, as R2's is (MD5 there): new bytes, new etag. */
  etag: string
}

/** Hex SHA-256 of the bytes, cut to MD5's length: an etag that changes exactly when they do. */
async function digestOf(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
  return [...digest.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** R2 lists keys in byte order; `localeCompare` would disagree with the cursor's `>`. */
const byKey = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0)

/** R2's "only if absent": `etagDoesNotMatch: '*'`, or the `If-None-Match: *` header. */
function onlyIfAbsent(cond: R2Conditional | Headers): boolean {
  if (cond instanceof Headers)
    return cond.get('if-none-match') === '*' && [...cond.keys()].length === 1
  const keys = Object.keys(cond).filter(k => cond[k as keyof R2Conditional] !== undefined)
  return keys.length === 1 && cond.etagDoesNotMatch === '*'
}

/** Enough of R2Bucket for `storage.ts`: put/get/head/delete/list. */
export class MemoryR2Bucket {
  readonly objects = new Map<string, R2Entry>()

  /** A fresh object per call, as each R2 answer is: nothing in it aliases what is stored. */
  private toObject(key: string, e: R2Entry): R2Object {
    return {
      key,
      size: e.body.byteLength,
      etag: e.etag,
      httpEtag: `"${e.etag}"`,
      uploaded: new Date(e.uploaded),
      httpMetadata: { ...e.httpMetadata },
      customMetadata: { ...e.customMetadata },
      version: '1',
      checksums: {} as R2Checksums,
      storageClass: 'Standard',
      writeHttpMetadata: (headers: Headers) => {
        if (e.httpMetadata?.contentType) headers.set('content-type', e.httpMetadata.contentType)
      },
    } as unknown as R2Object
  }

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
    options?: {
      httpMetadata?: R2HTTPMetadata | Headers
      customMetadata?: Record<string, string>
      onlyIf?: R2Conditional | Headers
    }
  ): Promise<R2Object | null> {
    const body =
      value === null
        ? new Uint8Array()
        : typeof value === 'string'
          ? new TextEncoder().encode(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value.slice(0))
            : ArrayBuffer.isView(value)
              ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
              : new Uint8Array(await new Response(value as ReadableStream | Blob).arrayBuffer())
    const httpMetadata =
      options?.httpMetadata instanceof Headers
        ? { contentType: options.httpMetadata.get('content-type') ?? undefined }
        : options?.httpMetadata
    // Copies, as R2 serialises them at the call: the caller's objects stay the caller's.
    const entry: R2Entry = {
      body,
      httpMetadata: httpMetadata && { ...httpMetadata },
      customMetadata: options?.customMetadata && { ...options.customMetadata },
      uploaded: new Date(),
      etag: await digestOf(body),
    }
    // Checked at the write itself, after the body is in, as R2 does: two puts racing on "only if
    // absent" cannot both land. Only that condition is modelled; any other is refused loudly.
    if (options?.onlyIf) {
      if (!onlyIfAbsent(options.onlyIf)) {
        throw new Error('MemoryR2Bucket.put: only `onlyIf` "absent" is modelled')
      }
      if (this.objects.has(key)) return null
    }
    this.objects.set(key, entry)
    return this.toObject(key, entry)
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const e = this.objects.get(key)
    if (!e) return null
    const obj = this.toObject(key, e) as unknown as Record<string, unknown>
    const bytes = e.body.slice()
    return {
      ...obj,
      body: new Response(bytes as unknown as BodyInit).body,
      bodyUsed: false,
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      text: async () => new TextDecoder().decode(bytes),
      json: async () => JSON.parse(new TextDecoder().decode(bytes)),
      blob: async () => new Blob([bytes as unknown as BlobPart]),
      bytes: async () => bytes,
    } as unknown as R2ObjectBody
  }

  async head(key: string): Promise<R2Object | null> {
    const e = this.objects.get(key)
    return e ? this.toObject(key, e) : null
  }

  async delete(keys: string | string[]): Promise<void> {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.objects.delete(k)
  }

  /**
   * Honours `cursor` and `limit` the way R2 does — the cursor is the LAST key of the page, and
   * `truncated` says whether another page follows. Faithful here because a bulk delete pages
   * through a prefix, and a stub that always answers one untruncated page would make a broken
   * paging loop look correct.
   */
  async list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<R2Objects> {
    const prefix = options?.prefix ?? ''
    const limit = options?.limit ?? 1000
    const matching = [...this.objects.entries()].filter(([k]) => k.startsWith(prefix)).sort(byKey)
    const after = options?.cursor
    const start = after ? matching.findIndex(([k]) => k > after) : 0
    const page = start < 0 ? [] : matching.slice(start, start + limit)
    const truncated = start >= 0 && start + page.length < matching.length
    const objects = page.map(([k, e]) => this.toObject(k, e))
    return {
      objects,
      truncated,
      cursor: truncated ? page[page.length - 1]?.[0] : undefined,
      delimitedPrefixes: [],
    } as unknown as R2Objects
  }
}

// ---- Durable Object namespace ---------------------------------------------------------------

export interface RecordedBroadcast {
  tenantId: string
  args: unknown[]
}

/**
 * Stub `NOTIFICATIONS_HUB` namespace. `idFromName(tenantId).get()` returns a stub whose
 * RPC methods (`broadcast`, `broadcastToUser`, …) record their calls in `broadcasts` so route tests
 * can assert "a nudge was sent to tenant X" without a real Durable Object. `fetch` answers 501.
 */
export class RecordingDurableObjectNamespace {
  readonly broadcasts: RecordedBroadcast[] = []
  /** The jurisdiction of every id `get` was handed, in order (`undefined`: none). */
  readonly reachedIn: (string | undefined)[] = []
  idFromName(name: string) {
    return { toString: () => name, name, equals: (o: { name?: string }) => o.name === name }
  }
  /** The namespace inside a jurisdiction: its ids carry it, and `get` records it. */
  jurisdiction(jurisdiction: string) {
    const idFromName = (name: string) => ({ ...this.idFromName(name), jurisdiction })
    return {
      idFromName,
      newUniqueId: () => idFromName(crypto.randomUUID()),
      idFromString: idFromName,
      get: (id: { name: string; jurisdiction?: string }) => this.get(id),
    }
  }
  newUniqueId() {
    return this.idFromName(crypto.randomUUID())
  }
  idFromString(id: string) {
    return this.idFromName(id)
  }
  get(id: { name: string; jurisdiction?: string }) {
    this.reachedIn.push(id.jurisdiction)
    const record =
      (method: string) =>
      async (...args: unknown[]) => {
        this.broadcasts.push({ tenantId: id.name, args: [method, ...args] })
        return { delivered: 0 }
      }
    return new Proxy(
      {
        id,
        name: id.name,
        fetch: async () => new Response('DO stub', { status: 501 }),
      } as Record<string, unknown>,
      { get: (t, prop: string) => (prop in t ? t[prop] : record(prop)) }
    )
  }
  clear(): void {
    this.broadcasts.length = 0
    this.reachedIn.length = 0
  }
}

// ---- Durable Object namespace hosting the real hub ------------------------------------------

/**
 * One end of a fake `WebSocketPair`: what one end sends, the other end's `frames` receive; closing
 * either end closes both with that code. `send` on a closed end throws, as the runtime's does.
 */
export class FakeWebSocket {
  /** The text frames this end received, in order. */
  readonly frames: string[] = []
  /** The close code; `null` while open. */
  closeCode: number | null = null
  private attachment: unknown = null
  peer: FakeWebSocket | null = null

  get open(): boolean {
    return this.closeCode === null
  }

  send(data: string): void {
    if (!this.open) throw new TypeError('WebSocket send() after close')
    this.peer?.frames.push(data)
  }

  close(code = 1000, _reason = ''): void {
    if (!this.open) return
    this.closeCode = code
    this.peer?.close(code)
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value)
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.attachment)
  }
}

/** `new WebSocketPair()`: `[client, server]`, each the other's peer. */
class FakeWebSocketPair {
  0: FakeWebSocket
  1: FakeWebSocket
  constructor() {
    this[0] = new FakeWebSocket()
    this[1] = new FakeWebSocket()
    this[0].peer = this[1]
    this[1].peer = this[0]
  }
}

/**
 * The `Response` workerd builds: a `101` carries the client end as `webSocket` (undici refuses a
 * status below 200, so it is built as a 200 and reports 101).
 */
function workersResponse(Base: typeof Response): typeof Response {
  return class extends Base {
    readonly webSocket: WebSocket | null = null
    private readonly upgradeStatus: number | null = null
    constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: FakeWebSocket }) {
      const upgrade = init?.status === 101
      super(upgrade ? null : body, upgrade ? { ...init, status: 200 } : init)
      if (upgrade) {
        this.upgradeStatus = 101
        this.webSocket = (init?.webSocket ?? null) as unknown as WebSocket | null
      }
    }
    get status(): number {
      return this.upgradeStatus ?? super.status
    }
  } as unknown as typeof Response
}

/**
 * Run `fn` with the Workers globals the hub class reaches for (`WebSocketPair`,
 * `WebSocketRequestResponsePair`, a `Response` that can carry a 101). `fn` must construct them
 * before its first `await`: the globals are put back as soon as it returns.
 */
function withWorkersGlobals<T>(fn: () => T): T {
  const scope = globalThis as Record<string, unknown>
  const saved = {
    Response: scope.Response,
    WebSocketPair: scope.WebSocketPair,
    WebSocketRequestResponsePair: scope.WebSocketRequestResponsePair,
  }
  scope.Response = workersResponse(saved.Response as typeof Response)
  scope.WebSocketPair = FakeWebSocketPair
  scope.WebSocketRequestResponsePair ??= class {
    constructor(
      readonly request: string,
      readonly response: string
    ) {}
  }
  try {
    return fn()
  } finally {
    Object.assign(scope, saved)
  }
}

/**
 * A `NOTIFICATIONS_HUB` namespace that HOSTS the app's real hub class: one object per name, built
 * over a fake `DurableObjectState` whose `getWebSockets(tag)` answers the open sockets it accepted
 * (the runtime drops a closed one), reached by RPC (arguments and results copied, as RPC
 * serialises them) and by `fetch` for the upgrade, whose 101 carries the client end of a
 * `FakeWebSocket` pair as `webSocket`. `createTestEnv({ NOTIFICATIONS_HUB: new HostedHubNamespace()
 * })` puts it in an env; the realtime conformance suite runs the Cloudflare hub over it.
 */
export class HostedHubNamespace {
  private readonly objects = new Map<string, Record<string, unknown>>()

  idFromName(name: string) {
    return { toString: () => name, name, equals: (o: { name?: string }) => o.name === name }
  }

  /** One host for every jurisdiction: a jurisdiction changes where an object runs, not what it does. */
  jurisdiction(_jurisdiction: string) {
    return this
  }

  /** The sockets the hub object for `name` accepted, server ends, open or not. */
  readonly sockets = new Map<string, { socket: FakeWebSocket; tags: string[] }[]>()

  get(id: { name: string }) {
    const hub = this.objectFor(id.name)
    return new Proxy(hub, {
      get: (target, prop: string) => {
        if (prop === 'fetch') {
          return (request: Request) =>
            withWorkersGlobals(() => (target.fetch as (r: Request) => Promise<Response>)(request))
        }
        const member = target[prop]
        if (typeof member !== 'function') return member
        return async (...args: unknown[]) =>
          structuredClone(await member.apply(target, structuredClone(args)))
      },
    })
  }

  private objectFor(name: string): Record<string, unknown> {
    const existing = this.objects.get(name)
    if (existing) return existing
    const accepted: { socket: FakeWebSocket; tags: string[] }[] = []
    this.sockets.set(name, accepted)
    const ctx = {
      setWebSocketAutoResponse: () => {},
      acceptWebSocket: (socket: FakeWebSocket, tags: string[]) => {
        accepted.push({ socket, tags: [...tags] })
      },
      getWebSockets: (tag?: string) =>
        accepted
          .filter(({ socket, tags }) => socket.open && (tag === undefined || tags.includes(tag)))
          .map(({ socket }) => socket),
    }
    class Hub extends createNotificationsHub() {}
    const hub = withWorkersGlobals(
      () => new Hub(ctx as unknown as DurableObjectState, {})
    ) as unknown as Record<string, unknown>
    this.objects.set(name, hub)
    return hub
  }
}

// ---- Workers AI ------------------------------------------------------------------------------

export interface RecordedAiRun {
  model: string
  inputs: Record<string, unknown>
}

export interface RecordedConversion {
  name: string
  type: string
  size: number
}

/** The platform's `ConversionResponse` shape (see `@rocketflare/kit-ai/models/types` `MarkdownConversion`). */
export type FakeConversion =
  | {
      id: string
      name: string
      mimeType: string
      format: 'markdown' | 'text'
      tokens: number
      data: string
    }
  | { id: string; name: string; mimeType: string; format: 'error'; error: string }

/**
 * Stub `AI` binding: `run()` records the call and answers an embeddings-shaped
 * `{ shape, data }` of deterministic 1024-dim vectors (one per input text) so `resolveEmbeddings`'s
 * `workers_ai` branch is testable without the platform. Override `respond` to shape other models.
 * `toMarkdown()` (uploads) records `{ name, type, size }` in `conversions` and answers markdown
 * made of the blob's bytes decoded as text — so a fixture "PDF" is just text typed
 * `application/pdf`; override `convert` for `format: 'error'` or a thrown outage.
 */
export class RecordingAi {
  readonly runs: RecordedAiRun[] = []
  readonly conversions: RecordedConversion[] = []
  convert: (doc: { name: string; blob: Blob }) => Promise<FakeConversion> = async doc => ({
    id: crypto.randomUUID(),
    name: doc.name,
    mimeType: doc.blob.type,
    format: 'markdown',
    tokens: Math.ceil(doc.blob.size / 4),
    data: `# ${doc.name}\n\n${await doc.blob.text()}`,
  })
  async toMarkdown(doc: { name: string; blob: Blob }): Promise<FakeConversion> {
    this.conversions.push({ name: doc.name, type: doc.blob.type, size: doc.blob.size })
    return this.convert(doc)
  }
  /**
   * Default answers: a chat call (`inputs.messages`) gets `{ response: 'ok', usage }`, and with
   * `stream: true` the same turn as Workers AI streams it (an SSE byte stream ending
   * `data: [DONE]`); an embeddings call (`inputs.text`) gets deterministic 1024-dim vectors, and a
   * rerank call (`inputs.contexts`, `@cf/baai/bge-reranker-base`) scores the contexts in the order
   * given — descending, inside [0, 1], at most `top_k` — so the stub reranker never changes a
   * search's order. A test that needs a real reordering overrides `respond`. A decision call
   * (`inputs.questions`) is answered undecided (`decisionAnswer`).
   */
  respond: (model: string, inputs: Record<string, unknown>) => unknown = (_model, inputs) => {
    if (Array.isArray(inputs.messages)) return defaultChatAnswer(inputs)
    if (Array.isArray(inputs.contexts)) return rerankAnswer(inputs)
    if (inputs.questions) return decisionAnswer(inputs)
    const text = inputs.text
    const texts = Array.isArray(text) ? text : [String(text ?? '')]
    return {
      shape: [texts.length, 1024],
      data: texts.map(t => deterministicEmbedding(String(t))),
    }
  }
  async run(model: string, inputs: Record<string, unknown>): Promise<unknown> {
    this.runs.push({ model, inputs })
    return this.respond(model, inputs)
  }
  clear(): void {
    this.runs.length = 0
    this.conversions.length = 0
  }
}

/** One model turn of {@link scriptPlatformChat}: what the platform model answers. */
export interface PlatformChatTurn {
  text?: string
  toolCalls?: Array<{ id?: string; name: string; input: unknown }>
  usage?: { inputTokens: number; outputTokens: number }
}

/** What the platform model was asked, one entry per chat call. */
export interface PlatformChatCall {
  model: string
  messages: unknown[]
  tools: unknown[]
}

/**
 * Script the PLATFORM chat model — the `AI` binding's stub — so a request resolves a real chat
 * client through the real seam (`resolveChat` → `platformChat` → the Workers AI adapter) and no
 * module needs `vi.mock`. The way a plugin's test drives `streamChat` (or anything else that
 * resolves chat) with a deterministic model. Turns are answered in order and the last one repeats,
 * in Workers AI's shape: whole, or streamed as SSE when the call asks to stream
 * (`workersAiChatAnswer`, the same answers the neutral runtime's `script` gives). Embeddings calls
 * keep the stub's deterministic vectors. Returns the recorded chat calls.
 *
 * Needs `env.AI` (the default `createTestEnv()` has it) and no `ANTHROPIC_API_KEY` (the platform
 * prefers that key); a tenant `ai_configs` row would answer instead of the platform.
 */
export function scriptPlatformChat(
  env: { AI?: unknown },
  script: PlatformChatTurn[] | ((call: PlatformChatCall, index: number) => PlatformChatTurn)
): PlatformChatCall[] {
  const ai = env.AI as
    | { respond: (model: string, inputs: Record<string, unknown>) => unknown }
    | undefined
  if (!ai) throw new Error('scriptPlatformChat: the env has no AI binding')
  const calls: PlatformChatCall[] = []
  const fallback = ai.respond.bind(ai)
  ai.respond = (model, inputs) => {
    if (!Array.isArray(inputs.messages)) return fallback(model, inputs)
    const call: PlatformChatCall = {
      model,
      messages: inputs.messages,
      tools: Array.isArray(inputs.tools) ? inputs.tools : [],
    }
    const index = calls.length
    calls.push(call)
    const turn =
      typeof script === 'function'
        ? script(call, index)
        : (script[index] ?? script[script.length - 1] ?? {})
    return workersAiChatAnswer(turn, index, inputs)
  }
  return calls
}

// ---- Email ---------------------------------------------------------------------------------

/**
 * The message Cloudflare Email Routing hands the Worker's `email` entry (`ForwardableEmailMessage`),
 * built from an envelope and the raw RFC 822 text: the envelope, the headers parsed from the raw
 * message, `raw` streaming its UTF-8 bytes once, and the runtime's own members (`canBeForwarded`,
 * `reply`; `forward` resolving to a send result). What the handler answered is recorded:
 * `rejected` (the reason, or null), `forwarded` (each forward) and `replies`.
 */
export class MemoryForwardableEmail {
  readonly from: string
  readonly to: string
  readonly headers: Headers
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  readonly canBeForwarded = true
  rejected: string | null = null
  readonly forwarded: { rcptTo: string; headers: Record<string, string> }[] = []
  readonly replies: unknown[] = []

  constructor(init: InboundEmailInit) {
    this.from = init.from
    this.to = init.to
    this.headers = headersOfRawEmail(init.raw)
    const bytes = new TextEncoder().encode(init.raw)
    this.rawSize = bytes.byteLength
    this.raw = new Response(bytes).body as ReadableStream<Uint8Array>
  }

  setReject(reason: string): void {
    this.rejected = reason
  }

  async forward(rcptTo: string, headers?: Headers): Promise<EmailSendResult> {
    this.forwarded.push({ rcptTo, headers: Object.fromEntries(headers ?? []) })
    return { messageId: `<${crypto.randomUUID()}@forward.test>` }
  }

  async reply(message: unknown): Promise<EmailSendResult> {
    this.replies.push(message)
    return { messageId: `<${crypto.randomUUID()}@reply.test>` }
  }
}

// ---- Email sending ---------------------------------------------------------------------------

/**
 * The `EMAIL` `send_email` binding (`EMAIL_SENDER=cloudflare`): `sent` keeps a copy of each message
 * builder as the binding received it (`from` as `{ name, email }` or a bare address), answering
 * ids `cf_msg_1`, `cf_msg_2`…; with `failWith` set, `send` rejects with it and keeps nothing. Not in
 * the default env (neither shipped toml declares the binding): `createTestEnv({ EMAIL_SENDER:
 * 'cloudflare', EMAIL: new RecordingSendEmail() })`.
 */
export class RecordingSendEmail implements SendEmail {
  readonly sent: EmailMessageBuilder[] = []
  failWith: Error | undefined

  send(message: EmailMessage): Promise<EmailSendResult>
  send(builder: EmailMessageBuilder): Promise<EmailSendResult>
  async send(message: EmailMessage | EmailMessageBuilder): Promise<EmailSendResult> {
    if (this.failWith) throw this.failWith
    if (!('subject' in message)) {
      throw new Error(
        'RecordingSendEmail: a raw EmailMessage is not faked; the kit sends a builder'
      )
    }
    this.sent.push(structuredClone(message))
    return { messageId: `cf_msg_${this.sent.length}` }
  }
}

// ---- Workflow --------------------------------------------------------------------------------

// The `AGENT_RUN_WORKFLOW` fake is the neutral recording run engine: the binding already has the
// `RunEngine` shape, so `testRuns(env)` / `testPlatform(env).runs` IS `stubs(env).workflow`.
export {
  type FakeInstanceStatus,
  type RecordedWorkflowEvent,
  type RecordedWorkflowInstance,
  RecordingRunEngine as RecordingWorkflow,
} from '@rocketflare/kit-core/testing/internal/runs'

// ---- Env -----------------------------------------------------------------------------------

/**
 * Structurally `Cloudflare.Env` so it can be passed straight to `app.request`, `queue()` and
 * `scheduled()`. The bindings are in-memory stubs cast to the platform types; reach the stubs'
 * inspection surface (recorded messages, stored objects, KV store) through `stubs(env)`.
 */
export type TestEnv = RegisteredBindings & {
  DATABASE_URL: string
  [secret: string]: unknown
}

const SECRET_KEYS = [
  'DATABASE_URL',
  'PREVIEW_DATABASE_URL',
  'OAUTH_ENCRYPTION_KEY',
  'OAUTH_ENCRYPTION_KEY_PREVIOUS',
  'RESEND_API_KEY',
  'BOOTSTRAP_ADMIN_EMAILS',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'MICROSOFT_CLIENT_ID',
  'MICROSOFT_CLIENT_SECRET',
  'ANTHROPIC_API_KEY',
  'EMBEDDINGS_API_KEY',
  'LANGFUSE_PUBLIC_KEY',
  'LANGFUSE_SECRET_KEY',
  'LANGFUSE_BASE_URL',
  'LANGFUSE_TRACING_ENVIRONMENT',
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_EXPORTER_OTLP_HEADERS',
  'OTEL_EXPORTER_OTLP_PROTOCOL',
  'OBSERVABILITY_PRESET',
  'OBSERVABILITY_CAPTURE_CONTENT',
  'OBSERVABILITY_TRACE_URL',
  'AGENT_MAX_OUTPUT_TOKENS',
  'AGENT_MAX_TURNS',
] as const

function assetsStub(): Fetcher {
  return {
    fetch: async () => new Response('Not Found (ASSETS stub)', { status: 404 }),
    connect: () => {
      throw new Error('ASSETS.connect is not supported in tests')
    },
  } as unknown as Fetcher
}

function hyperdriveStub(connectionString: string): Hyperdrive {
  const url = new URL(connectionString)
  return {
    connectionString,
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.slice(1),
    connect: () => {
      throw new Error('HYPERDRIVE.connect is not supported in tests')
    },
  } as unknown as Hyperdrive
}

/**
 * One of Cloudflare's rate limiting bindings: `limit` a `period` (seconds) for each key, from the
 * key's first call, on `Date.now()`. No test env has one: a test that wants it passes it by name
 * (`RATE_LIMIT_10_PER_MINUTE`).
 */
export class MemoryRateLimitBinding {
  readonly keys: string[] = []
  private readonly windows = new Map<string, { from: number; count: number }>()
  constructor(
    private readonly max: number,
    private readonly period: 10 | 60 = 60
  ) {}

  async limit({ key }: { key: string }): Promise<{ success: boolean }> {
    this.keys.push(key)
    const now = Date.now()
    const kept = this.windows.get(key)
    const window = kept && now - kept.from < this.period * 1000 ? kept : { from: now, count: 0 }
    this.windows.set(key, window)
    if (window.count >= this.max) return { success: false }
    window.count++
    return { success: true }
  }
}

/**
 * A fresh env per call (KV and queue state are not shared between calls). Vars come from
 * process.env with .env.test-compatible defaults; pass `overrides` to change any of them.
 */
export function createTestEnv(overrides: Partial<TestEnv> = {}): TestEnv {
  const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://test:test@localhost:5433/app_test'
  const driver = process.env.DATABASE_DRIVER || 'postgres'
  const env: Record<string, unknown> = {
    RATE_LIMIT_KV: new MemoryKV() as unknown as KVNamespace,
    // A deployed `neon` Worker has no Hyperdrive binding at all, so neither does its test env.
    ...(driver === 'postgres' ? { HYPERDRIVE: hyperdriveStub(databaseUrl) } : {}),
    ASSETS: assetsStub(),
    JOBS_QUEUE: new RecordingQueue() as unknown as Queue,
    FILES: new MemoryR2Bucket() as unknown as R2Bucket,
    NOTIFICATIONS_HUB: new RecordingDurableObjectNamespace() as unknown as DurableObjectNamespace,
    AI: new RecordingAi() as unknown as Ai,
    AGENT_RUN_WORKFLOW: new RecordingRunEngine() as unknown as Workflow,
    APP_ENV: process.env.APP_ENV ?? 'development',
    APP_URL: process.env.APP_URL ?? 'http://localhost:3001',
    APP_NAME: process.env.APP_NAME ?? 'Test App',
    RELEASE_VERSION: process.env.RELEASE_VERSION ?? 'test',
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'silent',
    EMAIL_FROM: process.env.EMAIL_FROM ?? 'Test App <noreply@example.com>',
    TENANCY_MODE: process.env.TENANCY_MODE ?? 'multi',
    SIGNUP_MODE: process.env.SIGNUP_MODE ?? 'invite_only',
    TENANT_SCOPE_MODE: process.env.TENANT_SCOPE_MODE ?? 'off',
    // The deployed `__Host-` cookie names on the test's http APP_URL, so a test (a plugin's too)
    // reads the cookie it would in production; `security/session-cookie-scope` covers `port`.
    DEV_COOKIE_SCOPE: process.env.DEV_COOKIE_SCOPE ?? 'host',
    DATABASE_DRIVER: driver,
    ...(process.env.NEON_LOCAL_PROXY ? { NEON_LOCAL_PROXY: process.env.NEON_LOCAL_PROXY } : {}),
  }
  for (const key of SECRET_KEYS) {
    const value = process.env[key]
    if (value !== undefined && value !== '') env[key] = value
  }
  env.DATABASE_URL = databaseUrl
  return { ...env, ...overrides } as TestEnv
}

/**
 * The hub the app builds over this env's `NOTIFICATIONS_HUB` (`null` without one): what a test puts
 * in a hand-built `Realtime` when it reads the calls back from `stubs(env).hub`.
 */
export function testHub(env: TestEnv): RealtimeHub | null {
  // In the app `TestEnv` holds the hub's binding; in this package's own program its bindings are
  // a record of unknowns, which the hub's all-optional bindings type would refuse.
  return cloudflareRealtime(env as HubBindings)
}

/**
 * The run engine the app builds over this env's `AGENT_RUN_WORKFLOW` (`null` without it): what a
 * test hands a run service that takes `platform.runs`, reading the calls back from
 * `stubs(env).workflow`.
 */
export function testRuns(env: TestEnv): RunEngine | null {
  // As `testHub`: the run binding is the app's, unknown to this package compiled alone.
  return cloudflareRuns(env as RunBindings)
}

/**
 * The lock store the app builds over a `MemoryKV` (what `RATE_LIMIT_KV` holds in a test env): for
 * a test that seeds or reads the `op_lock:<key>` entries back from the KV.
 */
export function testLocks(kv: MemoryKV): Locks {
  return kvLocks(kv)
}

/** The rate limiter the app builds over a `MemoryKV`: for a test that ages hits in the KV. */
export function testRateLimiter(kv: MemoryKV): RateLimiter {
  return kvRateLimiter(kv)
}

/**
 * The env overrides that put a neutral model runtime where the `AI` binding goes, for a test (or an
 * eval) that answers model calls with something other than the recording fake. `platform.ai` is
 * the binding itself (`ai.ts`), so it is exactly this runtime.
 */
export function withWorkersAi(runtime: ModelRuntime): Partial<TestEnv> {
  return { AI: runtime as unknown as Ai }
}

/** Typed access to the in-memory stubs behind a `createTestEnv()` env. */
export function stubs(env: TestEnv) {
  return {
    kv: env.RATE_LIMIT_KV as unknown as MemoryKV,
    queue: env.JOBS_QUEUE as unknown as RecordingQueue,
    files: env.FILES as unknown as MemoryR2Bucket,
    hub: env.NOTIFICATIONS_HUB as unknown as RecordingDurableObjectNamespace,
    ai: env.AI as unknown as RecordingAi | undefined,
    workflow: env.AGENT_RUN_WORKFLOW as unknown as RecordingRunEngine | undefined,
  }
}

// ---- ExecutionContext ----------------------------------------------------------------------

export interface TestExecutionContext extends ExecutionContext {
  readonly pending: Promise<unknown>[]
}

export function createExecutionContext(): TestExecutionContext {
  const pending: Promise<unknown>[] = []
  return {
    pending,
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise)
    },
    passThroughOnException() {},
    props: {},
    exports: {} as Cloudflare.Exports,
    tracing: {} as never,
    abort() {},
    // Required from workerd 1.20261103 (wrangler ≥ 4.157, #114). An extra member is harmless
    // under an older wrangler: a type assertion does no excess-property check.
    mapVirtualHost() {
      throw new Error('createExecutionContext: mapVirtualHost is not mocked — no test uses it yet')
    },
  } as TestExecutionContext
}

/** Await everything passed to `waitUntil`, including promises enqueued while draining. */
export async function waitOnExecutionContext(ctx: TestExecutionContext): Promise<void> {
  let settled = 0
  while (settled < ctx.pending.length) {
    const batch = ctx.pending.slice(settled)
    settled = ctx.pending.length
    await Promise.allSettled(batch)
  }
}
