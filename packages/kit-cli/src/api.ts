/**
 * HTTP client for the app's API. Sends `Authorization: Bearer <key>`, turns the error
 * envelope `{ error, statusCode, code?, details? }` into `CliApiError` (401 → exit 2, 403 → exit 3)
 * and validates success bodies with the zod contract from `@rocketflare/shared`. Network failures are a
 * `CliApiError` with `status: 0` so callers only ever handle one error type.
 */
import { apiErrorSchema } from '@rocketflare/kit-contracts/errors'
import { pathOf } from '@rocketflare/kit-contracts/routes/contract'
import { confirmUploadRoute, createUploadRoute } from '@rocketflare/kit-contracts/routes/uploads'
import type { z } from 'zod'
import { CliError, EXIT_ERROR, EXIT_FORBIDDEN, EXIT_NOT_LOGGED_IN } from './errors'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface ApiClientOptions {
  /** The app's command (`CliNames.bin`): the User-Agent and the sign-in hint name it. */
  bin: string
  /**
   * The app's CLI version (`CliNames.version`), sent in the User-Agent as `<bin>-cli/<version>`.
   * A context built by hand without `names` has none, and sends `<bin>-cli`.
   */
  version?: string
  /** The variable that sets the server URL (`<PREFIX>_URL`), named in a network error's hint. */
  urlEnv?: string
  serverUrl: string
  apiKey?: string
  fetch?: FetchLike
  timeoutMs?: number
}

export type QueryValue = string | number | boolean | undefined | null

/** How long a streamed (NDJSON) response may take in all — a six-month export is large. */
export const STREAM_TIMEOUT_MS = 30 * 60_000

/** The verbs a route can answer, so a plugin command can call a PUT or PATCH route too. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface RequestOptions<T> {
  schema?: z.ZodType<T>
  query?: Record<string, QueryValue>
  body?: unknown
}

export interface ApiResponse<T> {
  status: number
  /** The body exactly as the server sent it — what `--json` prints. */
  raw: unknown
  /** The body validated by `schema` (or `raw` when no schema was given). */
  data: T
}

export class CliApiError extends CliError {
  readonly status: number
  readonly code?: string
  readonly body?: unknown

  constructor(options: {
    status: number
    message: string
    code?: string
    body?: unknown
    hint?: string
    cause?: unknown
  }) {
    super(options.message, {
      exitCode: exitCodeForStatus(options.status),
      hint: options.hint ?? defaultHint(options.status),
      cause: options.cause,
    })
    this.name = 'CliApiError'
    this.status = options.status
    this.code = options.code
    this.body = options.body
  }
}

export function exitCodeForStatus(status: number): number {
  if (status === 401) return EXIT_NOT_LOGGED_IN
  if (status === 403) return EXIT_FORBIDDEN
  return EXIT_ERROR
}

/** The hint an error carries when its thrower gave none; `bin` names the command to sign in with. */
function defaultHint(status: number, bin?: string): string | undefined {
  if (status === 401) return `Run \`${bin ? `${bin} ` : ''}login\` to authenticate.`
  if (status === 403) return 'Your role in this tenant does not allow that.'
  return undefined
}

export interface ApiClient {
  readonly serverUrl: string
  request<T = unknown>(
    method: HttpMethod,
    path: string,
    options?: RequestOptions<T>
  ): Promise<ApiResponse<T>>
  get<T = unknown>(path: string, options?: RequestOptions<T>): Promise<T>
  post<T = unknown>(path: string, options?: RequestOptions<T>): Promise<T>
  del<T = unknown>(path: string, options?: RequestOptions<T>): Promise<T>
  /** A file's bytes, for a download route that does not answer JSON. Errors are the usual `CliApiError`. */
  getBytes(path: string): Promise<Uint8Array>
  /**
   * An NDJSON route's body, one line at a time as it arrives (`agents audit export`). The whole
   * stream may take up to {@link STREAM_TIMEOUT_MS}; errors before the body are the usual
   * `CliApiError`. Blank lines are skipped; each line is handed over unparsed.
   */
  getLines(path: string, options?: Pick<RequestOptions<never>, 'query'>): AsyncIterable<string>
  /**
   * Upload a file STRAIGHT to storage through an upload target (`avatars`, `uploads`,
   * `documents`, or a plugin's `<id>.<name>`): `POST /api/uploads`, `PUT` the bytes to the URL it
   * answers (no API key — the URL is its own credential), then `POST /api/uploads/:id/confirm`,
   * whose answer is the target's and is parsed by `schema`.
   */
  upload<T = unknown>(target: string, file: UploadFile, options?: UploadOptions<T>): Promise<T>
  /**
   * Multipart `POST` to a plugin's OWN upload route (one under its `uploadPaths`), parsed like
   * `request`: the API key, the error envelope → `CliApiError`, `schema` on the answer.
   *
   * @deprecated Use `upload` with a target. Kept so a plugin that has not moved to
   * `uploadTargets` keeps its command: call `upload(target, file, { fields, schema })` against an
   * `uploadTargets` entry instead. It goes in a release that only removes deprecated API.
   */
  postForm<T = unknown>(
    path: string,
    form: FormData,
    options?: Pick<RequestOptions<T>, 'schema'>
  ): Promise<T>
}

