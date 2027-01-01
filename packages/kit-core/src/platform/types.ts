/**
 * The platform seam: every capability the kit takes from its runtime, as a neutral interface.
 * Routes, services, queue handlers, cron tasks and the agent-run body depend on THESE types, never
 * on a Cloudflare binding. The app's `src/kit.ts` maps its bindings to one `Platform`
 * (`@rocketflare/kit-platform-cloudflare/platform`); a request reads it with `c.get('platform')`,
 * and a background invocation is handed one built for it. No Cloudflare type appears in this file.
 *
 * Keep the names and shapes stable: a runtime other than Cloudflare implements this same interface,
 * so a change above the seam ports to it without a hand edit. Members only this kit's runtime
 * needs are marked kit-only.
 *
 * Every member is nullable: a missing capability is a configuration state the callers already
 * handle (a no-op nudge, no rate limit, 503 `storage_not_configured`), never a crash. A member the
 * Cloudflare builder still answers `null` for is one whose callers still read the binding; the
 * builder names the change that fills it.
 */
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type { RealtimeEvent } from '@rocketflare/kit-contracts/registry/realtime'
import type { Telemetry } from '../observability/telemetry'

// ---- Jobs -----------------------------------------------------------------------------------

export interface JobSendOptions {
  /** Deliver no earlier than this many seconds from now (0–43200). */
  delaySeconds?: number
}

/** One message of a batch send. */
export interface JobSendRequest {
  body: JobEnvelope
  delaySeconds?: number
}

/**
 * The runtime's producer, as its transport takes messages. Return types are `unknown` so any
 * transport (and a recording fake) satisfies it structurally, whatever `send` resolves to. Kit code
 * never sends to one directly: the platform it is handed carries a {@link ValidatedJobs} over it.
 */
export interface JobsQueue {
  send(body: JobEnvelope, options?: JobSendOptions): Promise<unknown>
  sendBatch(messages: Iterable<JobSendRequest>, options?: JobSendOptions): Promise<unknown>
}

/** The app's job contracts (`contracts.jobs`): the variants, the input and envelope schemas. */
export type JobContracts = KitContracts['jobs']

/**
 * The producer every caller is handed (`platform.jobs`): a transport with the app's job contracts,
 * which validates every message against the composed envelope schema BEFORE any of it reaches the
 * transport — a batch whole, then in transport-sized chunks — and resolves to the envelopes it
 * sent, as parsed. Built by `jobsWithContracts` (`../jobs/validated-jobs.ts`) where the app builds
 * its platform, so a raw transport does not type where a platform's queue is expected.
 */
export interface ValidatedJobs extends JobsQueue {
  /** The contracts every send is validated against. */
  readonly contracts: JobContracts
  send(body: JobEnvelope, options?: JobSendOptions): Promise<JobEnvelope>
  sendBatch(messages: Iterable<JobSendRequest>, options?: JobSendOptions): Promise<JobEnvelope[]>
}

/** One delivered message, as the consumer sees it: at-least-once, acked or retried explicitly. */
export interface JobMessage<Body = unknown> {
  readonly id: string
  readonly body: Body
  /** 1 on the first delivery. */
  readonly attempts: number
  ack(): void
  retry(options?: { delaySeconds?: number }): void
}

/** A batch the consumer processes; `queue` is the queue's name in this environment. */
export interface JobBatch<Body = unknown> {
  readonly queue: string
  readonly messages: readonly JobMessage<Body>[]
  ackAll(): void
}

// ---- Background dispatch --------------------------------------------------------------------

/**
 * What one queued message's run answers (`runJob`, `jobs/internal/consumer.ts`): acknowledge it
 * (it ran, it was dropped, or it can never run), or deliver it again after `delaySeconds`.
 */
export type JobVerdict =
  | { readonly ack: true }
  | { readonly retry: true; readonly delaySeconds: number }

/** What one relayed cron tick answers: how many of its tasks ran and how many failed. */
export interface CronVerdict {
  readonly tasks: number
  readonly failed: number
}

