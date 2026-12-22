/**
 * A remote MCP server, spoken to over Streamable HTTP: a small JSON-RPC client of four messages,
 * `initialize`, `notifications/initialized`, `tools/list` (every page) and `tools/call`. Nothing
 * else of the protocol is spoken: no resources, prompts, sampling or listen stream.
 *
 * **Why not the official client SDK.** It would bring its own OAuth (dynamic registration first),
 * its own token store and its own retry, each of which the integrations client already does under
 * the kit's rules (the vault, the single-flight refresh, host pinning, the span saying whom a call
 * ran as). Four messages over a `fetch` are less code than adapting it, and load nothing at Worker
 * startup.
 *
 * **Every request goes through the `fetch` it is handed**: the integrations client's, pinned to the
 * server's host and carrying the connection's credential (a 401 is refreshed and retried once
 * there). On top of that this file holds:
 *
 * - a deadline for the whole exchange, the answer's body included (`timeoutMs`);
 * - a size cap on each answer, counted while streaming (`maxMessageBytes`);
 * - both answer shapes: one JSON body, or an SSE stream read until the response with the request's
 *   id arrives (a notification or a request from the server on the way is skipped);
 * - the session: `Mcp-Session-Id` from the `initialize` answer is sent on every later request, and
 *   `MCP-Protocol-Version` once a version is agreed;
 * - `tools/list` pagination, bounded in pages and tools.
 *
 * Every error is an `McpClientError` whose message is a fixed sentence: never the server's text, a
 * header or a body, so it can be logged and shown.
 */

import { IntegrationError } from './errors'

/** The version asked for, and the ones accepted back. */
export const MCP_PROTOCOL_VERSION = '2025-11-25'
export const MCP_SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
]

export interface McpLimits {
  /** One exchange, the answer's body included. */
  readonly timeoutMs: number
  /** The most one answer may carry. */
  readonly maxMessageBytes: number
  /** `tools/list` pages read before giving up. */
  readonly maxPages: number
  /** Tools kept from `tools/list`, over every page. */
  readonly maxTools: number
}

export const DEFAULT_MCP_LIMITS: McpLimits = {
  timeoutMs: 30_000,
  maxMessageBytes: 2 * 1024 * 1024,
  maxPages: 20,
  maxTools: 1000,
}

export type McpClientErrorCode =
  /** The server refused the credential (after the client's one refresh). */
  | 'unauthorized'
  | 'timeout'
  | 'too_large'
  /** Not JSON-RPC, not the answer asked for, or a version this client does not speak. */
  | 'protocol'
  /** The server answered the request with a JSON-RPC error. */
  | 'rpc_error'
  /** A 5xx, a network failure, or a status this client cannot use. */
  | 'unreachable'

export class McpClientError extends Error {
  constructor(
    readonly code: McpClientErrorCode,
    message: string,
    readonly extra: { status?: number; rpcCode?: number } = {}
  ) {
    super(message)
    this.name = 'McpClientError'
  }
}

/** One tool as `tools/list` gave it, in the shape the cache keeps. */
export interface McpListedTool {
  readonly name: string
  readonly title: string | null
  readonly description: string | null
  readonly inputSchema: Record<string, unknown>
  readonly readOnlyHint: boolean | null
}

/** What `tools/call` answered: the content as the server gave it, never read here. */
export interface McpToolResult {
  readonly content: readonly unknown[]
  readonly isError: boolean
  readonly structuredContent?: unknown
}

export interface McpSession {
  /** `initialize`, then `notifications/initialized`. The agreed version. */
  initialize(): Promise<{ protocolVersion: string; serverName: string | null }>
  listTools(): Promise<McpListedTool[]>
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult>
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

const CLIENT_INFO = { name: 'integrations-client', version: '1' }
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/

/** A session with the server at `endpoint`, every request through `fetchImpl`. */
export function createMcpSession(
  fetchImpl: FetchLike,
  endpoint: string,
  limits: Partial<McpLimits> = {}
): McpSession {
  const lim = { ...DEFAULT_MCP_LIMITS, ...limits }
  let sessionId: string | null = null
  let version: string | null = null
  let nextId = 1

  function headers(): Headers {
    const h = new Headers({
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    })
    if (sessionId) h.set('mcp-session-id', sessionId)
    if (version) h.set('mcp-protocol-version', version)
    return h
  }

  async function post(
    body: unknown,
    signal: AbortSignal,
    deadline: AbortSignal
  ): Promise<Response> {
    try {
      return await fetchImpl(endpoint, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
        signal,
      })
    } catch (error) {
      if (deadline.aborted)
        throw new McpClientError('timeout', 'The MCP server did not answer in time')
      if (error instanceof IntegrationError) throw error
      throw new McpClientError('unreachable', 'The MCP server could not be reached')
    }
  }

