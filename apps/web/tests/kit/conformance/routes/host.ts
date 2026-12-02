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
 * - a redirect sends the browser where the contract says (a path of the app, or another origin),
 *   and a success sets and clears the cookies the contract names, under the names the host maps
 *   them to;
 * - each error the contract declares happens with its status and code, in the shared envelope;
 * - a `signed-in` or `session` route refuses a request with no credentials with 401.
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
  /** The owner's API key (an `/api` credential). */
  readonly owner: Credentials
  /** The member's API key. */
  readonly member: Credentials
  /** Each person's id. */
  readonly ownerId?: string
  readonly memberId?: string
  /** Each person's browser session (the session cookie), acting in this organisation. */
  readonly sessions?: { readonly owner: Credentials; readonly member: Credentials }
}

/** A signed-in person with no organisation yet: their id, email and browser session. */
export interface RoutePerson {
  readonly id: string
  readonly email: string
  readonly session: Credentials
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
   * Send one request through the app. `without: 'embeddings'` sends it to the same app with no
   * embeddings provider resolving (`ai_not_configured`); `without: 'mcp'`, to a deployment that
   * does not ship the MCP server. Every other request shares one state, MCP shipped.
   */
  send(request: HostRequest, options?: { without?: 'embeddings' | 'mcp' }): Promise<Response>
  /** A new organisation, with its owner and a member. */
  organisation(): Promise<RouteOrganisation>
  /** A signed-in person who belongs to no organisation. */
  person?(): Promise<RoutePerson>
  /** A global admin's browser session (the admin console takes no API key). */
  globalAdmin?(): Promise<Credentials>
  /**
   * The name a cookie the contracts name by its deployed name (`__Host-session`) is written under
   * here: the same, except on a local http app, which writes `dev-<name>-<port>`. Default: as is.
   */
  cookieName?(deployed: string): string
  /** A sign-in provider this deployment has configured (`google`), for the OAuth start. */
  readonly oauthProvider?: string
  /** An address a unit requires single sign-on for, when one does. */
  readonly ssoRequiredEmail?: string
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
    /** A pending invitation of the organisation, its token, and the invitee's session. */
    invitation?(
      org: RouteOrganisation
    ): Promise<{ readonly id: string; readonly token: string; readonly invitee: Credentials }>
    /** A pending access request from a person with no organisation; its id. */
    accessRequest?(): Promise<string>
    /** A live MCP connection of the organisation's owner; its id. */
    mcpConnection?(org: RouteOrganisation): Promise<string>
    /** An AI answer of the organisation its member may rate: a chat answer of theirs. */
    answer?(
      org: RouteOrganisation
    ): Promise<{ readonly target: 'message' | 'agent_run'; readonly targetId: string }>
    /** Restrict something of the organisation to the group, so the group controls access to it. */
    restrictTo?(org: RouteOrganisation, groupId: string): Promise<void>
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
  options?: { without?: 'embeddings' | 'mcp' }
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
  expectCookies(host, route, res)
  if (route.answer === 'redirect') {
    const location = res.headers.get('location')
    expect(location, `${route.id}: a redirect names where`).toBeTruthy()
    const target = new URL(location ?? '', APP_ORIGIN)
    if (route.redirect === 'app') {
      expect(target.origin, `${route.id}: redirects within the app, not to ${location}`).toBe(
        APP_ORIGIN
      )
    } else {
      expect(target.origin, `${route.id}: redirects to another origin, not ${location}`).not.toBe(
        APP_ORIGIN
      )
    }
    return null
  }
  if (route.response === null || res.status === 204) return null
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

/** The origin the host's requests are made against (a path is resolved on it). */
const APP_ORIGIN = 'http://localhost'

/** The cookies a response writes, by name: whether each was given a value or cleared. */
export function cookiesOf(res: Response): Map<string, 'set' | 'cleared'> {
  const out = new Map<string, 'set' | 'cleared'>()
  for (const line of res.headers.getSetCookie()) {
    const [pair = '', ...attributes] = line.split(';').map(s => s.trim())
    const eq = pair.indexOf('=')
    const name = pair.slice(0, eq)
    const value = pair.slice(eq + 1)
    const expired = attributes.some(
      a => /^max-age=0$/i.test(a) || (/^expires=/i.test(a) && Date.parse(a.slice(8)) <= Date.now())
    )
    out.set(name, value === '' || expired ? 'cleared' : 'set')
  }
  return out
}

/** The cookie rule: a success sets and clears each cookie its contract names. */
export function expectCookies(host: RouteHost, route: AnyRouteContract, res: Response): void {
  const written = cookiesOf(res)
  const named = (cookie: string) => host.cookieName?.(cookie) ?? cookie
  for (const cookie of route.cookies.set) {
    expect(written.get(named(cookie)), `${route.id}: sets ${named(cookie)}`).toBe('set')
  }
  for (const cookie of route.cookies.cleared) {
    expect(written.get(named(cookie)), `${route.id}: clears ${named(cookie)}`).toBe('cleared')
  }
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

/**
 * The sign-in rule, one test: a `signed-in` route (an API key or the session) or a `session` route
 * (the session cookie only) refuses a request without credentials.
 */
export function itRequiresSignIn(
  host: RouteHost,
  route: AnyRouteContract,
  call: () => ContractCall | Promise<ContractCall> = () => ({})
): void {
  it(`${route.id}: refuses a request with no credentials, 401`, async () => {
    expect(['signed-in', 'session']).toContain(route.auth)
    const res = await callAs(host, route, undefined, await call())
    await expectRefusal(res, { status: 401, when: 'no credentials' })
  })
}

/** The `session` rule, one test: an API key, of any organisation, is not a credential here. */
export function itRefusesApiKeys(
  host: RouteHost,
  route: AnyRouteContract,
  apiKey: () => Promise<Credentials>,
  call: () => ContractCall | Promise<ContractCall> = () => ({})
): void {
  it(`${route.id}: takes the session cookie only; an API key is 401`, async () => {
    expect(route.auth).toBe('session')
    const res = await callAs(host, route, await apiKey(), await call())
    await expectRefusal(res, { status: 401, when: 'an API key' })
  })
}

/** The step a host must supply for a suite, or the test fails naming it. */
export function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`the RouteHost supplies no ${what}`)
  return value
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
