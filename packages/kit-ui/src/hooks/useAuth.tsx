/**
 * Session state for the whole UI. ONE query — `GET /auth/session`, zod-parsed with
 * the same `sessionResponseSchema` the server validates with — and everything the shell needs
 * derived from it: who, which org, which modes the server runs. A 401 resolves the query to `null`
 * ("logged out") rather than erroring, so the session query is never removed from the cache and
 * every observer sees identity changes synchronously via `setQueryData`.
 *
 * `AuthProvider` also owns the global 401 handler: a stale session drops the cache and sends
 * the reader to `/login?returnUrl=`. Provider order: QueryClientProvider → AuthProvider →
 * AbilityProvider → BrowserRouter, so this file never calls `useNavigate`; it goes through
 * `navigation/navigation.ts`.
 */
import type {
  LogoutResponse,
  SessionResponse,
  SignupMode,
  TenancyMode,
  TenantSummary,
  User,
} from '@rocketflare/kit-contracts/identity/auth'
import {
  getSessionRoute,
  logoutEverywhereRoute,
  logoutRoute,
  selectTenantRoute,
} from '@rocketflare/kit-contracts/routes/session'
import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react'
import { ApiError, setUnauthorizedHandler } from '../api/api-client'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import {
  currentPath,
  currentPathname,
  hardNavigate,
  loginUrl,
  navigateTo,
} from '../navigation/navigation'

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated'

export interface AuthContextValue {
  status: AuthStatus
  /** The parsed session, or null while loading / when logged out */
  session: SessionResponse | null
  user: User | null
  /** The active tenant — null when the user belongs to none (see `noTenantRoute`) */
  tenant: TenantSummary | null
  tenants: TenantSummary[]
  /** The selected organisation when it is suspended (`tenant` is then null) — `/select-tenant` says so */
  suspendedTenant: TenantSummary | null
  isGlobalAdmin: boolean
  /**
   * The server's mode, once the session has answered. Before that (`status` not
   * `'authenticated'`) it reads `'multi'` as a placeholder: render nothing that depends on it.
   */
  tenancyMode: TenancyMode
  signupMode: SignupMode
  /** The server's `canCreateTenant`: whether to offer "Create organisation" at all */
  canCreateTenant: boolean
  /** A non-401 failure of the session request (network, 5xx) — `ProtectedRoute` offers a retry */
  error: Error | null
  /** `POST /auth/select-tenant`; the returned session replaces the cache */
  selectTenant: (tenantId: string) => Promise<SessionResponse>
  /** `POST /auth/logout`; drops the cache and lands on /login (optionally with a returnUrl) */
  logout: (returnUrl?: string) => Promise<void>
  /**
   * `POST /auth/logout/everywhere`: ends every session of theirs, then leaves as `logout` does.
   * Rejects, still signed in, when the server did not do it: a lost phone may still be signed in.
   */
  logoutEverywhere: () => Promise<void>
  /**
   * The login page for a guarded page nobody is signed in to: it comes back to `path`, unless that is
   * the page they have just signed out from, which goes where `logout` was already going.
   */
  loginFor: (path: string) => string
  /** Refetch the session (after accepting an invite, changing profile…) */
  refresh: () => Promise<void>
  /** Replace the cached session with one a mutation returned (invite accept, select-tenant) */
  applySession: (session: SessionResponse) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * `/login?…&signedOut=1`: an OIDC-only login page must not bounce a user who just signed out
 * straight back through the issuer (whose own session may still be live). Harmless otherwise.
 */
function signedOutUrl(login: string): string {
  return `${login}${login.includes('?') ? '&' : '?'}signedOut=1`
}

const RETURN_AFTER_ISSUER = 'kit:return-after-sign-out'

/**
 * The issuer returns a signed-out browser to the one address registered with it, `/login`, so the
 * page to come back to waits in this tab. Storage may be refused; the person then lands on `/login`.
 */
function keepReturn(returnUrl: string | undefined): void {
  try {
    if (returnUrl) sessionStorage.setItem(RETURN_AFTER_ISSUER, returnUrl)
    else sessionStorage.removeItem(RETURN_AFTER_ISSUER)
  } catch {}
}

function takeReturn(): string | null {
  try {
    const kept = sessionStorage.getItem(RETURN_AFTER_ISSUER)
    sessionStorage.removeItem(RETURN_AFTER_ISSUER)
    return kept
  } catch {
    return null
  }
}

/**
 * Where a signed-in user with NO active tenant belongs. A pending/rejected access request
 * always wins; otherwise pick an org, or wait for approval, or learn that invites are required.
 */
export function noTenantRoute(
  session: Pick<SessionResponse, 'accessRequest' | 'tenants' | 'signupMode'>
) {
  if (session.accessRequest) return '/pending'
  if (session.tenants.length > 0) return '/select-tenant'
  return session.signupMode === 'approval' ? '/pending' : '/no-access'
}

/** Routes a logged-out reader may sit on — the 401 handler never redirects from these. */
const PUBLIC_PATHS = ['/login', '/magic-link', '/invite']
function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(p => pathname === p || pathname.startsWith(`${p}/`))
}

/** 5 minutes: seeded sessions (tests, select-tenant) must not refetch on mount. */
const SESSION_STALE_TIME = 5 * 60 * 1000

/** `null` = not signed in. Any other failure propagates (network, 5xx) for the retry panel. */
async function fetchSession(): Promise<SessionResponse | null> {
  try {
    return await callRoute(getSessionRoute, {})
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export function sessionQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.auth.session,
    queryFn: fetchSession,
    staleTime: SESSION_STALE_TIME,
    retry: false,
  })
}

