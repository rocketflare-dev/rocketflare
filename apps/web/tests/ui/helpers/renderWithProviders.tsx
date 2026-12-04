/**
 * The app's UI test harness: the render (its provider tree reads the app's UI assembly and seeds
 * the session cache) and the session fixtures (permissions packed from the app's units). The test
 * kit receives it through `provideTestApp` (`tests/test-app.ts`) and re-exports it from
 * `@testkit/integration`; the fixtures that need no app are the test kit's, re-exported here.
 *
 * Test harness for the UI (06 §12). Wraps `KitUiProvider` (the app's UI assembly, or the `kitUi`
 * option) → `QueryClientProvider` → `AuthProvider` → `AbilityProvider` → `MemoryRouter`, mirroring
 * App.tsx. The `session` option seeds the query cache AND stubs `fetch`
 * for `/auth/session` (composing with whatever the test already stubbed) so a test never builds
 * the auth stack by hand. Fixtures are post-parse shapes (real `Date`s), built by `makeSession`.
 */
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import { buildAbility, packRules } from '@rocketflare/kit-core/permissions/internal'
import { needTestKitUi, testAppKitUi } from '@rocketflare/kit-testkit/fixtures/test-app'
import {
  createTestQueryClient,
  type FetchLike,
  IDS,
  makeTenant,
  makeUser,
  notFoundResponse,
  type ProviderOptions,
  stubSessionFetch,
} from '@rocketflare/kit-testkit/fixtures/ui'
import { AbilityProvider } from '@rocketflare/kit-ui/components/permissions/AbilityContext'
import { AuthProvider } from '@rocketflare/kit-ui/hooks/useAuth'
import { KitUiProvider } from '@rocketflare/kit-ui/kit-ui'
import { NavigationBridge } from '@rocketflare/kit-ui/navigation/navigation'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import { kit } from '@/kit'
import { kitUi } from '@/ui/kit'

// The kit's query families as the app's UI assembly merges them: the app's view of the keys.
const { queryKeys } = kitUi

// The fixtures that need no app are the test kit's; this file re-exports them, so a test imports
// the whole harness from one place.
export * from '@rocketflare/kit-testkit/fixtures/ui'

// The app's UI assembly is what every render mounts: load it before the file's tests run.
needTestKitUi()

/** Every client a render used since the last `settleTestQueryClients()`. */
const liveClients = new Set<QueryClient>()

/**
 * Settle every client a test rendered with, while the file's environment still exists (the ui
 * setup's `afterEach` calls this). A stubbed `/auth/session` still answers asynchronously, and React
 * Query hands each cache change to react-dom on a `setTimeout`: a file whose last test ends right
 * after its render let that land after teardown ("window is not defined" from react-dom). Cancelling
 * makes the late answer a no-op, and one macrotask flushes the notifications already queued.
 */
export async function settleTestQueryClients() {
  const clients = [...liveClients]
  liveClients.clear()
  await Promise.all(clients.map(c => c.cancelQueries()))
  for (const c of clients) c.clear()
  await new Promise(resolve => setTimeout(resolve, 0))
}

export function renderWithProviders(
  ui: ReactElement,
  {
    route = '/',
    queryClient = createTestQueryClient(),
    session,
    kitUi = testAppKitUi(),
    ...options
  }: ProviderOptions = {}
) {
  liveClients.add(queryClient)
  if (session !== undefined) {
    stubSessionFetch(session)
    if (session) queryClient.setQueryData(queryKeys.auth.session, session)
  } else if (!vi.isMockFunction(globalThis.fetch)) {
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>(async () => notFoundResponse())
    )
    stubSessionFetch(null)
  }

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <KitUiProvider value={kitUi}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <AbilityProvider>
              <MemoryRouter initialEntries={[route]}>
                <NavigationBridge />
                {children}
              </MemoryRouter>
            </AbilityProvider>
          </AuthProvider>
        </QueryClientProvider>
      </KitUiProvider>
    )
  }
  return { queryClient, ...render(ui, { wrapper: Wrapper, ...options }) }
}

// --------------------------------------------------------------------- sessions

/**
 * Packed rules EXACTLY as the server emits them for this role — any role the app registers —
 * (the app's matrix, the same packer), for
 * `IDS.user` in `IDS.tenant`: a conditional rule ("their own documents") names that person.
 */
export function rulesFor(
  role: RegisteredRole | null,
  isGlobalAdmin = false,
  features: string[] = [],
  userId: string = IDS.user
) {
  return packRules(
    buildAbility(
      {
        role,
        isGlobalAdmin,
        features,
        actor: { kind: 'person', via: 'session', userId, tenantId: IDS.tenant, role, groupIds: [] },
      },
      kit.units
    )
  )
}

/**
 * A signed-in owner of Acme by default. Pass `tenant: null` for the "no active tenant" states;
 * `permissions` follows `tenant.role`/`user.isGlobalAdmin` unless given explicitly.
 */
export function makeSession(overrides: Partial<SessionResponse> = {}): SessionResponse {
  const user = overrides.user ?? makeUser()
  const tenant = overrides.tenant === undefined ? makeTenant() : overrides.tenant
  const tenants = overrides.tenants ?? (tenant ? [tenant] : [])
  return {
    user,
    tenant,
    tenants,
    permissions: rulesFor(tenant?.role ?? null, user.isGlobalAdmin),
    features: [],
    accessRequest: null,
    tenancyMode: 'multi',
    signupMode: 'invite_only',
    canCreateTenant: true,
    version: '1.2.3',
    ...overrides,
  }
}
