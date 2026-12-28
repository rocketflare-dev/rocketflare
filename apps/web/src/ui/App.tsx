/**
 * Providers + route table.
 *
 * Provider order: KitUiProvider (the app's UI assembly, `./kit`) → RoutePreloadProvider (starts
 * the address's lazy page with the session request; it reads `APP_ROUTES` and `SHELL_ROUTES`,
 * the same elements the `<Routes>` render) → ErrorBoundary →
 * QueryClientProvider → AuthProvider → AbilityProvider → WebSocketProvider (connects once authenticated with a tenant, invalidates queries on events)
 * → BrowserRouter (NavigationBridge, ScrollToTop, routes, ToastContainer).
 *
 * Route tiers: public (`/login`, `/magic-link/sent`, `/magic-link/confirm`, `/invite/:token`);
 * signed-in-without-tenant (`/select-tenant`, `/pending`, `/no-access` — `ProtectedRoute
 * requireTenant={false}`); the shell (`/*` — `ProtectedRoute`, `Layout` mounted ONCE, nested
 * routes swap beneath it), which also renders a plugin's `workspace` routes: the same guards, but
 * `Layout` is told to give the page the whole space under the header.
 *
 * Every kit page is guarded with the const its nav item carries (`KIT_NAV`, `@/ui/lib/kit-nav`),
 * so a link never points at a page its reader cannot open. Unit routes and header items come
 * from the assembly's units, each already gated by its domain.
 */

