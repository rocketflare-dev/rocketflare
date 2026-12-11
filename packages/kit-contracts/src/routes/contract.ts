/**
 * A route contract: ONE typed object per route a sealed caller calls, read by three users from the
 * same definition.
 *
 * - **The route** (the app's own file) validates its input with the contract's schemas and types
 *   its answer with {@link RouteResponse}: `validate('query', listMembersRoute.query)` and
 *   `c.json(body satisfies RouteResponse<typeof listMembersRoute>)`. It keeps its own path string:
 *   the contract says where a caller sends, the route says where it listens, and the conformance
 *   suite says whether they still meet.
 * - **The caller** (a CLI command, a UI hook) builds its request from it (`pathOf`, the method, the
 *   query and body types) and parses the answer with {@link responseSchemaOf}, so the path string
 *   exists in the contract and nowhere in the caller.
 * - **The conformance suite** (`@testkit/conformance/routes/<area>`) sends the contract's request to
 *   the app's own routes and asserts the answer parses, each declared error happens as stated, and
 *   a signed-out request is refused where the contract says so.
 *
 * Shapes are never redefined here: a contract binds schemas that already exist (in a sibling
 * module, or built for the app by the `kit/` builders) to a method and a path. A schema that embeds
 * a closed set the app's units open (an agent key, a feature name) is a FUNCTION of the app's
 * contracts slice, `({ agents }: KitContractsSlice<'agents'>) => agents.agentListResponseSchema`,
 * resolved by the caller with the contracts it holds (`ctx.contracts`, `useContracts()`), never by
 * importing the app's object.
 *
 * Browser-safe: zod only, and only its types.
 */
import type { z } from 'zod'

/** How a request's body is sent: JSON, a multipart form, or the raw bytes of a file. */
export type RouteEncoding = 'json' | 'multipart' | 'binary'

/** The verbs a route answers. */
export type RouteMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/**
 * How the answer arrives: one JSON body; NDJSON lines (`response` is each line); a server-sent
 * event stream (`response` is each event's `data`); or a redirect a browser follows (no body).
 */
export type RouteAnswer = 'json' | 'ndjson' | 'sse' | 'redirect'

/**
 * Who may call it: anyone; a signed-in caller (a session cookie or an API key); or a signed-in
 * browser only (`'session'`: the session cookie, which an API key does not replace).
 */
export type RouteAuth = 'public' | 'signed-in' | 'session'

/**
 * Where a redirect sends the browser: a path of the app itself (`'app'`, `/login?…`), or another
 * origin (`'external'`, an identity provider's authorisation URL).
 */
export type RouteRedirect = 'app' | 'external'

/**
 * The cookies a success writes and clears, by their deployed names (`__Host-session`): part of
 * the promise for a sign-in route as much as its body. A local http app writes a `__Host-` cookie
 * under its port's name; the suite asks the host for the name it uses.
 */
export interface RouteCookies {
  readonly set: readonly string[]
  readonly cleared: readonly string[]
}

/**
 * How a server-sent event stream (`answer: 'sse'`) ends. `terminal`: the event types (each data's
 * `type`) after which the server sends nothing more. `onClose`: what a close with no terminal event
 * means to the caller — `reconnect` (a read-only tail: a redeploy, an idle or duration cap, a
 * dropped connection; open it again from `cursor`) or `cancelled` (the caller went away; a normal
 * end, never an error). `cursor`: the query parameter that takes the SSE `id:` of the last frame
 * received, when the stream resumes. Everything that can fail does so before the first frame, as
 * the shared JSON envelope with a status `errors` lists.
 */
export interface RouteStream {
  readonly terminal: readonly string[]
  readonly onClose: 'reconnect' | 'cancelled'
  readonly cursor?: string
}

/**
 * An error the contract promises: the status, the `code` of the envelope (`{ error, statusCode,
 * code? }`) when the caller branches on it, and when it happens, in words. A caller may branch on a
 * declared error and on nothing else; the conformance suite produces each one.
 */
export interface RouteError {
  readonly status: number
  readonly code?: string
  readonly when: string
}

/**
 * The error a route declares when it only makes sense with several organisations (creating or
 * deleting one, choosing one, a per-organisation override): under `TENANCY_MODE=single` it answers
 * 404 `tenancy_mode_single` to every caller, by design (kit-core's `requireMultiTenant`). The
 * route conformance suite reads it to expect that answer from a single-mode app.
 */
export const MULTI_TENANT_ONLY = {
  status: 404,
  code: 'tenancy_mode_single',
  when: 'the deployment runs one organisation (TENANCY_MODE=single)',
} as const satisfies RouteError

/**
 * Where a contract's schema comes from: a schema, or a function of the app's contracts slice. The
 * slice is the function's parameter type (`KitContractsSlice<'agents'>`), read back by
 * {@link RouteSlice}.
 */
// biome-ignore lint/suspicious/noExplicitAny: any slice; its type is read back by RouteSlice.
export type SchemaSource = z.ZodType | ((contracts: any) => z.ZodType)

