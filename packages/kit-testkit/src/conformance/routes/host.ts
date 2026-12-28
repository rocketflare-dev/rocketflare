/**
 * What the route conformance suites (`@testkit/conformance/routes/<area>`) run against, and the
 * rules every one of them applies.
 *
 * A suite holds an app's routes to the contracts its sealed clients call
 * (kit-contracts' `routes/<area>`): it sends each contract's request, built from the contract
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
 * The suites follow the app's tenancy mode, read from its own session answer (`tenancyMode`, the
 * config its routes read): a route whose contract declares `MULTI_TENANT_ONLY` answers every
 * caller that 404 `tenancy_mode_single` in a `TENANCY_MODE=single` app, and the suites assert it
 * there in place of the multi-mode answers ({@link closedHere}). A multi-mode app is held to the
 * rest, unchanged.
 *
 * They follow the app's early-access cohort too (`aheadOfRollout` on its role contracts, read
 * through {@link runsAheadOfRollout}): a flag the organisation has not overridden is on for a role
 * in the cohort whatever its rollout, so a case that asks for a flag off asks it of a role outside
 * the cohort, or through the organisation's override, which outranks the cohort.
 *
 * The suites import the contracts, this module and nothing of the app: what they need from the app
 * is a `RouteHost`, handed in by the run file (the route kit check, `checks/api/route-conformance.test.ts`,
 * over `./app-host.ts`).
 */
import type { TenancyMode } from '@rocketflare/kit-contracts/identity/auth'
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import { runsAheadOfRolloutIn } from '@rocketflare/kit-contracts/registry/roles'
import {
  type AnyRouteContract,
  MULTI_TENANT_ONLY,
  pathOf,
  type RouteError,
  resolveSchema,
} from '@rocketflare/kit-contracts/routes/contract'
import { getSessionRoute } from '@rocketflare/kit-contracts/routes/session'
import { expect, it } from 'vitest'
import type { Waivable } from '../waivers'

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

/**
 * What an app hands the route suites: its app behind every middleware, and the data they need.
 * `waive` names the cases the app changed on purpose, each with why (`../waivers.ts`; the case
 * keys and what each guards: `./cases.ts`, `ROUTE-CASES.md`).
 */
export interface RouteHost extends Waivable {
  /** The implementation's name, in the suites' titles. */
  readonly name: string
  /**
   * The app's contracts, for a contract whose schemas embed its agents or flags, and its role
   * contracts, for its early-access cohort ({@link runsAheadOfRollout}; a host without them has
   * none).
   */
  readonly contracts: KitContractsSlice<'agents' | 'features'> & Partial<KitContractsSlice<'roles'>>
  /**
   * Send one request through the app. `without` sends it to the same app missing one capability:
   * `'embeddings'`, no embeddings provider resolving (`ai_not_configured`); `'models'`, no model
   * at all, chat included; `'runs'`, no run engine (`agent_runs_not_configured`); `'mcp'`, a
   * deployment that does not ship the MCP server. Every other request shares one state.
   */
  send(request: HostRequest, options?: { without?: Without }): Promise<Response>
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
    /**
     * An AI answer of the organisation its member may rate: a chat answer of theirs, or, in an app
     * without chat, an agent run of theirs.
     */
    answer?(
      org: RouteOrganisation
    ): Promise<{ readonly target: 'message' | 'agent_run'; readonly targetId: string }>
    /**
     * Restrict something of the organisation to the group, so the group controls access to it; or
     * answer `false` when the app composes nothing a group can control access to (no unit
     * registers a visibility resource).
     */
    // biome-ignore lint/suspicious/noConfusingVoidType: a host written before `false` existed returns Promise<void>, and still fits
    restrictTo?(org: RouteOrganisation, groupId: string): Promise<void | false>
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
    /**
     * A pending tool call chat asked the organisation's owner to approve, on the owner's
     * conversation `conversationId`; its id.
     */
    chatAsk?(org: RouteOrganisation, conversationId: string): Promise<string>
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
export type Without = 'embeddings' | 'models' | 'runs' | 'mcp' | 'integrations'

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

/**
 * Whether the app runs `role` ahead of rollout (`aheadOfRollout` on its role contracts): a flag the
 * organisation has not overridden is on for that role whatever its rollout or default, and the
 * organisation's override still decides. False for a host that hands no role contracts.
 */
export function runsAheadOfRollout(host: RouteHost, role: string): boolean {
  const roles = host.contracts.roles
  return !!roles && runsAheadOfRolloutIn(roles, role)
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

/** Each host's tenancy mode, asked once. */
const modes = new WeakMap<RouteHost, Promise<TenancyMode>>()

/**
 * The tenancy mode the app runs in, as its own session answer states it (`tenancyMode`): the
 * config its routes read, never the suite's assumption. Asked once per host, as the member of a
 * new organisation (or, for a host without organisation sessions, a person with none).
 */
export function tenancyModeOf(host: RouteHost): Promise<TenancyMode> {
  let mode = modes.get(host)
  if (!mode) {
    mode = (async () => {
      const session =
        (await host.organisation()).sessions?.member ??
        (await required(host.person, 'organisation sessions or person')()).session
      const res = await callAs(host, getSessionRoute, session)
      const answer = (await expectAnswer(host, getSessionRoute, res)) as {
        tenancyMode: TenancyMode
      }
      return answer.tenancyMode
    })()
    modes.set(host, mode)
  }
  return mode
}

/**
 * The refusal `route` answers every caller in this app, by design: its declared
 * `MULTI_TENANT_ONLY` (404 `tenancy_mode_single`) when the app runs `TENANCY_MODE=single`; null
 * when the route answers in the app's mode (any route in a multi-mode app). A case asserts it in
 * place of the route's multi-mode answers.
 */
export async function closedHere(
  host: RouteHost,
  route: AnyRouteContract
): Promise<RouteError | null> {
  const refusal = route.errors.find(
    e => e.status === MULTI_TENANT_ONLY.status && e.code === MULTI_TENANT_ONLY.code
  )
  if (!refusal) return null
  return (await tenancyModeOf(host)) === 'single' ? refusal : null
}

/**
 * Refused without the credential the route takes: its 401, or, on a route closed in this app's
 * mode ({@link closedHere}), the 404 it answers everyone — which comes first is the route's.
 */
export async function expectUnauthenticated(
  host: RouteHost,
  route: AnyRouteContract,
  res: Response,
  when: string
): Promise<void> {
  const closed = await closedHere(host, route)
  if (closed && res.status === closed.status) await expectRefusal(res, closed)
  else await expectRefusal(res, { status: 401, when })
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
  const meta = { meta: { conformanceCase: `${route.id}:sign-in` } }
  it(`${route.id}: refuses a request with no credentials, 401`, meta, async () => {
    expect(['signed-in', 'session']).toContain(route.auth)
    const res = await callAs(host, route, undefined, await call())
    await expectUnauthenticated(host, route, res, 'no credentials')
  })
}

/** The `session` rule, one test: an API key, of any organisation, is not a credential here. */
export function itRefusesApiKeys(
  host: RouteHost,
  route: AnyRouteContract,
  apiKey: () => Promise<Credentials>,
  call: () => ContractCall | Promise<ContractCall> = () => ({})
): void {
  const meta = { meta: { conformanceCase: `${route.id}:session-only` } }
  it(`${route.id}: takes the session cookie only; an API key is 401`, meta, async () => {
    expect(route.auth).toBe('session')
    const res = await callAs(host, route, await apiKey(), await call())
    await expectUnauthenticated(host, route, res, 'an API key')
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