  function refuseStatus(response: Response): never {
    void response.body?.cancel().catch(() => {})
    const status = response.status
    if (status === 401 || status === 403) {
      throw new McpClientError('unauthorized', 'The MCP server refused the credential', { status })
    }
    if (status === 404 && sessionId) {
      throw new McpClientError('protocol', 'The MCP server ended the session', { status })
    }
    throw new McpClientError('unreachable', `The MCP server answered ${status}`, { status })
  }

  /** One request, its answer awaited: the `result` of the response whose id is `id`. */
  async function request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = nextId++
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), lim.timeoutMs)
    try {
      const response = await post(
        { jsonrpc: '2.0', id, method, params },
        controller.signal,
        controller.signal
      )
      if (!response.ok) refuseStatus(response)
      if (method === 'initialize') sessionId = response.headers.get('mcp-session-id')
      const type = (response.headers.get('content-type') ?? '').toLowerCase()
      const message = type.startsWith('text/event-stream')
        ? await readSse(response, id, lim.maxMessageBytes, controller.signal)
        : type.startsWith('application/json')
          ? pickResponse(
              parseJson(await readCapped(response, lim.maxMessageBytes, controller.signal)),
              id
            )
          : (() => {
              void response.body?.cancel().catch(() => {})
              throw new McpClientError('protocol', 'The MCP server did not answer with JSON')
            })()
      if (!message) throw new McpClientError('protocol', 'The MCP server sent no answer')
      if ('error' in message && message.error !== undefined) {
        const code = (message.error as { code?: unknown })?.code
        throw new McpClientError('rpc_error', 'The MCP server refused the request', {
          ...(typeof code === 'number' ? { rpcCode: code } : {}),
        })
      }
      return message.result
    } catch (error) {
      if (error instanceof McpClientError || error instanceof IntegrationError) {
        // A cap the client itself hit while the body streamed is ours to name.
        if (error instanceof IntegrationError && error.code === 'response_too_large') {
          throw new McpClientError('too_large', 'The MCP server answered with too much')
        }
        throw error
      }
      if (controller.signal.aborted) {
        throw new McpClientError('timeout', 'The MCP server did not answer in time')
      }
      throw new McpClientError('protocol', 'The MCP server sent an answer that could not be read')
    } finally {
      clearTimeout(timer)
    }
  }

  /** A notification: no id, answered 202 with no body. */
  async function notify(method: string): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), lim.timeoutMs)
    try {
      const response = await post({ jsonrpc: '2.0', method }, controller.signal, controller.signal)
      void response.body?.cancel().catch(() => {})
      if (!response.ok) refuseStatus(response)
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async initialize() {
      const result = asObject(
        await request('initialize', {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        })
      )
      const agreed = typeof result?.protocolVersion === 'string' ? result.protocolVersion : ''
      if (!MCP_SUPPORTED_PROTOCOL_VERSIONS.includes(agreed)) {
        throw new McpClientError('protocol', 'The MCP server speaks a version this app does not')
      }
      version = agreed
      await notify('notifications/initialized')
      const info = asObject(result?.serverInfo)
      return {
        protocolVersion: agreed,
        serverName: typeof info?.name === 'string' ? info.name.slice(0, 200) : null,
      }
    },

    async listTools() {
      const tools: McpListedTool[] = []
      const seen = new Set<string>()
      let cursor: string | undefined
      for (let page = 0; page < lim.maxPages; page++) {
        const result = asObject(await request('tools/list', cursor ? { cursor } : {}))
        if (!result || !Array.isArray(result.tools)) {
          throw new McpClientError('protocol', 'The MCP server sent no tool list')
        }
        for (const raw of result.tools) {
          const tool = listedTool(raw)
          if (!tool || seen.has(tool.name)) continue
          seen.add(tool.name)
          tools.push(tool)
          if (tools.length >= lim.maxTools) return tools
        }
        const next = result.nextCursor
        if (typeof next !== 'string' || next === '' || next === cursor) return tools
        cursor = next
      }
      return tools
    },

    async callTool(name, args) {
      const result = asObject(await request('tools/call', { name, arguments: args }))
      if (!result || !Array.isArray(result.content)) {
        throw new McpClientError('protocol', 'The MCP server sent no tool result')
      }
      return {
        content: result.content,
        isError: result.isError === true,
        ...(result.structuredContent !== undefined
          ? { structuredContent: result.structuredContent }
          : {}),
      }
    },
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** One listed tool in the cache's shape, or null for one this app will not keep. */
function listedTool(raw: unknown): McpListedTool | null {
  const tool = asObject(raw)
  if (!tool || typeof tool.name !== 'string' || !TOOL_NAME.test(tool.name)) return null
  const schema = asObject(tool.inputSchema)
  if (!schema) return null
  const annotations = asObject(tool.annotations)
  const hint = annotations?.readOnlyHint
  const text = (value: unknown, max: number) =>
    typeof value === 'string' && value.trim() ? value.slice(0, max) : null
  return {
    name: tool.name,
    title: text(tool.title, 500) ?? text(annotations?.title, 500),
    description: text(tool.description, 20_000),
    inputSchema: schema,
    readOnlyHint: typeof hint === 'boolean' ? hint : null,
  }
}

interface RpcMessage {
  readonly id?: unknown
  readonly result?: unknown
  readonly error?: unknown
  readonly method?: unknown
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new McpClientError('protocol', 'The MCP server sent an answer that could not be read')
  }
}