/** The names of a path template's holes: `'/api/runs/:id/asks/:key'` → `'id' | 'key'`. */
export type PathParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | PathParamNames<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? Name
    : never

/** The values a path template's holes take: `{ id: string, key: string }`, or nothing. */
export type PathParams<P extends string> = { readonly [K in PathParamNames<P>]: string }

export interface RouteContract<
  P extends string = string,
  M extends RouteMethod = RouteMethod,
  R extends SchemaSource | null = SchemaSource | null,
  Q extends SchemaSource | undefined = SchemaSource | undefined,
  B extends SchemaSource | undefined = SchemaSource | undefined,
  Pa extends z.ZodType | undefined = z.ZodType | undefined,
> {
  /** `<area>.<name>`, unique: what a suite's rule and a failure name. */
  readonly id: string
  readonly method: M
  /** The path as a caller sends it, holes written `:name` (Hono's syntax). */
  readonly path: P
  /** What the holes must hold (the route's `validate('param', …)`); absent: any non-empty string. */
  readonly params: Pa
  readonly auth: RouteAuth
  /** The query a caller may send and the route validates. */
  readonly query: Q
  /** The JSON body (`encoding: 'multipart'`: the form's fields; `'binary'`: none, raw bytes). */
  readonly body: B
  readonly encoding: RouteEncoding
  /** What a success answers: its body, each NDJSON line, or each SSE event's data; null for none. */
  readonly response: R
  readonly answer: RouteAnswer
  /** For `answer: 'sse'`, how the stream ends; null for any other answer. */
  readonly stream: RouteStream | null
  /** The success statuses, the first the usual one. */
  readonly status: readonly number[]
  /** The errors the contract promises, beyond the 401 `auth: 'signed-in'` already states. */
  readonly errors: readonly RouteError[]
  /** For `answer: 'redirect'`: where a success sends the browser; null otherwise. */
  readonly redirect: RouteRedirect | null
  /** The cookies a success writes and clears (none, unless stated). */
  readonly cookies: RouteCookies
}

/** Any contract, whatever its parameters. */
export type AnyRouteContract = RouteContract<
  string,
  RouteMethod,
  SchemaSource | null,
  SchemaSource | undefined,
  SchemaSource | undefined,
  z.ZodType | undefined
>

type SliceOf<T> = T extends (contracts: infer S) => z.ZodType ? S : never
type Intersect<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never

/**
 * The contracts slice a contract's schemas are built from: the parameter of its schema functions
 * (`KitContractsSlice<'agents'>`), or `undefined` when every schema is fixed.
 */
export type RouteSlice<C extends AnyRouteContract> = [
  SliceOf<C['response'] | C['query'] | C['body']>,
] extends [never]
  ? undefined
  : Intersect<SliceOf<C['response'] | C['query'] | C['body']>>

type Resolved<T> = T extends (contracts: never) => infer Z ? Z : T

/** The parsed success answer (each line or event, for a stream). */
export type RouteResponse<C extends AnyRouteContract> =
  Resolved<C['response']> extends z.ZodType ? z.output<Resolved<C['response']>> : undefined

/** The body a caller sends (the schema's input). */
export type RouteBody<C extends AnyRouteContract> =
  Resolved<C['body']> extends z.ZodType ? z.input<Resolved<C['body']>> : undefined

/** A query value as a caller holds it; `undefined` and `null` are left out of the URL. */
export type QueryValue = string | number | boolean | undefined | null

/** The query a caller sends: the schema's keys, each a plain value (the route coerces). */
export type RouteQuery<C extends AnyRouteContract> =
  Resolved<C['query']> extends z.ZodType
    ? { readonly [K in keyof z.input<Resolved<C['query']>>]?: QueryValue }
    : undefined

interface RouteDefinition<
  P extends string,
  M extends RouteMethod,
  R extends SchemaSource | null,
  Q extends SchemaSource | undefined,
  B extends SchemaSource | undefined,
  Pa extends z.ZodType | undefined,
> {
  id: string
  method: M
  path: P
  params?: Pa
  /** Default `'signed-in'`. */
  auth?: RouteAuth
  query?: Q
  body?: B
  encoding?: RouteEncoding
  response: R
  /** Default `'json'`. */
  answer?: RouteAnswer
  /** Required with `answer: 'sse'`, refused with any other. */
  stream?: RouteStream
  /** Default `[200]`. */
  status?: readonly number[]
  errors?: readonly RouteError[]
  /** Required for `answer: 'redirect'`. */
  redirect?: RouteRedirect
  /** Default: none set, none cleared. */
  cookies?: { readonly set?: readonly string[]; readonly cleared?: readonly string[] }
}