/**
 * Runs background work in another invocation of the same app, one message or one tick at a time,
 * and answers its verdict. The queue consumer and the cron entry hand their work here when the
 * platform has one (`processJobsBatch`, `relayScheduled`); with none (`null`: tests, plain Node, a
 * runtime with no relay) they run it in-process. On Cloudflare it is a `fetch` to the Worker's own
 * entry, so the work runs where requests are placed, near the database
 * (`@rocketflare/kit-platform-cloudflare/dispatch`). A rejection is a failed hand-off: the consumer
 * retries the message with its usual backoff, and a cron tick fails.
 */
export interface Dispatcher {
  job(envelope: unknown, attempts: number): Promise<JobVerdict>
  cron(cron: string, scheduledTime: number): Promise<CronVerdict>
}

// ---- Storage --------------------------------------------------------------------------------

/** Bodies `put` accepts. Prefer a `Blob`/`ArrayBuffer`: a store may need a known length. */
export type StorageBody = ArrayBuffer | ArrayBufferView | Blob | string

export interface PutOptions {
  contentType: string
  /** Free-form key/value pairs stored with the object. */
  metadata?: Record<string, string>
  /**
   * Write only if NO object is at the key (S3's `If-None-Match: *`), checked by the store at the
   * write itself, so two concurrent writes cannot both land. One already there →
   * `StorageObjectExistsError`, and nothing is written.
   */
  ifAbsent?: boolean
}

/** A conditional write (`ifAbsent`) found an object already at the key: nothing was written. */
export class StorageObjectExistsError extends Error {
  constructor(readonly key: string) {
    super(`storage: an object already exists at ${key}`)
    this.name = 'StorageObjectExistsError'
  }
}

export interface StoredObjectMeta {
  key: string
  size: number
  contentType: string
  /** Quoted, HTTP-ready — usable as an `ETag` header verbatim. */
  etag: string
  uploaded: Date
  metadata: Record<string, string>
}

export interface StoredObject extends StoredObjectMeta {
  body: ReadableStream<Uint8Array>
}

/** One page of a listing: the objects, and the cursor to resume from when there are more. */
export interface StorageListPage {
  objects: StoredObjectMeta[]
  /** `undefined` when this page is the last one. */
  cursor?: string
}

/** What a presigned `PUT` holds the client to. All of it is in the signature. */
export interface PresignPutOptions {
  /** The `Content-Type` the client must send. */
  contentType: string
  /** The exact body length the client must send (`Content-Length`). */
  contentLength: number
  /** How long the URL is valid for. */
  expiresInSeconds: number
}

/** A presigned `PUT` URL: write-once (`If-None-Match: *`), one type, one length. */
export interface PresignedPut {
  url: string
  /**
   * Send exactly these with the `PUT` (`Content-Type`, `If-None-Match`). `Content-Length` is signed
   * too but never listed: a browser sets it from the body.
   */
  headers: Record<string, string>
  expiresAt: Date
}

export interface StorageService {
  put(key: string, body: StorageBody, options: PutOptions): Promise<StoredObjectMeta>
  /** `null` when the key does not exist. The body is a one-shot stream. */
  get(key: string): Promise<StoredObject | null>
  head(key: string): Promise<StoredObjectMeta | null>
  /** Idempotent — deleting a missing key is not an error. */
  delete(key: string): Promise<void>
  /**
   * Delete a batch in ONE call (up to 1 000 keys). A caller purging a prefix would otherwise spend
   * a subrequest per object, and a Worker invocation has a bounded supply of them.
   */
  deleteMany(keys: readonly string[]): Promise<void>
  /**
   * ONE page of a prefix. The paged form is the primitive and `list` is the convenience over it:
   * a bulk delete must never hold every key of a large tenant in a 128 MiB isolate at once.
   */
  listPage(prefix: string, options?: { cursor?: string; limit?: number }): Promise<StorageListPage>
  /** Every object under a prefix, accumulated. Fine for a bounded prefix; `listPage` otherwise. */
  list(prefix: string): Promise<StoredObjectMeta[]>
  /**
   * A URL a client `PUT`s ONE object to directly. Optional (kit-only; another runtime may require
   * it): absent when the deployment cannot sign, and the caller uses the Worker upload fallback.
   */
  presignPut?(key: string, options: PresignPutOptions): Promise<PresignedPut>
}

// ---- Realtime -------------------------------------------------------------------------------

/** How many sockets one send reached. */
export interface BroadcastResult {
  delivered: number
}

