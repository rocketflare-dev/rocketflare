/**
 * The UI fixtures that need no app: fetch stubs and responses, the standard ids, a user, a tenant,
 * a page of items, a query client with retries off. The render harness itself, and the session
 * fixtures (whose permissions are packed from the app's units), are the app's
 * (`tests/ui/helpers/renderWithProviders.tsx`), handed in through `provideTestApp`
 * (`./test-app.ts`) and re-exported by `@testkit/integration`.
 */
import type { SessionResponse, TenantSummary, User } from '@rocketflare/kit-contracts/identity/auth'
import type { KitUi } from '@rocketflare/kit-ui/kit-ui'
import { QueryClient } from '@tanstack/react-query'
import type { RenderOptions } from '@testing-library/react'
import { vi } from 'vitest'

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

/** `{ items, pagination }` for a one-page list response. */
export function paged<T>(items: T[], pageSize = 25) {
  return {
    items,
    pagination: { page: 1, pageSize, total: items.length, totalPages: 1 },
  }
}