/**
 * A contract from its definition, the defaults filled in. A schema built from the app's contracts
 * is a function of the slice it reads:
 * `response: ({ agents }: KitContractsSlice<'agents'>) => agents.agentListResponseSchema`.
 *
 * Marked free of side effects, so a bundle keeps only the contracts its code reads: an eager hook
 * importing one route of an area does not ship the rest. (Its refusals are checked where every
 * contract is evaluated: the config tests.)
 */
/* @__NO_SIDE_EFFECTS__ */
export function defineRoute<
  const P extends string,
  const M extends RouteMethod,
  R extends SchemaSource | null,
  Q extends SchemaSource | undefined = undefined,
  B extends SchemaSource | undefined = undefined,
  Pa extends z.ZodType | undefined = undefined,
>(definition: RouteDefinition<P, M, R, Q, B, Pa>): RouteContract<P, M, R, Q, B, Pa> {
  const answer = definition.answer ?? 'json'
  if ((answer === 'sse') !== (definition.stream !== undefined)) {
    throw new Error(`${definition.id}: a stream says how it ends, and only a stream does`)
  }
  return Object.freeze({
    id: definition.id,
    method: definition.method,
    path: definition.path,
    params: definition.params as Pa,
    auth: definition.auth ?? 'signed-in',
    query: definition.query as Q,
    body: definition.body as B,
    encoding: definition.encoding ?? 'json',
    response: definition.response,
    answer,
    stream: definition.stream
      ? Object.freeze({
          ...definition.stream,
          terminal: Object.freeze([...definition.stream.terminal]),
        })
      : null,
    status: Object.freeze([...(definition.status ?? [200])]),
    errors: Object.freeze([...(definition.errors ?? [])]),
    redirect: definition.redirect ?? (definition.answer === 'redirect' ? 'app' : null),
    cookies: Object.freeze({
      set: Object.freeze([...(definition.cookies?.set ?? [])]),
      cleared: Object.freeze([...(definition.cookies?.cleared ?? [])]),
    }),
  })
}

const HOLE = /:([A-Za-z0-9_]+)/g

/** The hole names of a path template, in order. */
export function pathParamNames(path: string): string[] {
  return [...path.matchAll(HOLE)].map(m => m[1] as string)
}

/** `pathOf`'s arguments: none for a path with no holes, else every hole's value. */
export type PathArgs<P extends string> = [PathParamNames<P>] extends [never]
  ? []
  : [params: PathParams<P>]

/**
 * The path a caller sends: the template with each hole's value URI-encoded, so an id holding `/`
 * or `?` stays one segment. A missing or empty value throws rather than sending `/api/x/`.
 */
export function pathOf<C extends AnyRouteContract>(route: C, ...args: PathArgs<C['path']>): string {
  const params = (args[0] ?? {}) as Record<string, string | undefined>
  return route.path.replace(HOLE, (_, name: string) => {
    const value = params[name]
    if (value === undefined || value === '') {
      throw new Error(`${route.id}: no value for :${name} in ${route.path}`)
    }
    return encodeURIComponent(value)
  })
}

const resolvedBySource = new WeakMap<object, WeakMap<object, z.ZodType>>()

/**
 * A schema source resolved against the app's contracts: a fixed schema as is; a function called
 * once per contracts object (the answer is cached, so a list schema is built once, not per call).
 */
export function resolveSchema(source: SchemaSource, contracts: unknown): z.ZodType {
  if (typeof source !== 'function') return source
  if (contracts === undefined || contracts === null || typeof contracts !== 'object') {
    throw new Error('This route contract is built from the app’s contracts: pass them')
  }
  let byContracts = resolvedBySource.get(source)
  if (!byContracts) {
    byContracts = new WeakMap()
    resolvedBySource.set(source, byContracts)
  }
  let schema = byContracts.get(contracts)
  if (!schema) {
    schema = source(contracts)
    byContracts.set(contracts, schema)
  }
  return schema
}

/** What a contract's slice-built schemas need: the contracts, unless it is built from none. */
export type ContractsArg<C extends AnyRouteContract> =
  RouteSlice<C> extends undefined ? [contracts?: undefined] : [contracts: RouteSlice<C>]

/** The schema a success answer parses with (each line or event, for a stream). */
export function responseSchemaOf<C extends AnyRouteContract>(
  route: C,
  ...[contracts]: ContractsArg<C>
): z.ZodType<RouteResponse<C>> {
  if (route.response === null) throw new Error(`${route.id} answers no body`)
  return resolveSchema(route.response, contracts) as z.ZodType<RouteResponse<C>>
}

/** The schema the request body validates with, or null when the route takes none. */
export function bodySchemaOf<C extends AnyRouteContract>(
  route: C,
  ...[contracts]: ContractsArg<C>
): z.ZodType | null {
  return route.body === undefined ? null : resolveSchema(route.body, contracts)
}

/** The schema the query validates with, or null when the route takes none. */
export function querySchemaOf<C extends AnyRouteContract>(
  route: C,
  ...[contracts]: ContractsArg<C>
): z.ZodType | null {
  return route.query === undefined ? null : resolveSchema(route.query, contracts)
}