/** How often the session is asked again while an access request waits for an administrator. */
const APPROVAL_POLL_MS = 30_000

/** Signed in, in no organisation, their request undecided: an approval arrives by asking. */
const awaitsApproval = (session: SessionResponse | null | undefined) =>
  !session?.tenant && session?.accessRequest?.status === 'pending'

/** Everything except the session itself and the immutable app info. */
const isTenantScoped = (key: readonly unknown[]) => key[0] !== 'auth' && key[0] !== 'app-info'

/**
 * Identity changed: write the new session (or `null`) into the existing query so observers update
 * synchronously, then drop every tenant-scoped query. Mounted ones refetch against the new cookie.
 */
function replaceSession(queryClient: QueryClient, session: SessionResponse | null) {
  queryClient.setQueryData(queryKeys.auth.session, session)
  if (session) {
    void queryClient.resetQueries({ predicate: q => isTenantScoped(q.queryKey) })
  } else {
    queryClient.removeQueries({ predicate: q => isTenantScoped(q.queryKey) })
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  // Nobody with no organisation has a socket, so an approval cannot be nudged. The interval pauses
  // while the tab is hidden, and coming back to it asks at once.
  const sessionQuery = useQuery({
    ...sessionQueryOptions(),
    refetchInterval: query => (awaitsApproval(query.state.data) ? APPROVAL_POLL_MS : false),
    refetchOnWindowFocus: query => (awaitsApproval(query.state.data) ? 'always' : false),
  })

  // The guard under the page sees the session go before the login page has loaded, and redirects too.
  const left = useRef<{ from: string; to: string } | null>(null)
  const loginFor = useCallback(
    (path: string) => (left.current?.from === path ? left.current.to : loginUrl(path)),
    []
  )

  const applySession = useCallback(
    (session: SessionResponse) => {
      left.current = null
      replaceSession(queryClient, session)
    },
    [queryClient]
  )

  // Global 401. Only acts when we BELIEVED we were signed in — a 401 while logged out is the
  // normal state of the login page and must not clear-and-redirect (that would loop).
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!queryClient.getQueryData(queryKeys.auth.session)) return
      const target = loginUrl(currentPath())
      replaceSession(queryClient, null)
      if (!isPublicPath(currentPathname())) navigateTo(target, { replace: true })
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient])

  // Back from the issuer's sign-out: `/login`, without the page `logout` was asked to return to.
  useEffect(() => {
    if (currentPath() !== signedOutUrl('/login')) return
    const kept = takeReturn()
    if (kept) navigateTo(signedOutUrl(loginUrl(kept)), { replace: true })
  }, [])

  const selectTenant = useCallback(
    async (tenantId: string) => {
      const session = await callRoute(selectTenantRoute, { body: { tenantId } })
      applySession(session)
      return session
    },
    [applySession]
  )

  /** Signed out: forget everything, then the login page, by way of the issuer when it has one. */
  const leave = useCallback(
    (endSessionUrl: string | null, returnUrl?: string) => {
      const to = signedOutUrl(returnUrl ? loginUrl(returnUrl) : '/login')
      left.current = { from: currentPath(), to }
      replaceSession(queryClient, null)
      if (endSessionUrl) {
        keepReturn(returnUrl)
        hardNavigate(endSessionUrl)
      } else navigateTo(to, { replace: true })
    },
    [queryClient]
  )

  const logout = useCallback(
    async (returnUrl?: string) => {
      let endSessionUrl: string | null = null
      try {
        // 204 → undefined; 200 → the OIDC issuer's end-session URL (RP-initiated logout).
        const res = await callRoute<typeof logoutRoute, LogoutResponse | undefined>(
          logoutRoute,
          {},
          { showErrorToast: false }
        )
        endSessionUrl = res?.endSessionUrl ?? null
      } finally {
        leave(endSessionUrl, returnUrl)
      }
    },
    [leave]
  )

  const logoutEverywhere = useCallback(async () => {
    const res = await callRoute<typeof logoutEverywhereRoute, LogoutResponse | undefined>(
      logoutEverywhereRoute,
      {}
    )
    leave(res?.endSessionUrl ?? null)
  }, [leave])

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.auth.session })
  }, [queryClient])

  const { data, error: queryError, isPending } = sessionQuery
  const value = useMemo<AuthContextValue>(() => {
    const session = data ?? null
    return {
      status: isPending ? 'loading' : session ? 'authenticated' : 'unauthenticated',
      session,
      user: session?.user ?? null,
      tenant: session?.tenant ?? null,
      tenants: session?.tenants ?? [],
      suspendedTenant: session?.suspendedTenant ?? null,
      isGlobalAdmin: session?.user.isGlobalAdmin ?? false,
      tenancyMode: session?.tenancyMode ?? 'multi',
      signupMode: session?.signupMode ?? 'invite_only',
      canCreateTenant: session?.canCreateTenant ?? false,
      error: queryError ?? null,
      selectTenant,
      logout,
      logoutEverywhere,
      loginFor,
      refresh,
      applySession,
    }
  }, [
    data,
    queryError,
    isPending,
    selectTenant,
    logout,
    logoutEverywhere,
    loginFor,
    refresh,
    applySession,
  ])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}

/** `'single'` hides OrgSwitcher, /select-tenant and org create/delete. */
export function useTenancyMode(): TenancyMode {
  return useAuth().tenancyMode
}
