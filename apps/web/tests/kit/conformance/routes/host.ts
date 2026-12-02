/**
 * What the route conformance suites (`@testkit/conformance/routes/<area>`) run against, and the
 * rules every one of them applies.
 *
 * A suite holds an app's routes to the contracts its sealed clients call
 * (`@rocketflare/shared/routes/<area>`): it sends each contract's request, built from the contract
 * alone, through the app's every middleware, and asserts
 *
 * - the success answer has a status the contract lists and parses with its response schema (each
 *   line, for NDJSON; a `Location`, for a redirect) — so the method and the path resolve;
 * - each error the contract declares happens with its status and code, in the shared envelope;
 * - a `signed-in` route refuses a request with no credentials with 401.
 *
 * The suites import the contracts, this module and nothing of the app: what they need from the app
 * is a `RouteHost`, handed in by the run file (`tests/api/route-conformance.test.ts` in the kit).
 */
import type { KitContractsSlice } from '@rocketflare/shared/kit/contracts'
import {
  type AnyRouteContract,
  pathOf,
  type RouteError,
  resolveSchema,
} from '@rocketflare/shared/routes/contract'
import { expect, it } from 'vitest'

/** Request headers that act as one person in one organisation (`Authorization`, a cookie…). */
export type Credentials = Readonly<Record<string, string>>

/** A fresh organisation, with an owner and a plain member, each able to call its routes. */
export interface RouteOrganisation {
  readonly id: string
  readonly owner: Credentials
  readonly member: Credentials
}

/** One request, as the host sends it. */
export interface HostRequest {
  readonly method: string
  /** The path with its query string. */
  readonly path: string
  readonly headers?: Credentials
  /** A JSON body (sent with `Content-Type: application/json`), or raw bytes for `raw`. */
  readonly json?: unknown
  readonly raw?: string
}

/** What an app hands the route suites: its app behind every middleware, and the data they need. */
export interface RouteHost {
  /** The implementation's name, in the suites' titles. */
  readonly name: string
  /** The app's contracts, for a contract whose schemas embed its agents or flags. */
  readonly contracts: KitContractsSlice<'agents' | 'features'>
  /**
   * Send one request through the app. `without` sends it to the same app missing one capability:
   * `'embeddings'`, no embeddings provider resolving (`ai_not_configured`); `'models'`, no model
   * at all, chat included; `'runs'`, no run engine (`agent_runs_not_configured`). Every other
   * request shares one state.
   */
  send(request: HostRequest, options?: { without?: Without }): Promise<Response>
  /** A new organisation, with its owner and a member. */
  organisation(): Promise<RouteOrganisation>
  /** Rows the routes read, written the way the app writes them. */
  readonly seed: {
    /** A trace the organisation's owner can read; its id. */
    trace(org: RouteOrganisation): Promise<string>
    /** A document of the organisation that failed to index, owned by its owner; its id. */
    failedDocument(org: RouteOrganisation): Promise<string>
    /** A group of the organisation; its id. */
    group(org: RouteOrganisation): Promise<string>
    /** Turn knowledge facts on (or off) for the organisation. */
    knowledgeFacts(org: RouteOrganisation, on: boolean): Promise<void>
    /** An unconfirmed fact the owner may settle (knowledge facts on); its id. */
    fact(org: RouteOrganisation): Promise<string>
    /** A document of the owner's with no text: still converting, or (`failed`) never will. */
    documentWithoutText(org: RouteOrganisation, failed: boolean): Promise<string>
    /** Turn contextual prefixes (the `knowledge-context` flag) on or off for the organisation. */
    knowledgeContext(org: RouteOrganisation, on: boolean): Promise<void>
    /**
     * A staging entity with a fact, which the owner reviews, and another of its type it may
     * merge into, both from one document (knowledge facts on).
     */
    entities(
      org: RouteOrganisation
    ): Promise<{ source: Entity; target: Entity; documentId: string }>
    /**
     * A staging entity the owner may promote to a row of the app's, and that row's id; null when
     * no unit of the app registers an entity type with a table.
     */
    promotable(org: RouteOrganisation): Promise<{ entity: Entity; rowId: string } | null>
    /** A run of the exclusive agent, started by the owner, parked on one approval; the ids. */
    pendingAsk(org: RouteOrganisation): Promise<{ runId: string; interruptId: string }>
    /** Give a conversation of the owner's history older than the window a turn replays. */
    pastTheWindow(org: RouteOrganisation, conversationId: string): Promise<void>
    /** Make the app's chat model answer every following turn with `text`, calling no tool. */
    chatReply(text: string): void
  }
  /** Agents of the app: an exclusive one and a batchable one, each with an input it takes. */
  readonly agents: {
    readonly exclusive: { readonly key: string; readonly input: unknown }
    readonly batchable: { readonly key: string; readonly input: unknown }
  }
  /** A file an organisation member may upload, and the target that takes it. */
  readonly upload: {
    readonly target: string
    readonly name: string
    readonly contentType: string
    readonly text: string
  }
}

/** What a request may be sent without (`RouteHost.send`). */
export type Without = 'embeddings' | 'models' | 'runs'

/** A knowledge entity as a route names it. */
export interface Entity {
  readonly id: string
  readonly type: string
}

/** What one call of a contract carries: the path's holes, its query, its body. */
export interface ContractCall {
  readonly params?: Readonly<Record<string, string>>
  readonly query?: Readonly<Record<string, string | number | boolean | undefined | null>>
  readonly body?: unknown
}