/** The response to `id` in a JSON body: one message, or a batch holding it. */
function pickResponse(parsed: unknown, id: number): RpcMessage | null {
  const messages = Array.isArray(parsed) ? parsed : [parsed]
  for (const message of messages) {
    const m = asObject(message) as RpcMessage | null
    if (m && m.id === id && ('result' in m || 'error' in m)) return m
  }
  return null
}

/** The body as text, at most `max` bytes, counted while it streams. */
async function readCapped(response: Response, max: number, signal: AbortSignal): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    void response.body?.cancel().catch(() => {})
    throw new McpClientError('too_large', 'The MCP server answered with too much')
  }
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let total = 0
  for (;;) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {})
      throw new McpClientError('timeout', 'The MCP server did not answer in time')
    }
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      throw new McpClientError('too_large', 'The MCP server answered with too much')
    }
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}

/**
 * Read an SSE stream until the response to `id` arrives, then stop reading. Events are separated by
 * a blank line; an event's `data:` lines joined by a newline are one JSON-RPC message. Everything
 * else on the way (a notification, a request from the server, a comment) is skipped. The cap counts
 * every byte of the stream, so a server that never answers and never stops is cut off.
 */
async function readSse(
  response: Response,
  id: number,
  max: number,
  signal: AbortSignal
): Promise<RpcMessage | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let buffer = ''
  let total = 0
  const take = (block: string): RpcMessage | null => {
    const data = block
      .split(/\r?\n/)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).replace(/^ /, ''))
      .join('\n')
    if (!data) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return null
    }
    return pickResponse(parsed, id)
  }
  try {
    for (;;) {
      if (signal.aborted)
        throw new McpClientError('timeout', 'The MCP server did not answer in time')
      const { done, value } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        return buffer.trim() ? take(buffer) : null
      }
      total += value.byteLength
      if (total > max)
        throw new McpClientError('too_large', 'The MCP server answered with too much')
      buffer += decoder.decode(value, { stream: true })
      for (;;) {
        const match = /\r?\n\r?\n/.exec(buffer)
        if (!match) break
        const block = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        const message = take(block)
        if (message) return message
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
