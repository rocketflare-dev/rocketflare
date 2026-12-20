/**
 * The UI fixtures that need no app: fetch stubs and responses, the standard ids, a user, a tenant,
 * an upload ticket, a page of items, a query client with retries off. One reads the app's
 * contracts when called: an agent run, whose `agentKey` is one of the app's agents. The render harness itself, and the session
 * fixtures (whose permissions are packed from the app's units), are the app's
 * (`tests/ui/helpers/renderWithProviders.tsx`), handed in through `provideTestApp`
 * (`./test-app.ts`) and re-exported by `@testkit/integration`.
 */
import type { SessionResponse, TenantSummary, User } from '@rocketflare/kit-contracts/identity/auth'
import type { AgentRunWithEvents } from '@rocketflare/kit-contracts/registry/agents'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import {
  type CreateUploadResponse,
  createUploadResponseSchema,
} from '@rocketflare/kit-contracts/uploads'
import { buildAbility, packRules } from '@rocketflare/kit-core/permissions/internal'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { KitUi } from '@rocketflare/kit-ui/kit-ui'
import { QueryClient } from '@tanstack/react-query'
import type { RenderOptions } from '@testing-library/react'
import { vi } from 'vitest'
import { testAppKitUi } from './test-app'

// ------------------------------------------------------------------ the render's options

/** The options of the harness's render (`renderWithProviders`). */
export interface ProviderOptions extends Omit<RenderOptions, 'wrapper'> {
  /** Initial router location (default `/`) */
  route?: string
  /** Supply your own client to assert on the cache */
  queryClient?: QueryClient
  /**
   * `SessionResponse` → signed in (seeded + fetch-stubbed); `null` → `/auth/session` answers 401;
   * omitted → the auth stack is mounted and fetch is left exactly as the test stubbed it; with no
   * stub at all, `/auth/session` answers 401 as for `null` and anything else 404. Never a real
   * request: `AuthProvider` asks for the session on mount, and an unstubbed one settles after the
   * file's environment is torn down ("window is not defined" from react-dom, failing the run).
   */
  session?: SessionResponse | null
  /**
   * The UI assembly to mount; default the app's (`ui/kit.ts`). `testKitUi()` from
   * `@testkit/integration` is one with no app, for a block tested on its own.
   */
  kitUi?: KitUi
}

// ------------------------------------------------------------------ query client

/** A fresh client with retries off so failing queries settle immediately. */
export function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
}

// ------------------------------------------------------------------ fetch stubs

/** JSON `Response` helper for `vi.stubGlobal('fetch', …)`. */
export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function errorResponse(status: number, error = 'Error', code?: string) {
  return jsonResponse({ error, statusCode: status, code }, status)
}

export const notFoundResponse = () => errorResponse(404, 'Not found', 'not_found')
export const unauthorizedResponse = () => errorResponse(401, 'Unauthorized', 'unauthorized')

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** `{ 'GET /api/members': handler }`; the method defaults to GET when omitted from the key. */
export type RouteTable = Record<
  string,
  Response | unknown | ((init: RequestInit | undefined, url: URL) => Response | unknown)
>

function urlOf(input: RequestInfo | URL): URL {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  return new URL(raw, 'http://localhost')
}

function toResponse(value: unknown): Response {
  if (value instanceof Response) return value
  if (value === undefined) return new Response(null, { status: 204 })
  return jsonResponse(value)
}

/**
 * Stub `fetch` from a route table. Keys are `"METHOD /path"` (path compared without the query
 * string); unmatched requests 404 with the shared envelope. Returns the mock for call assertions.
 */
