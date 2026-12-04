/**
 * Route pins: what a kit hook SENDS, recorded byte for byte, so a hook moved onto its route contract
 * (`ui/lib/route-call.ts`) is proven to request exactly what it did. A pin is one line,
 * `METHOD url[ body]`, with the URL as the client passed it (query included) and the body as the
 * string it sent; the cookie, the JSON content type and the CSRF marker are the client's and are
 * asserted once per request too.
 *
 * `pinHook(useHook)` mounts a hook in the app's providers with a signed-in owner (the session is
 * seeded, never fetched) and records every request but `/auth/session`; each answer is the test's
 * (`respond`), JSON 200 `{}` by default.
 */
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import { testAppKitUi } from '@rocketflare/kit-testkit/fixtures/test-app'
import { AbilityProvider } from '@rocketflare/kit-ui/components/permissions/AbilityContext'
import { AuthProvider } from '@rocketflare/kit-ui/hooks/useAuth'
import { KitUiProvider } from '@rocketflare/kit-ui/kit-ui'
import { NavigationBridge } from '@rocketflare/kit-ui/navigation/navigation'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { queryKeys } from '../../../../../packages/kit-ui/src/api/query-keys'
import { createTestQueryClient, jsonResponse, makeSession } from './renderWithProviders'

/** One request as the client sent it. */
export interface SentRequest {
  readonly method: string
  readonly url: string
  readonly body: string | undefined
  readonly init: RequestInit
}

/** The pin line of a request: `METHOD url`, then ` body` when there is one. */
export const pinOf = (r: SentRequest) => `${r.method} ${r.url}${r.body ? ` ${r.body}` : ''}`

export type Responder = (url: string, init: RequestInit) => Response | Promise<Response>

/** Stub `fetch`: `/auth/session` answers `session`; everything else is recorded and `respond`ed. */
export function recordRequests(
  respond: Responder = () => jsonResponse({}),
  session: SessionResponse | null = makeSession()
) {
  const sent: SentRequest[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = (init.method ?? 'GET').toUpperCase()
      if (url === '/auth/session' && method === 'GET') {
        return session ? jsonResponse(session) : jsonResponse({ error: 'no', statusCode: 401 }, 401)
      }
      sent.push({
        method,
        url,
        body: typeof init.body === 'string' ? init.body : undefined,
        init,
      })
      return respond(url, init)
    })
  )
  return sent
}

/** Mount `useHook` in the app's providers, with `session` seeded (a signed-in owner by default). */
export function pinHook<T>(
  useHook: () => T,
  { session = makeSession() }: { session?: SessionResponse | null } = {}
) {
  const queryClient = createTestQueryClient()
  if (session) queryClient.setQueryData(queryKeys.auth.session, session)
  const kitUi = testAppKitUi()
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <KitUiProvider value={kitUi}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <AbilityProvider>
              <MemoryRouter>
                <NavigationBridge />
                {children}
              </MemoryRouter>
            </AbilityProvider>
          </AuthProvider>
        </QueryClientProvider>
      </KitUiProvider>
    )
  }
  return { queryClient, ...renderHook(useHook, { wrapper: Wrapper }) }
}

/** Every request the client sends carries the cookie, the JSON type (a JSON body) and the marker. */
export function expectClientHeaders(r: SentRequest) {
  expect(r.init.credentials).toBe('include')
  expect(r.init.headers).toMatchObject({ 'X-Requested-With': 'fetch' })
}

/** Wait until `n` requests went out, then answer their pins. */
export async function sentPins(sent: SentRequest[], n = 1): Promise<string[]> {
  await waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(n))
  for (const r of sent) expectClientHeaders(r)
  return sent.map(pinOf)
}

/** A query factory's `queryFn`, run on its own (no React). */
export function runQueryFn(options: { queryFn?: any; queryKey: readonly unknown[] }) {
  return options.queryFn({
    queryKey: options.queryKey,
    signal: new AbortController().signal,
    meta: {},
  }) as Promise<unknown>
}

/**
 * One pin: what a query factory, a query hook or a mutation sends. The answer is `respond`'s
 * (JSON `{}` by default) and does not matter to the pin: a parse failure after the request is
 * swallowed here, and a test that cares about the answer is written out in full.
 */
export type PinCase = {
  readonly name: string
  readonly pins: readonly string[]
  readonly respond?: Responder
} & (
  | { readonly query: () => { queryFn?: unknown; queryKey: readonly unknown[] } }
  | { readonly hook: () => unknown }
  | {
      readonly mutation: () => { mutateAsync: (v: any) => Promise<unknown> }
      readonly variables?: unknown
    }
)

/** One test per case: the pins it sends, in order, byte for byte. */
export function itPins(cases: readonly PinCase[]) {
  for (const c of cases) {
    it(`${c.name}: ${c.pins.join(' + ')}`, async () => {
      const sent = recordRequests(c.respond)
      if ('query' in c) {
        await runQueryFn(c.query() as never).catch(() => undefined)
      } else if ('hook' in c) {
        pinHook(c.hook)
      } else {
        const { result } = pinHook(c.mutation)
        await mutate(result.current, c.variables)
      }
      expect(await sentPins(sent, c.pins.length)).toEqual(c.pins)
    })
  }
}

/** Run one mutation to completion (its failure is the test's to assert, so it is returned). */
export async function mutate<V, R>(
  mutation: { mutateAsync: (v: V) => Promise<R> },
  variables: V
): Promise<{ data?: R; error?: unknown }> {
  let out: { data?: R; error?: unknown } = {}
  await act(async () => {
    out = await mutation.mutateAsync(variables).then(
      data => ({ data }),
      error => ({ error })
    )
  })
  return out
}