/** The path a call sends: the contract's template with its holes filled, then the query. */
export function pathFor(route: AnyRouteContract, call: ContractCall = {}): string {
  const path = (pathOf as (r: AnyRouteContract, p?: Record<string, string>) => string)(
    route,
    call.params
  )
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(call.query ?? {})) {
    if (value !== undefined && value !== null) search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

/** Send `route` with `call`, as `as` (no credentials when omitted). */
export function callAs(
  host: RouteHost,
  route: AnyRouteContract,
  as: Credentials | undefined,
  call: ContractCall = {},
  options?: { without?: Without }
): Promise<Response> {
  return host.send(
    {
      method: route.method,
      path: pathFor(route, call),
      ...(as && { headers: as }),
      ...(call.body !== undefined && { json: call.body }),
    },
    options
  )
}

/**
 * The success rule: a status the contract lists, and an answer its response schema parses — each
 * NDJSON line, or a redirect's `Location`. Answers the parsed body (the lines, for NDJSON).
 */
export async function expectAnswer(
  host: RouteHost,
  route: AnyRouteContract,
  res: Response
): Promise<unknown> {
  const text = await res.text()
  expect(route.status, `${route.id}: ${res.status} ${text.slice(0, 300)}`).toContain(res.status)
  if (route.answer === 'redirect') {
    expect(res.headers.get('location'), `${route.id}: a redirect names where`).toBeTruthy()
    return null
  }
  if (route.response === null) return null
  const schema = resolveSchema(route.response, host.contracts)
  if (route.answer === 'ndjson') {
    const lines = text.split('\n').filter(l => l.length > 0)
    return lines.map(line => {
      const parsed = schema.safeParse(JSON.parse(line))
      expect(parsed.error?.issues, `${route.id}: ${line.slice(0, 200)}`).toBeUndefined()
      return parsed.data
    })
  }
  const parsed = schema.safeParse(JSON.parse(text))
  expect(parsed.error?.issues, `${route.id}: ${text.slice(0, 300)}`).toBeUndefined()
  return parsed.data
}

/**
 * The stream rule (`answer: 'sse'`): a `text/event-stream` answer whose every frame is `data:`
 * lines only (no `event:`; an `id:` allowed) holding one event that parses with the contract's
 * response, ending with one of the contract's terminal events and nothing after it. Reads the body
 * to its end, so call it on a stream the server closes. Answers the parsed events.
 */
export async function expectStream(
  host: RouteHost,
  route: AnyRouteContract,
  res: Response
): Promise<Array<{ type: string } & Record<string, unknown>>> {
  expect(route.answer).toBe('sse')
  const text = await res.text()
  expect(route.status, `${route.id}: ${res.status} ${text.slice(0, 300)}`).toContain(res.status)
  expect(res.headers.get('content-type') ?? '').toMatch(/^text\/event-stream/)
  const schema = resolveSchema(route.response as NonNullable<typeof route.response>, host.contracts)
  const frames = text
    .replace(/\r\n/g, '\n')
    .split('\n\n')
    .filter(f => f.trim().length > 0)
  const events = frames.map(frame => {
    const lines = frame.split('\n').filter(l => l.length > 0 && !l.startsWith(':'))
    const fields = lines.map(l => l.slice(0, l.indexOf(':')))
    expect(
      fields.every(f => f === 'data' || f === 'id'),
      `${route.id}: ${frame}`
    ).toBe(true)
    const data = lines
      .filter(l => l.startsWith('data:'))
      .map(l => l.slice(5).replace(/^ /, ''))
      .join('\n')
    const parsed = schema.safeParse(JSON.parse(data))
    expect(parsed.error?.issues, `${route.id}: ${data.slice(0, 200)}`).toBeUndefined()
    return parsed.data as { type: string } & Record<string, unknown>
  })
  const terminal = route.stream?.terminal ?? []
  const end = events.findIndex(e => terminal.includes(e.type))
  expect(end, `${route.id}: no terminal event in ${events.map(e => e.type).join(', ')}`).toBe(
    events.length - 1
  )
  return events
}

/** The error `route` declares with `status` (and `code`): a suite names only declared errors. */
export function declared(route: AnyRouteContract, status: number, code?: string): RouteError {
  const error = route.errors.find(
    e => e.status === status && (code === undefined || e.code === code)
  )
  if (!error) throw new Error(`${route.id} declares no ${status}${code ? ` ${code}` : ''}`)
  return error
}

/** The error rule: the declared status and code, in the shared envelope. */
export async function expectRefusal(res: Response, error: RouteError): Promise<void> {
  const text = await res.text()
  expect(res.status, text.slice(0, 300)).toBe(error.status)
  const body = JSON.parse(text) as { error?: unknown; statusCode?: unknown; code?: unknown }
  expect(typeof body.error).toBe('string')
  expect(body.statusCode).toBe(error.status)
  if (error.code !== undefined) expect(body.code).toBe(error.code)
}

/** The sign-in rule, one test: a `signed-in` route refuses a request without credentials. */
export function itRequiresSignIn(
  host: RouteHost,
  route: AnyRouteContract,
  call: () => ContractCall | Promise<ContractCall> = () => ({})
): void {
  it(`${route.id}: refuses a request with no credentials, 401`, async () => {
    expect(route.auth).toBe('signed-in')
    const res = await callAs(host, route, undefined, await call())
    await expectRefusal(res, { status: 401, when: 'no credentials' })
  })
}

/** A uuid no row has. */
export const NO_SUCH_ID = '00000000-0000-4000-8000-00000000c0de'

/** One value per key, computed on first use: a suite's organisation, created once for its tests. */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined
  return () => {
    value ??= make()
    return value
  }
}