export function stubFetch(routes: RouteTable = {}) {
  const fn = vi.fn<FetchLike>(async (input, init) => {
    const url = urlOf(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    for (const [key, value] of Object.entries(routes)) {
      const [m, p] = key.includes(' ') ? key.split(' ', 2) : ['GET', key]
      if (m.toUpperCase() !== method || p !== url.pathname) continue
      return toResponse(typeof value === 'function' ? value(init, url) : value)
    }
    return notFoundResponse()
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

/** Layer a `/auth/session` answer over whatever `fetch` the test already installed. */
export function stubSessionFetch(session: SessionResponse | null) {
  const previous: FetchLike | undefined =
    typeof globalThis.fetch === 'function' ? (globalThis.fetch as FetchLike) : undefined
  const fn = vi.fn<FetchLike>(async (input, init) => {
    const url = urlOf(input)
    if (url.pathname === '/auth/session' && (init?.method ?? 'GET').toUpperCase() === 'GET') {
      return session ? jsonResponse(session) : unauthorizedResponse()
    }
    if (previous) return previous(input, init)
    return notFoundResponse()
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

/** Stub `fetch` so `/api/health` answers with the given app info; everything else 404s. */
export function stubHealthFetch(info: Record<string, unknown> = {}) {
  return stubFetch({
    '/api/health': { status: 'ok', version: '1.2.3', env: 'staging', ...info },
  })
}

/** Body of the JSON request made to `"METHOD /path"`, or undefined if never called. */
export function requestBody(fetchMock: ReturnType<typeof vi.fn<FetchLike>>, key: string) {
  const [m, p] = key.split(' ', 2)
  const call = fetchMock.mock.calls.find(([input, init]) => {
    return (init?.method ?? 'GET').toUpperCase() === m && urlOf(input).pathname === p
  })
  if (!call?.[1]?.body) return undefined
  return JSON.parse(String(call[1].body)) as unknown
}

// --------------------------------------------------------------------- fixtures

export const IDS = {
  user: '11111111-1111-4111-8111-111111111111',
  otherUser: '22222222-2222-4222-8222-222222222222',
  tenant: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  otherTenant: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
}

export function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: IDS.user,
    email: 'owner@example.test',
    name: 'Olive Owner',
    avatarUrl: null,
    isGlobalAdmin: false,
    emailVerifiedAt: new Date('2025-01-01T00:00:00Z'),
    createdAt: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  }
}

export function makeTenant(overrides: Partial<TenantSummary> = {}): TenantSummary {
  return { id: IDS.tenant, name: 'Acme', slug: 'acme', role: 'owner', ...overrides }
}

const RUN_ID = '33333333-3333-4333-8333-333333333333'

/**
 * An agent run as `GET /api/agents/runs/:id` answers it (`useAgentRun`'s data): the run with its
 * events, parsed through the app's own `agentRunWithEventsSchema`, so it cannot drift from the
 * contract. By default a running run of the app's first agent, with one step under way. Reads the
 * app's contracts, so call it in a hook or a test, never while a module loads; an app with no agent
 * has no key that parses.
 */
export function makeAgentRun(overrides: Partial<AgentRunWithEvents> = {}): AgentRunWithEvents {
  const { agents } = testAppKitUi().contracts
  const agentKey = overrides.agentKey ?? agents.AGENT_KEYS[0]
  if (agentKey === undefined)
    throw new Error('makeAgentRun: the app has no agent, so no `agentKey` parses')
  const id = overrides.id ?? RUN_ID
  const at = new Date('2025-01-01T09:00:00Z')
  return agents.agentRunWithEventsSchema.parse({
    id,
    tenantId: IDS.tenant,
    agentKey,
    status: 'running',
    input: { project: 'Bridge inspection' },
    output: null,
    error: null,
    requestedByUserId: IDS.user,
    instanceId: id,
    attempt: 1,
    startedAt: at,
    finishedAt: null,
    cancelRequestedAt: null,
    committed: null,
    createdAt: at,
    requestedBy: { id: IDS.user, name: 'Olive Owner' },
    events: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        runId: id,
        seq: 1,
        type: 'step',
        data: { key: 'gather', label: 'Gathering the equipment list', status: 'running' },
        at,
      },
    ],
    ...overrides,
  })
}

/**
 * An upload ticket as `POST /api/uploads` answers it (what `api.upload` reads before the `PUT`),
 * parsed through the schema its route contract answers. Expires ten minutes from now.
 */
export function makeUploadTicket(
  overrides: Partial<CreateUploadResponse> = {}
): CreateUploadResponse {
  return createUploadResponseSchema.parse({
    uploadId: '00000000-0000-4000-8000-0000000000aa',
    method: 'PUT',
    url: 'https://storage.example.test/bucket/tenants/t/key',
    headers: { 'Content-Type': 'application/pdf', 'If-None-Match': '*' },
    expiresAt: new Date(Date.now() + 600_000),
    ...overrides,
  })
}

/** What {@link sessionPermissions} packs: one person's place in the test tenant. */
export interface SessionPermissionsOptions {
  /** The tenant role; `null` for a person with no tenant. */
  role: RegisteredRole | null
  isGlobalAdmin?: boolean
  /** The feature flags on for the session. */
  features?: string[]
  /** Default {@link IDS}`.user`. */
  userId?: string
}

/**
 * The packed permissions a session carries (`SessionResponse['permissions']`) for one person in the
 * test tenant ({@link IDS}`.tenant`): compiled from `units`' role matrix and grants and packed, as
 * the server packs them for `/auth/session`. Pass the app's units (`kit.units`): the session then
 * holds what the app's own matrix gives that role.
 */
export function sessionPermissions(
  units: readonly CoreUnit[],
  { role, isGlobalAdmin = false, features = [], userId = IDS.user }: SessionPermissionsOptions
): SessionResponse['permissions'] {
  return packRules(
    buildAbility(
      {
        role,
        isGlobalAdmin,
        features,
        actor: { kind: 'person', via: 'session', userId, tenantId: IDS.tenant, role, groupIds: [] },
      },
      units
    )
  )
}

// ------------------------------------------------------------------ module state

/**
 * Put the kit UI's module-level state back as a fresh page has it: the query cache, the toasts,
 * the realtime socket's state. The `ui` project shares one module registry per worker, so a file's
 * toasts and socket state would otherwise reach the next file: call it in the ui setup's
 * `afterEach`. Imports inside the call, so a test file's `vi.mock` applies first.
 */
export async function resetKitUiState(): Promise<void> {
  const [{ queryClient }, { useToastStore }, { useWebSocketStore }] = await Promise.all([
    import('@rocketflare/kit-ui/api/queryClient'),
    import('@rocketflare/kit-ui/components/shared'),
    import('@rocketflare/kit-ui/streams/internal/websocketStore'),
  ])
  queryClient.clear()
  useToastStore.setState(useToastStore.getInitialState(), true)
  useWebSocketStore.setState(useWebSocketStore.getInitialState(), true)
  await resetAppVersion()
}

// ------------------------------------------------------------------ deploy skew

/** The build `markAppStale` says the tab loaded: any id but the server's will do. */
const LOADED_BUILD = 'test-loaded-build'

/**
 * Mark this tab stale, as when the server answers with a newer build than the one the tab loaded
 * (kit-ui's `api/app-version`, `docs/CONCEPTS.md` §7 "Deploy skew"): `useAppStale()` turns true,
 * so `UpdateBanner` shows and the next in-app navigation is a full page load. For a domain's or a
 * plugin's test of its own shell, which cannot import kit-ui's store. `serverBuild` is the build
 * the server names (any id but `dev`). Call it inside `act()` when a component is mounted; undo it
 * with `resetAppVersion()` (`resetKitUiState` does too).
 */
export async function markAppStale(serverBuild = 'test-newer-build'): Promise<void> {
  const { noteServerBuild } = await import('@rocketflare/kit-ui/api/app-version')
  noteServerBuild(
    serverBuild,
    serverBuild === LOADED_BUILD ? `${LOADED_BUILD}-older` : LOADED_BUILD
  )
}

/** Put the tab's build state back as a fresh page has it: not stale, no check made, no reload. */
export async function resetAppVersion(): Promise<void> {
  const { resetAppVersionForTests } = await import('@rocketflare/kit-ui/api/app-version')
  resetAppVersionForTests()
}

/**
 * Hand the kit's realtime client a socket of the test's own (`factory`, called with the URL it
 * would open) in place of the browser's `WebSocket`, for a page that subscribes to live updates.
 * Returns the undo: it closes the client, gives it back the real `WebSocket` and resets the
 * connection state. Call it in a `beforeEach`, and the undo in the `afterEach`.
 */
export async function fakeRealtimeSocket(factory: (url: string) => WebSocket): Promise<() => void> {
  const [{ websocketClient }, { useWebSocketStore }] = await Promise.all([
    import('@rocketflare/kit-ui/streams/internal/websocketClient'),
    import('@rocketflare/kit-ui/streams/internal/websocketStore'),
  ])
  websocketClient.setFactory(factory)
  return () => {
    websocketClient.disconnect()
    websocketClient.setFactory(null)
    useWebSocketStore.getState().reset()
  }
}

/** `{ items, pagination }` for a one-page list response. */
export function paged<T>(items: T[], pageSize = 25) {
  return {
    items,
    pagination: { page: 1, pageSize, total: items.length, totalPages: 1 },
  }
}