/** Per-tenant fan-out to connected sockets. Best effort: the database is the truth. */
export interface Broadcaster {
  toTenant(tenantId: string, event: RealtimeEvent): Promise<BroadcastResult>
  toUser(tenantId: string, userId: string, event: RealtimeEvent): Promise<BroadcastResult>
  toUsers(tenantId: string, userIds: string[], event: RealtimeEvent): Promise<BroadcastResult>
  /**
   * End admitted sockets whose membership or session is gone, with close code 4001: one person's
   * in a tenant (`userId`), one session's (`sessionId`), or, with neither, every socket in the
   * tenant (it was suspended). Call after the change has committed — the database already refuses
   * the person, and an open socket is the only thing left. Best effort, like every send.
   */
  closeSockets(target: SocketCloseTarget): Promise<void>
}

/** Which admitted sockets `closeSockets` ends; both filters narrow, neither = the whole tenant. */
export interface SocketCloseTarget {
  tenantId: string
  userId?: string
  sessionId?: string
}

/** The identity `/ws` hands the hub — the only caller of `accept`. */
export interface RealtimeMember {
  tenantId: string
  userId: string
  sessionId: string
}

/** The socket side of realtime: accept an authenticated `/ws` upgrade for one tenant member. */
export interface RealtimeHub extends Broadcaster {
  /**
   * Hand the upgrade request over. The caller has ALREADY authenticated the user and checked the
   * membership; the hub trusts `member` and answers the 101 (or an error response). Only the URL
   * is taken from `request`: none of its headers reach the hub, so a client cannot speak for
   * another member.
   */
  accept(request: Request, member: RealtimeMember): Promise<Response>
}

// ---- Durable runs ---------------------------------------------------------------------------

/** A duration: milliseconds, or a `'<n> <unit>'` string (`'10 seconds'`, `'168 hours'`). */
export type Duration = number | `${number} ${DurationUnit}`
export type DurationUnit =
  | 'second'
  | 'seconds'
  | 'minute'
  | 'minutes'
  | 'hour'
  | 'hours'
  | 'day'
  | 'days'
  | 'week'
  | 'weeks'
  | 'month'
  | 'months'
  | 'year'
  | 'years'

export interface StepOptions {
  retries?: {
    limit: number
    delay: Duration
    backoff?: 'constant' | 'linear' | 'exponential'
  }
  timeout?: Duration
}

/**
 * What a durable run's body is handed. A step NAME is its identity: a completed step replays its
 * recorded result instead of running again, so a name must be unique within one run.
 */
export interface Step {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>
  do<T>(name: string, options: StepOptions, fn: () => Promise<T>): Promise<T>
  /** Park until an event of `type` arrives; rejects when `timeout` passes first. */
  waitForEvent(name: string, options: WaitForEventOptions): Promise<unknown>
  /**
   * True for an error the ENGINE threw to steer the run — a park, a lease lost to another worker —
   * which a body's `try/catch` must rethrow untouched (`if (step.isControlFlow?.(err)) throw err`).
   * OpenWorkflow parks a run by throwing out of `waitForEvent`. Optional: an engine (or a test's
   * fake step) that never throws to steer a run leaves it undefined — Cloudflare Workflows does.
   */
  isControlFlow?(err: unknown): boolean
}

export interface WaitForEventOptions {
  type: string
  timeout?: Duration
  /**
   * For an engine that does NOT buffer events (OpenWorkflow drops a signal nobody is waiting on):
   * asked once, checkpointed, before parking. `true` means the event's effect has already landed —
   * the wait returns without parking. An engine that buffers events may ignore it; Cloudflare
   * Workflows buffers, so its adapter does.
   */
  arrived?: () => Promise<boolean>
}

export interface RunStatus {
  status: string
  error?: { name: string; message: string }
}

/** A handle on one durable run instance. */
export interface RunInstance {
  status(): Promise<RunStatus>
  /** Kills the instance mid-step — the escape hatch behind a forced cancel. */
  terminate(): Promise<void>
  /** Wakes an instance parked on `step.waitForEvent`. */
  sendEvent(event: { type: string; payload?: unknown }): Promise<void>
}

/** Starts and addresses durable runs of one workflow (the agent run). */
export interface RunEngine<Params = unknown> {
  create(options: { id: string; params: Params }): Promise<{ id: string }>
  /**
   * Kit-only, optional: up to 100 instances in one call. All or nothing — an id that already
   * exists fails the whole call — so a caller falls back to `create()` per instance when it throws.
   */
  createBatch?(batch: { id: string; params: Params }[]): Promise<{ id: string }[]>
  get(id: string): Promise<RunInstance>
}