import type { PluginRouteTier } from '@rocketflare/kit-sdk/plugin-types'
import { queryClient } from '@rocketflare/kit-ui/api/queryClient'
import { ProtectedRoute } from '@rocketflare/kit-ui/components/guards/ProtectedRoute'
import { RequireGuard } from '@rocketflare/kit-ui/components/guards/RequireGuard'
import { AbilityProvider } from '@rocketflare/kit-ui/components/permissions/AbilityContext'
import { RoleBadge } from '@rocketflare/kit-ui/components/permissions/RoleBadge'
import { PluginHeaderSlot } from '@rocketflare/kit-ui/components/plugins/PluginHeaderSlot'
import { SearchTrigger } from '@rocketflare/kit-ui/components/search/SearchTrigger'
import { ToastContainer } from '@rocketflare/kit-ui/components/shared'
import { BrandFavicon } from '@rocketflare/kit-ui/components/shell/BrandFavicon'
import { ConnectionBanner } from '@rocketflare/kit-ui/components/shell/ConnectionBanner'
import { ErrorBoundary } from '@rocketflare/kit-ui/components/shell/ErrorBoundary'
import Layout from '@rocketflare/kit-ui/components/shell/Layout'
import { LoadingIndicator } from '@rocketflare/kit-ui/components/shell/LoadingIndicator'
import { NotificationsBell } from '@rocketflare/kit-ui/components/shell/NotificationsBell'
import { OrgSwitcher } from '@rocketflare/kit-ui/components/shell/OrgSwitcher'
import { PendingInvitationsBanner } from '@rocketflare/kit-ui/components/shell/PendingInvitationsBanner'
import ScrollToTop from '@rocketflare/kit-ui/components/shell/ScrollToTop'
import { UserMenu } from '@rocketflare/kit-ui/components/shell/UserMenu'
import { WebSocketProvider } from '@rocketflare/kit-ui/components/shell/WebSocketProvider'
import { WebSocketStatus } from '@rocketflare/kit-ui/components/shell/WebSocketStatus'
import { AuthProvider, useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import { KitUiProvider } from '@rocketflare/kit-ui/kit-ui'
import { KNOWLEDGE_FACTS_GUARD } from '@rocketflare/kit-ui/navigation/feature-guards'
import {
  ACTIVITY_GUARD,
  ADMIN_GUARD,
  AGENTS_GUARD,
  CHAT_GUARD,
  KNOWLEDGE_GUARD,
  SETTINGS_GUARD,
} from '@rocketflare/kit-ui/navigation/kit-nav'
import { NavigationBridge } from '@rocketflare/kit-ui/navigation/navigation'
import {
  lazyPage,
  RoutePreloadProvider,
  routePageOf,
} from '@rocketflare/kit-ui/navigation/route-preload'
import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import {
  BrowserRouter,
  matchRoutes,
  Navigate,
  Route,
  Routes,
  useLocation,
  useParams,
} from 'react-router'
import { kitUi } from '@/ui/kit'
import Home from '@/ui/pages/Home'
import {
  ADMIN_INTEGRATIONS_GUARD,
  integrationTabId,
  MY_CONNECTIONS_GUARD,
} from '@/ui/pages/integrations-guards'
import Login from '@/ui/pages/Login'
import NotFound from '@/ui/pages/NotFound'

// Every lazy page is a `lazyPage`, which keeps its loader: `RoutePreloadProvider` finds it in its route.
// Public / no-tenant pages
const MagicLinkSent = lazyPage(() => import('@/ui/pages/MagicLinkSent'))
const MagicLinkConfirm = lazyPage(() => import('@/ui/pages/MagicLinkConfirm'))
const CliConfirm = lazyPage(() => import('@/ui/pages/CliConfirm'))
const OAuthConsent = lazyPage(() => import('@/ui/pages/OAuthConsent'))
const NativeConfirm = lazyPage(() => import('@/ui/pages/NativeConfirm'))
const InviteAccept = lazyPage(() => import('@/ui/pages/InviteAccept'))
const SelectTenant = lazyPage(() => import('@/ui/pages/SelectTenant'))
const Pending = lazyPage(() => import('@/ui/pages/Pending'))
const NoAccess = lazyPage(() => import('@/ui/pages/NoAccess'))
// Shell pages
const Profile = lazyPage(() => import('@/ui/pages/Profile'))
const Notifications = lazyPage(() => import('@/ui/pages/Notifications'))
const Activity = lazyPage(() => import('@/ui/pages/Activity'))
const IntegrationsLanding = lazyPage(() => import('@/ui/pages/settings/IntegrationsLanding'))
const SettingsLayout = lazyPage(() => import('@/ui/pages/settings/SettingsLayout'))
const SettingsFrame = lazyPage(() => import('@/ui/pages/settings/SettingsFrame'))
// Its own chunk — the markdown renderer must not ride in the main bundle.
const ChatPage = lazyPage(() => import('@/ui/pages/chat/ChatPage'))
// Also carries the markdown renderer (run transcripts) — lazy for the same reason.
const AgentsPage = lazyPage(() => import('@/ui/pages/agents/AgentsPage'))
const RunPage = lazyPage(() => import('@/ui/pages/agents/RunPage'))
const AgentPage = lazyPage(() => import('@/ui/pages/agents/AgentPage'))
const AllRunsPage = lazyPage(() => import('@/ui/pages/agents/AllRunsPage'))
// The knowledge base — ingest/upload + list on /documents.
const DocumentsPage = lazyPage(() => import('@/ui/pages/documents/DocumentsPage'))
// The detail page — no SideNav entry; it is reached from the list, from Search and from a citation.
const DocumentViewPage = lazyPage(() => import('@/ui/pages/documents/DocumentViewPage'))
// Everything a reader may open, by name and by meaning; the box in the top bar leads here.
const SearchPage = lazyPage(() => import('@/ui/pages/SearchPage'))
// Knowledge facts (D43): one entity and its facts, behind the flag.
const EntityPage = lazyPage(() => import('@/ui/pages/knowledge/EntityPage'))
const AdminLayout = lazyPage(() => import('@/ui/pages/admin/AdminLayout'))
const AccessRequests = lazyPage(() => import('@/ui/pages/admin/AccessRequests'))
const TenantList = lazyPage(() => import('@/ui/pages/admin/TenantList'))
const TenantDetail = lazyPage(() => import('@/ui/pages/admin/TenantDetail'))
const UserList = lazyPage(() => import('@/ui/pages/admin/UserList'))
const UserDetail = lazyPage(() => import('@/ui/pages/admin/UserDetail'))
const FeatureFlags = lazyPage(() => import('@/ui/pages/admin/FeatureFlags'))
const AdminIntegrations = lazyPage(() => import('@/ui/pages/admin/Integrations'))
const MyConnections = lazyPage(() => import('@/ui/pages/MyConnections'))

// Dev-only TanStack Query devtools, off unless asked for: set `VITE_QUERY_DEVTOOLS=on` in
// `apps/web/.env.local` (the toggle sits over the bottom of the page, where drawers, modals and
// toasts put their content). `import.meta.env.DEV` is replaced at build time, so the dynamic
// import (and its chunk) is dropped from production bundles.
const ReactQueryDevtools =
  import.meta.env.DEV && import.meta.env.VITE_QUERY_DEVTOOLS === 'on'
    ? lazy(() =>
        import('@tanstack/react-query-devtools').then(m => ({ default: m.ReactQueryDevtools }))
      )
    : null

/**
 * Routes contributed by the units (installed plugins and the app's domains), for one tier. Rendered from the SAME `RequireGuard`
 * the nav item uses, so a plugin link can no more point at a page its reader cannot open than a
 * core one can. A route's code is `load: () => import(...)` or a `lazy()` wrapper — checked in the
 * source by `packages/kit-testkit/checks/config/plugins.test.ts` — so a plugin's pages never reach
 * the main bundle.
 */
function pluginRoutes(tier: PluginRouteTier) {
  return kitUi.units
    .flatMap(p => p.routes)
    .filter(r => (r.tier ?? 'shell') === tier)
    .map(r => {
      // A `load` route preloads (a `lazyPage`); a `Component` one loads when it renders.
      const Page = routePageOf(r)
      const page = <Page />
      const guarded = r.guard ? <RequireGuard guard={r.guard}>{page}</RequireGuard> : page
      return (
        <Route
          key={`${tier}:${r.path}`}
          path={r.path}
          element={
            tier === 'noTenant' ? (
              <NoTenantRoute>{guarded}</NoTenantRoute>
            ) : tier === 'workspace' ? (
              <WorkspaceRoute>{guarded}</WorkspaceRoute>
            ) : tier === 'public' ? (
              <Suspense fallback={<LoadingIndicator size="lg" centered />}>{guarded}</Suspense>
            ) : (
              guarded
            )
          }
        />
      )
    })
}

/**
 * Whether a path inside the shell is a plugin `workspace` route. Matched against the plugin routes
 * `Layout` renders (`shell` and `workspace`) with the router's own ranking, so a shell route that
 * out-ranks a dynamic workspace path stays a shell route.
 */
const SHELL_PLUGIN_ROUTES = kitUi.units
  .flatMap(p => p.routes)
  .filter(r => r.tier === undefined || r.tier === 'shell' || r.tier === 'workspace')
  .map(r => ({ path: r.path, tier: r.tier ?? 'shell' }))

function isWorkspacePath(pathname: string): boolean {
  return matchRoutes(SHELL_PLUGIN_ROUTES, pathname)?.at(-1)?.route.tier === 'workspace'
}

/** Sidebar footer: which org (and as what) the reader is acting in. */
function TenantFooter() {
  const { tenant } = useAuth()
  if (!tenant) return null
  return (
    <div className="flex items-center justify-between gap-2 px-1 py-1 text-xs">
      <span className="truncate rail-muted" title={tenant.name}>
        {tenant.name}
      </span>
      <RoleBadge role={tenant.role} />
    </div>
  )
}

/**
 * Everything that renders inside the app chrome. `Layout` is mounted ONCE for `/*` and these
 * nested routes swap beneath it, so the sidebar and header widgets never remount on navigation.
 */
function ShellRoutes() {
  const workspace = isWorkspacePath(useLocation().pathname)
  return (
    <Layout
      workspace={workspace}
      headerStart={<OrgSwitcher />}
      headerCenter={
        <>
          <SearchTrigger />
          <PluginHeaderSlot plugins={kitUi.units} placement="center" />
        </>
      }
      headerEnd={
        <>
          <PluginHeaderSlot plugins={kitUi.units} placement="end" />
          <WebSocketStatus />
          <NotificationsBell />
          <UserMenu />
        </>
      }
      sidebarFooter={<TenantFooter />}
    >
      <ConnectionBanner className={workspace ? 'rounded-none' : 'mb-4'} />
      <PendingInvitationsBanner className={workspace ? 'rounded-none' : 'mb-6'} />
      <Suspense fallback={<LoadingIndicator fullPage />}>
        <Routes>{SHELL_ROUTES}</Routes>
      </Suspense>
    </Layout>
  )
}

/**
 * `/settings/integrations/:id` is one integration's page, `/settings?tab=integration-<id>`, keeping
 * what the sign-in redirect carried (`?connected=`, `?integration_error=`).
 */
function IntegrationPageLanding() {
  const { id = '' } = useParams()
  const { search } = useLocation()
  const params = new URLSearchParams(search)
  params.set('tab', integrationTabId(id))
  return <Navigate to={`/settings?${params.toString()}`} replace />
}

/** `/auth/native?…`, reached without a page load (the sign-in page, already signed in). */
function NativeSignInLanding() {
  return <Navigate to={`/native/confirm${useLocation().search}`} replace />
}

/** Signed in, tenant optional — the holding pages. */
function NoTenantRoute({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute requireTenant={false}>
      <Suspense fallback={<LoadingIndicator size="lg" centered />}>{children}</Suspense>
    </ProtectedRoute>
  )
}

/**
 * A plugin `workspace` page: the flex child of `Layout`'s `<main>` that the page sizes itself
 * against. Its own `Suspense`, so the spinner sits in the space the page will fill.
 */
function WorkspaceRoute({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1">
      <Suspense fallback={<LoadingIndicator fullPage />}>{children}</Suspense>
    </div>
  )
}

/**
 * The shell's routes, rendered by `ShellRoutes` beneath `Layout`. A value, not a component's
 * render, so `RoutePreloadProvider` reads the same elements: the route table is written once.
 */
const SHELL_ROUTES = (
  <>
    <Route path="/" element={<Home />} />
    <Route path="/profile" element={<Profile />} />
    <Route path="/notifications" element={<Notifications />} />
    <Route
      path="/chat/:conversationId?"
      element={
        <RequireGuard guard={CHAT_GUARD}>
          <ChatPage />
        </RequireGuard>
      }
    />
    {/* The list and the run are two pages. A run is something a person is
        asked to ACT on, arrives at from a notification and comes back to — so it has its own
        route and its own lazy chunk, not a modal over the list. */}
    {/* Agents is a section of Settings that keeps its own addresses. */}
    <Route element={<SettingsFrame />}>
      <Route
        path="/agents"
        element={
          <RequireGuard guard={AGENTS_GUARD}>
            <AgentsPage />
          </RequireGuard>
        }
      />
      {/* `runs` is a static segment, so it outranks `:agentKey` — no agent may be keyed `runs`. */}
      <Route
        path="/agents/runs"
        element={
          <RequireGuard guard={AGENTS_GUARD}>
            <AllRunsPage />
          </RequireGuard>
        }
      />
      <Route
        path="/agents/:agentKey"
        element={
          <RequireGuard guard={AGENTS_GUARD}>
            <AgentPage />
          </RequireGuard>
        }
      />
      <Route
        path="/agents/runs/:runId"
        element={
          <RequireGuard guard={AGENTS_GUARD}>
            <RunPage />
          </RequireGuard>
        }
      />
    </Route>
    <Route
      path="/documents"
      element={
        <RequireGuard guard={KNOWLEDGE_GUARD}>
          <DocumentsPage />
        </RequireGuard>
      }
    />
    {/*
      React Router ranks a static segment above a dynamic sibling, so `/documents` wins over
      `/documents/:documentId` whatever the order here.
    */}
    <Route
      path="/documents/:documentId"
      element={
        <RequireGuard guard={KNOWLEDGE_GUARD}>
          <DocumentViewPage />
        </RequireGuard>
      }
    />
    <Route
      path="/knowledge/entities/:type/:id"
      element={
        <RequireGuard guard={KNOWLEDGE_FACTS_GUARD}>
          <EntityPage />
        </RequireGuard>
      }
    />
    {/* No guard: every member has something to find, and each kind of result is guarded inside. */}
    <Route path="/search" element={<SearchPage />} />
    <Route
      path="/activity"
      element={
        <RequireGuard guard={ACTIVITY_GUARD}>
          <Activity />
        </RequireGuard>
      }
    />
    <Route
      path="/settings/integrations"
      element={
        <RequireGuard guard={SETTINGS_GUARD}>
          <IntegrationsLanding />
        </RequireGuard>
      }
    />
    <Route path="/settings/integrations/:id" element={<IntegrationPageLanding />} />
    <Route
      path="/settings"
      element={
        <RequireGuard guard={SETTINGS_GUARD}>
          <SettingsLayout />
        </RequireGuard>
      }
    />
    <Route
      path="/my-connections"
      element={
        <RequireGuard guard={MY_CONNECTIONS_GUARD}>
          <MyConnections />
        </RequireGuard>
      }
    />
    <Route
      path="/admin"
      element={
        <RequireGuard guard={ADMIN_GUARD}>
          <AdminLayout />
        </RequireGuard>
      }
    >
      <Route index element={<Navigate to="/admin/access-requests" replace />} />
      <Route path="access-requests" element={<AccessRequests />} />
      <Route path="tenants" element={<TenantList />} />
      <Route path="tenants/:id" element={<TenantDetail />} />
      <Route path="users" element={<UserList />} />
      <Route path="users/:id" element={<UserDetail />} />
      <Route path="feature-flags" element={<FeatureFlags />} />
      <Route
        path="integrations"
        element={
          <RequireGuard guard={ADMIN_INTEGRATIONS_GUARD}>
            <AdminIntegrations />
          </RequireGuard>
        }
      />
    </Route>
    {pluginRoutes('shell')}
    {pluginRoutes('workspace')}
    <Route path="*" element={<NotFound />} />
  </>
)

/**
 * The top-level routes: the public and no-tenant pages, the units' routes of those tiers, and the
 * shell (`/*`, whose own routes are `SHELL_ROUTES`). Read by `<Routes>` and by
 * `RoutePreloadProvider` alike.
 */
const APP_ROUTES = (
  <>
    <Route path="/login" element={<Login />} />
    <Route
      path="/magic-link/sent"
      element={
        <Suspense fallback={<LoadingIndicator size="lg" centered />}>
          <MagicLinkSent />
        </Suspense>
      }
    />
    <Route
      path="/magic-link/confirm"
      element={
        <Suspense fallback={<LoadingIndicator size="lg" centered />}>
          <MagicLinkConfirm />
        </Suspense>
      }
    />
    <Route
      path="/invite/:token"
      element={
        <Suspense fallback={<LoadingIndicator size="lg" centered />}>
          <InviteAccept />
        </Suspense>
      }
    />
    <Route
      path="/cli/confirm"
      element={
        <ProtectedRoute>
          <Suspense fallback={<LoadingIndicator size="lg" centered />}>
            <CliConfirm />
          </Suspense>
        </ProtectedRoute>
      }
    />
    {/* The server answers this path; a return to it from inside the app lands on its page. */}
    <Route path="/auth/native" element={<NativeSignInLanding />} />
    <Route
      path="/native/confirm"
      element={
        <ProtectedRoute>
          <Suspense fallback={<LoadingIndicator size="lg" centered />}>
            <NativeConfirm />
          </Suspense>
        </ProtectedRoute>
      }
    />
    <Route
      path="/consent"
      element={
        <NoTenantRoute>
          <OAuthConsent />
        </NoTenantRoute>
      }
    />
    <Route
      path="/select-tenant"
      element={
        <NoTenantRoute>
          <SelectTenant />
        </NoTenantRoute>
      }
    />
    <Route
      path="/pending"
      element={
        <NoTenantRoute>
          <Pending />
        </NoTenantRoute>
      }
    />
    <Route
      path="/no-access"
      element={
        <NoTenantRoute>
          <NoAccess />
        </NoTenantRoute>
      }
    />
    {pluginRoutes('public')}
    {pluginRoutes('noTenant')}
    <Route
      path="/*"
      element={
        <ProtectedRoute>
          <ShellRoutes />
        </ProtectedRoute>
      }
    />
  </>
)

export default function App() {
  return (
    // The kit's UI reads no build variable: this file tells it whether this is a dev build.
    <KitUiProvider value={kitUi} dev={import.meta.env.DEV}>
      {/* Above AuthProvider: the address's page starts loading with the session request. */}
      <RoutePreloadProvider
        routes={
          <>
            {APP_ROUTES}
            {SHELL_ROUTES}
          </>
        }
      >
        <ErrorBoundary fullPage>
          <QueryClientProvider client={queryClient}>
            <BrandFavicon />
            <AuthProvider>
              <AbilityProvider>
                <WebSocketProvider>
                  <BrowserRouter>
                    <NavigationBridge />
                    <ScrollToTop />
                    <Routes>{APP_ROUTES}</Routes>
                    <ToastContainer />
                  </BrowserRouter>
                </WebSocketProvider>
              </AbilityProvider>
            </AuthProvider>
            {ReactQueryDevtools && (
              <Suspense fallback={null}>
                <ReactQueryDevtools
                  initialIsOpen={false}
                  buttonPosition="bottom-right"
                  position="right"
                />
              </Suspense>
            )}
          </QueryClientProvider>
        </ErrorBoundary>
      </RoutePreloadProvider>
    </KitUiProvider>
  )
}