export interface UploadFile {
  name: string
  /** `''` lets the target decide (a document's type is resolved from its extension). */
  contentType: string
  bytes: Uint8Array
}

export interface UploadOptions<T> {
  schema?: z.ZodType<T>
  /** The target's own fields — a document's `title`, `source`, `visibility`, `groupIds`. */
  fields?: Record<string, unknown>
}

export function buildUrl(serverUrl: string, path: string, query?: Record<string, QueryValue>) {
  const url = new URL(`${serverUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
  }
  return url.toString()
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const serverUrl = options.serverUrl.replace(/\/+$/, '')
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init))
  const timeoutMs = options.timeoutMs ?? 30_000

  async function request<T>(
    method: HttpMethod,
    path: string,
    reqOptions: RequestOptions<T> = {}
  ): Promise<ApiResponse<T>> {
    const url = buildUrl(serverUrl, path, reqOptions.query)
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': userAgent(options),
    }
    if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`
    if (reqOptions.body !== undefined) headers['Content-Type'] = 'application/json'

    let response: Response
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: reqOptions.body === undefined ? undefined : JSON.stringify(reqOptions.body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (cause) {
      throw new CliApiError({
        status: 0,
        code: 'network_error',
        message: `Could not reach ${serverUrl} (${describeCause(cause)})`,
        hint: serverHint(options.urlEnv),
        cause,
      })
    }

    const raw = await readBody(response)
    if (!response.ok) throw errorFromResponse(response.status, raw, method, path, options.bin)
    if (!reqOptions.schema) return { status: response.status, raw, data: raw as T }

    const parsed = reqOptions.schema.safeParse(raw)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const where = issue?.path.length ? ` at ${issue.path.join('.')}` : ''
      throw new CliApiError({
        status: response.status,
        code: 'invalid_response',
        body: raw,
        message: `Unexpected response from ${method} ${path}${where}: ${issue?.message ?? 'invalid'}`,
        hint: 'The server and CLI contracts may be out of sync — update both from the same commit.',
      })
    }
    return { status: response.status, raw, data: parsed.data }
  }

  async function sendRaw(
    method: 'GET' | 'POST',
    path: string,
    init: RequestInit,
    raw: { query?: Record<string, QueryValue>; timeoutMs?: number } = {}
  ) {
    const url = buildUrl(serverUrl, path, raw.query)
    let response: Response
    try {
      response = await fetchImpl(url, {
        ...init,
        method,
        signal: AbortSignal.timeout(raw.timeoutMs ?? timeoutMs),
      })
    } catch (cause) {
      throw new CliApiError({
        status: 0,
        code: 'network_error',
        message: `Could not reach ${serverUrl} (${describeCause(cause)})`,
        hint: serverHint(options.urlEnv),
        cause,
      })
    }
    if (!response.ok) {
      throw errorFromResponse(response.status, await readBody(response), method, path, options.bin)
    }
    return response
  }

  return {
    serverUrl,
    request,
    getLines: async function* (path, lineOptions) {
      const response = await sendRaw(
        'GET',
        path,
        { headers: authHeaders(options, 'application/x-ndjson') },
        { query: lineOptions?.query, timeoutMs: STREAM_TIMEOUT_MS }
      )
      if (!response.body) return
      const decoder = new TextDecoder()
      let buffered = ''
      for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
        buffered += decoder.decode(chunk, { stream: true })
        let newline = buffered.indexOf('\n')
        while (newline !== -1) {
          const text = buffered.slice(0, newline).trim()
          buffered = buffered.slice(newline + 1)
          if (text) yield text
          newline = buffered.indexOf('\n')
        }
      }
      const rest = (buffered + decoder.decode()).trim()
      if (rest) yield rest
    },
    getBytes: async path => {
      const response = await sendRaw('GET', path, { headers: authHeaders(options, '*/*') })
      return new Uint8Array(await response.arrayBuffer())
    },
    postForm: async <T>(
      path: string,
      form: FormData,
      formOptions?: Pick<RequestOptions<T>, 'schema'>
    ): Promise<T> => {
      // No Content-Type: fetch writes the multipart one, with its boundary.
      const response = await sendRaw('POST', path, {
        headers: authHeaders(options, 'application/json'),
        body: form,
      })
      const raw = await readBody(response)
      if (!formOptions?.schema) return raw as T
      const parsed = formOptions.schema.safeParse(raw)
      if (!parsed.success) {
        throw new CliApiError({
          status: response.status,
          code: 'invalid_response',
          body: raw,
          message: `Unexpected response from POST ${path}: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
        })
      }
      return parsed.data
    },
    upload: async <T>(target: string, file: UploadFile, uploadOptions: UploadOptions<T> = {}) => {
      const ticket = await request(createUploadRoute.method, createUploadRoute.path, {
        body: {
          target,
          name: file.name,
          contentType: file.contentType,
          size: file.bytes.byteLength,
          fields: uploadOptions.fields,
        },
        schema: createUploadRoute.response,
      })
      let put: Response
      try {
        put = await fetchImpl(ticket.data.url, {
          method: ticket.data.method,
          headers: ticket.data.headers,
          body: new Blob([file.bytes as Uint8Array<ArrayBuffer>]),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (cause) {
        throw new CliApiError({
          status: 0,
          code: 'network_error',
          message: `Could not upload ${file.name} to storage (${describeCause(cause)})`,
          cause,
        })
      }
      if (!put.ok) {
        throw new CliApiError({
          status: put.status,
          code: 'upload_refused',
          body: await readBody(put),
          message: `Storage refused the upload of ${file.name} (HTTP ${put.status})`,
          hint: 'The URL may have expired; run the command again.',
        })
      }
      const confirm = pathOf(confirmUploadRoute, { id: ticket.data.uploadId })
      const confirmed = await request(confirmUploadRoute.method, confirm, {
        schema: uploadOptions.schema,
      })
      return confirmed.data as T
    },
    get: (path, o) => request('GET', path, o).then(r => r.data),
    post: (path, o) => request('POST', path, o).then(r => r.data),
    del: (path, o) => request('DELETE', path, o).then(r => r.data),
  }
}

/** What a network error suggests: the flag, and the variable when the client knows its name. */
function serverHint(urlEnv: string | undefined): string {
  return `Is the server running? Check the URL with \`--server\`${urlEnv ? ` or \`${urlEnv}\`` : ''}.`
}

/** `<bin>-cli/<version>`, or `<bin>-cli` when the client was not told its version. */
function userAgent(options: Pick<ApiClientOptions, 'bin' | 'version'>): string {
  return options.version ? `${options.bin}-cli/${options.version}` : `${options.bin}-cli`
}

function authHeaders(options: ApiClientOptions, accept: string): Record<string, string> {
  return {
    Accept: accept,
    'User-Agent': userAgent(options),
    ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
  }
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined
  const text = await response.text()
  if (text === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorFromResponse(
  status: number,
  body: unknown,
  method: string,
  path: string,
  bin: string
) {
  const hint = defaultHint(status, bin)
  const envelope = apiErrorSchema.safeParse(body)
  if (envelope.success) {
    return new CliApiError({
      status,
      code: envelope.data.code,
      body,
      message: envelope.data.error,
      hint,
    })
  }
  return new CliApiError({
    status,
    body,
    message: `${method} ${path} failed with HTTP ${status}`,
    hint,
  })
}

function describeCause(cause: unknown): string {
  if (cause instanceof Error) {
    const inner = (cause as { cause?: unknown }).cause
    if (inner instanceof Error && 'code' in inner) return String((inner as { code: unknown }).code)
    if (cause.name === 'TimeoutError') return 'timed out'
    return cause.message
  }
  return String(cause)
}