// ---- Rate limits and locks ------------------------------------------------------------------

export interface RateLimitDecision {
  allowed: boolean
  /** The most that can be left: a runtime that counts approximately may not know better. */
  remaining: number
  /** A wait after which a check is admitted again; never more than the window. */
  retryAfterSeconds: number
}

export interface RateLimitRequest {
  max: number
  windowSeconds: number
  /**
   * What an allowed check does when it could not be counted. Default: it is allowed. `throw`: it
   * fails, for a limit whose cost falls on somebody else (mail to one address).
   */
  onStoreError?: 'throw'
}

/** A counter per key over a window. */
export interface RateLimiter {
  check(key: string, options: RateLimitRequest): Promise<RateLimitDecision>
}

/**
 * Advisory mutual exclusion by key. `acquire` answers false when somebody else holds it; the TTL
 * is the crash safety net, `release` the normal path.
 */
export interface Locks {
  acquire(key: string, ttlSeconds: number): Promise<boolean>
  release(key: string): Promise<void>
}

// ---- Public-site switches ------------------------------------------------------------------

/**
 * Kit-only: the value each public-site unit's kill switch last took, kept where a cached page can
 * be answered without a database (`org/internal/public-site-switch.ts`). Read on every cacheable public
 * request and written when the unit is switched off or on for any organisation; eventually
 * consistent is enough, since the value only has to change, not to be the same everywhere at once.
 */
export interface PublicSiteSwitches {
  /** The unit's current value, or null when it was never switched. */
  read(unitId: string): Promise<string | null>
  write(unitId: string, value: string): Promise<void>
}

// ---- AI -------------------------------------------------------------------------------------

/**
 * Kit-only: the platform's hosted models (Workers AI) — embeddings, rerank, chat. The adapters
 * that shape their inputs and answers live in kit-ai's `models/`.
 */
export interface ModelRuntime {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>
}

/** One file handed to a converter. */
export interface MarkdownDocumentInput {
  name: string
  blob: Blob
}

/** What a converter answers for one file. */
export type MarkdownConversion =
  | { name: string; mimeType: string; format: 'markdown' | 'text'; tokens: number; data: string }
  | { name: string; mimeType: string; format: 'error'; error: string }

/**
 * PDF/Office → text, for `document.convert`. The upload route checks only that a converter
 * exists before it stores a `convert`-kind upload, so `contentTypes` must hold every one of those
 * types. `format: 'error'` is a permanent refusal (a corrupt file); a throw is an outage the job
 * retries.
 */
export interface DocumentConverter {
  readonly contentTypes: ReadonlySet<string>
  convert(document: MarkdownDocumentInput): Promise<MarkdownConversion>
}

// ---- Invocation lifetime --------------------------------------------------------------------

/** Work that may outlive the response (`waitUntil`). Never awaited on the response path. */
export type Defer = (fn: () => Promise<unknown>) => void

/** The invocation's lifetime hook, when the runtime has one. */
export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void
}

// ---- Inbound email --------------------------------------------------------------------------

/**
 * One inbound message, as the kit's email dispatch reads it: the envelope, the headers and the raw
 * RFC 822 bytes, and the two answers a receiver gives (bounce it, or forward it).
 */
export interface InboundEmail {
  /** The envelope sender. */
  readonly from: string
  /** The envelope recipient: the address the handler is chosen by. */
  readonly to: string
  readonly headers: Headers
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  /** Bounce the message with a permanent SMTP error carrying `reason`. */
  setReject(reason: string): void
  forward(rcptTo: string, headers?: Headers): Promise<unknown>
}

// ---- Outbound email -------------------------------------------------------------------------

/** One rendered message, as a mailer sends it: a single recipient, both bodies. */
export interface OutgoingEmail {
  to: string
  /** `Name <address>` or a bare address: an address the runtime may send from. */
  from: string
  subject: string
  html: string
  text: string
  /** One bare address that receives a blind copy. No kit caller sends it. */
  bcc?: string
  /** One bare address replies go to, when not `from`: the kit sends `EMAIL_REPLY_TO`. */
  replyTo?: string
  /**
   * Extra headers, for example `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058). A name the
   * mailer owns (`From`, `To`, `Subject`, `Content-Type`…, `MAILER_OWNED_HEADERS`) or a value with a
   * line break is refused. No kit caller sends them.
   */
  headers?: Record<string, string>
}

/**
 * The runtime's own transactional sender (on Cloudflare, Email Sending through a `send_email`
 * binding), used when `EMAIL_SENDER` names it; Resend is kit-core's over `fetch` and needs no
 * platform. `send` resolves with the message id once the runtime accepted the message and REJECTS
 * on any refusal (an unverified sender or recipient, a limit) — `email/outbound.ts` reports it and
 * the `email.send` job retries. Absent = the deployment has no such sender: under
 * `EMAIL_SENDER=cloudflare` mail is then logged, never sent.
 *
 * Every `Mailer` passes `bcc`, `replyTo` and `headers` on, and runs `checkOutgoingEmail`
 * (`@rocketflare/kit-core/email/outgoing`) first: a message it refuses rejects `send` with
 * `OutgoingEmailError` and nothing is sent. Another runtime's `Mailer` may name other providers in
 * `provider`; `send` is the same.
 */
export interface Mailer {
  /** Which sender this is — what a log line names. */
  readonly provider: string
  send(message: OutgoingEmail): Promise<{ id?: string }>
}

// ---- The bundle -----------------------------------------------------------------------------

/**
 * Built per invocation (a request, a queue batch, a cron tick, a Workflow `run()`): cheap closures
 * over the bindings, no I/O state, so never cached across invocations.
 *
 * `Jobs` is what `jobs` holds: the validated producer in every platform kit code is handed (the
 * default), the runtime's raw transport in what a runtime builder returns (`Platform<JobsQueue>`),
 * before the app gives it its contracts (`platformWithContracts`).
 */
export interface Platform<Jobs extends JobsQueue = ValidatedJobs> {
  /** The background-job producer. */
  readonly jobs: Jobs | null
  /** The default object store (uploads, avatars, documents). */
  readonly storage: StorageService | null
  /**
   * Kit-only: a named store — an upload target's or a plugin's own bucket, by its binding name;
   * `s3Name` is the bucket's S3 name, for presigning. `null` when no such store is bound.
   */
  bucket(binding: string, s3Name?: string): StorageService | null
  /** Socket fan-out and the `/ws` upgrade. */
  readonly realtime: RealtimeHub | null
  /** Durable agent runs. */
  readonly runs: RunEngine | null
  /** Per-IP throttling; absent = no limit. */
  readonly rateLimiter: RateLimiter | null
  /** Per-operation mutex; absent = the operation simply runs. */
  readonly locks: Locks | null
  /** Kit-only: the public-site kill switches; absent = the cache key is the generation alone. */
  readonly publicSiteSwitches: PublicSiteSwitches | null
  /** Kit-only: the platform's hosted models; absent = keyed providers only. */
  readonly ai: ModelRuntime | null
  /** Document → markdown; absent = only text-like uploads are indexable. */
  readonly converter: DocumentConverter | null
  /** The runtime's own email sender; absent = Resend (or logging) only. */
  readonly mailer: Mailer | null
  /** Kit-only: the deployed code version's id, recorded on an agent run; absent locally. */
  readonly versionId: string | null
  /**
   * Kit-only: where the queue consumer and the cron entry hand their work to run (one message or
   * one tick per call). Absent or `null` = the work runs in the invocation that received it.
   */
  readonly dispatch?: Dispatcher | null
  /**
   * The APP's telemetry, not the runtime's: one more span sink per tracer and one more destination
   * per log line (`../observability/telemetry.ts`). No runtime builder sets it; the app adds it
   * where it builds its platform (`kit.platform`). Absent or `null` = the kit's sinks only.
   */
  readonly telemetry?: Telemetry | null
}

/** A platform with nothing in it — the state a bare test or a script starts from. */
export const EMPTY_PLATFORM: Platform = Object.freeze({
  jobs: null,
  storage: null,
  bucket: () => null,
  realtime: null,
  runs: null,
  rateLimiter: null,
  locks: null,
  publicSiteSwitches: null,
  ai: null,
  converter: null,
  mailer: null,
  versionId: null,
  dispatch: null,
})
