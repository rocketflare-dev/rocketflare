# UI (React SPA)

A map of `apps/web/src/ui/`. The conventions every UI edit follows (tokens, data layer, realtime,
streaming, guards, bundle rules, tests) are `.claude/rules/kit/ui.md`, loaded with this file. Build to
`dist/ui`, served by the `ASSETS` binding.

## Read before editing

- The kit's UI blocks this app's pages compose (the shell components, guards, hooks, the API and
  stream clients, navigation, display helpers, the stylesheet) are the kit package
  `@rocketflare/kit-ui`: `packages/kit-ui/README.md` says what each folder holds and where a new
  block goes. An app composes it, and edits it only when no seam fits (`docs/CONCEPTS.md` §13.3).
- The run page, timeline, action panel, agent forms/outputs, `useAgents` / `useRunStream` /
  `useNavBadges` → `pages/agents/CLAUDE.md`
- Knowledge list, document viewer, search, `Provenance` / `DocumentCard` / `DocumentLink`, `useDocuments` →
  `pages/documents/CLAUDE.md`
- The chat page or `useChat` / `useSendMessage` → `pages/chat/CLAUDE.md`
- A Settings tab (AI providers, agent models, groups, people) → `pages/settings/CLAUDE.md`
- Anything a plugin contributes (`UiPlugin`, `src/plugins/<id>/ui/`) →
  `apps/web/src/plugins/CLAUDE.md`

## Shell

- `kit.ts` — the app's UI assembly (`kitUi = createKitUi({ units, nav, quickLinks, settings,
  brand, contracts })`, plus `queryKeys` for the app's own query families beside the kit's), read through
  `useKitUi()`, its contracts through `useContracts()`; `kitUi.queryKeys` is every family merged, a root declared twice refused at start;
  `nav.ts` — the app's side nav, groups of `KIT_NAV` items by id. A copy edits its nav there,
  never in `SideNav` (`docs/CONCEPTS.md` §7).
- `brand/` — the app's brand: `index.ts` (`brand`: `apps/web/src/brand.ts`'s name, tagline and
  dev-account domain, the default `loginPanelArt`, `Mark`, `LoginArt`), `BrandMark.tsx` (the mark
  `LogoMark` draws when no `APP_LOGO_URL` is set) and `LoginArt.tsx` (the sign-in panel's drawing,
  coloured by the `.login-art` rules at the end of `index.css`). A rebrand edits these and
  `src/brand.ts`, never a kit component; the kit reads them only through `useBrand()`. A
  different frame for every page outside the shell is `AuthFrame` on `brand` (a component taking
  `AuthCardProps`; it may draw `KitAuthFrame` inside, or rebuild the header from the public
  `hooks/useAppInfo` and `components/shell/ThemeToggle`), never an edit to those nine pages;
  `authHeaderTagline: true` shows the tagline beside the name in the kit frame's header.
- `App.tsx` — providers `KitUiProvider` (with `dev={import.meta.env.DEV}`) → `ErrorBoundary` →
  `QueryClientProvider` → `AuthProvider` → `AbilityProvider` → `WebSocketProvider` →
  `BrowserRouter`; dev-only `ReactQueryDevtools` in a
  `Suspense`. Route table in three tiers: public (`/login`, `/magic-link/sent`,
  `/magic-link/confirm`, `/invite/:token`), signed-in (`/cli/confirm`), signed-in-without-tenant (`/consent` — an AI client's OAuth consent, `/select-tenant`, `/pending`,
  `/no-access` — `ProtectedRoute requireTenant={false}`), and the shell (`/*` — `ProtectedRoute`,
  `Layout` mounted ONCE, nested `<Routes>` beneath it; each `<main>` has its own `ErrorBoundary`
  reset on pathname). A kit page's `RequireGuard` is the const its `KIT_NAV` item carries
  (kit-ui's `navigation/kit-nav.ts`). The units' routes (`kitUi.units`) are mapped per tier inside the same `Suspense`; a `workspace`-tier route lives in the shell, and `Layout`'s `workspace` prop gives it the rail, no padding and the full height.
- The stylesheet: `index.css` is the app's entry (imports `@rocketflare/kit-ui/styles.css`, the
  `@source` globs for pages, plugins (scaffold and package UI) and domains, then the app's own rules); `theme.css` the
  semantic tokens per theme, whose header comment is the rebrand instructions. The kit's
  structure and primitives, the token fallbacks (`KIT_TOKENS`) and the safelist are kit-ui's
  `styles/`. A rebrand edits `theme.css` and `../shared/theme-tokens.css`, never the kit's
  stylesheet. The two theme names (`rocketflare-light`, `rocketflare-dark`) are fixed in every
  app: `THEMES` in kit-ui's `components/shell/ThemeToggle.tsx` is the list, and
  `tests/config/theme-names.test.ts` holds `index.html`, `public/assets/theme-init.js` and both
  stylesheets to it.
- What a page imports of the kit is the module a block or area offers (the
  `@rocketflare/kit-ui/components/shared` barrel, a hook, a component, a client), never a block's
  parts: each is one public subpath of `@rocketflare/kit-ui`, and a private part does not resolve.
- `main.tsx` is the entry. What it imports statically is the start-up set, which `vite.config.ts`
  groups into the entry, a `vendor` chunk and a `plugins` chunk (`.claude/rules/kit/ui.md`, chunk
  discipline);
  `packages/kit-tools/bin/check-ui-bundle.mjs` holds it to the ceilings in `vite.config.ts`.
- `pages/` — route components, lazy except Home/Login/NotFound: layout and choices (`.claude/rules/kit/ui.md`
  → Conventions), their logic in kit-ui's hooks and components. Home lays out
  `home-sections.ts` (each feature's area: `chat/HomeComposer`, `agents/HomeRuns`,
  `documents/HomeDocuments`; core Team, AI spend, Activity in `home/`) over one `useHome()` query
  (`GET /api/home/summary`). `knowledge/` is the entity page. `admin/` is nested routes under
  `AdminLayout` (the `globalAdmin` guard). `public/` — static assets copied as-is.

## Routes and guards

| Route | Guard | Notes |
|---|---|---|
| `/chat/:conversationId?` | `read Conversation` | lazy, carries the markdown chunk |
| `/agents`, `/agents/runs/:runId` | `read AgentRun` | `RunPage` is its own lazy chunk |
| `/documents`, `/documents/:id`, `/search` | `read Document` | the viewer has no nav entry; `/documents?view=review` is the knowledge-facts review list and `?view=facts` the Facts browse view, `/documents/:id?tab=facts` a document's facts (all behind `KNOWLEDGE_FACTS_GUARD`) |
| `/knowledge/entities/:type/:id` | `KNOWLEDGE_FACTS_GUARD` (`knowledge-facts` flag AND `read KnowledgeFact`) | the entity page (`pages/knowledge/EntityPage.tsx`, lazy, no nav entry) |
| `/settings?tab=…` | `guard="admin"` | tabs gate further — `pages/settings/CLAUDE.md` |
| `/admin/*` | `globalAdmin` | reachable with no tenant |

## Identity flow

- `useAuth` runs ONE query, `GET /auth/session`; a 401 resolves to `null` (logged out) so the query
  is never removed. Identity changes (`selectTenant`, invite accept, logout, global 401) go through
  `replaceSession()`: `setQueryData` on the session, then `resetQueries`/`removeQueries` on
  everything tenant-scoped. Never `queryClient.clear()` while observers are mounted.
- Global 401 (`notifyUnauthorized`): the handler acts only when a session WAS cached, drops it, and
  `navigateTo`s `/login?returnUrl=` unless already on a public path. OAuth, dev-login and
  logout are full-page (`hardNavigate`) so the cookie round-trips cleanly; logout follows a
  `200 { endSessionUrl }`, else lands on `/login?signedOut=1`.
- `Login.tsx` lays out what `GET /auth/methods` offers; its actions (dev login, `?as=`, OAuth,
  magic link) are `hooks/useSignIn.ts`. The consent page's request and decision are
  `hooks/useOAuthConsent.ts`, the CLI confirm's `hooks/useCliSignIn.ts` (its `loopbackPort` rule).
  `GET /auth/methods` drives the buttons; other methods are hidden, not disabled.
  `methods.oidcOnly` shows the one SSO button and never redirects to `/auth/oidc` on its own —
  signing in is always a click. `?as=<email>` (what `pnpm bootstrap` opens) calls
  `POST /auth/dev-login` once on mount, ONLY when `methods.devLogin` is true AND the email is in
  `useKitUi().devAccounts` (`devAccounts(brand.devAccountDomain)`, kit-ui's
  `components/identity/dev-accounts.ts` — the same
  call `apps/web/scripts/seed.ts` hands the seed, and what the quick-login buttons show); never widen the
  allow-list beyond the seeded accounts.
- Roles render through `useRoleLabel()` / `RoleBadge` (labels and tones from
  `useContracts().roles`, so an app's added role is labelled where it is declared), never the raw
  value with `capitalize`; pickers offer `useMemberAccess().offeredRoles` / `assignableRolesFor`.
- No active tenant → `noTenantRoute(session)`: access request → `/pending`; memberships →
  `/select-tenant`; `signupMode === 'approval'` → `/pending`; else `/no-access`. Exception: a
  global admin opens `/admin/*` with no membership (`isAdminPath`; the bootstrap admin must approve
  the first request), and `/pending` / `/no-access` show them an "Open the admin area" link. Then
  `useNavGuard` allows ONLY `'globalAdmin'` guards, `OrgSwitcher` reads "No organisation",
  `NotificationsBell` and the Profile / Notifications menu links render nothing, and
  `WebSocketProvider` never connects (it needs a tenant id).
- A session whose selected organisation is suspended arrives with `tenant: null` and
  `suspendedTenant` (`useAuth().suspendedTenant`), so it lands on `/select-tenant`, which says
  why, disables that row and offers the rest — in single mode too, where the page otherwise
  redirects home.
- "Create organisation" (`OrgSwitcher`, `/select-tenant`, its `?create=1` link) renders only when
  `canCreateTenant` (from the session — `tenantCreationRefusal` server-side) is true: never under
  IdP-managed tenancy or while an access request is pending or rejected.
- Single-tenant mode (`useTenancyMode()`) hides `OrgSwitcher`, `/select-tenant` (redirects
  home), org create/delete and the slug field, the `new_org` approve branch, and collapses
  `/admin/tenants` to the one detail.
- `useAppInfo` (`GET /api/health`) also carries the deployment's branding — name, sign-in tagline
  and panel art, logo and favicon URLs (`[vars]`, CONCEPTS §7) — each falling back to the app's
  brand (`useBrand()`, `brand/`); `LogoMark` and `AuthCard` read it (a configured logo is `<img data-brand-logo>`, the
  hook an app's rule in `shared/theme-tokens.css` styles it by — keep the attribute), and
  `BrandFavicon` (mounted once in `App.tsx`, inside `QueryClientProvider`) swaps the tab icon
  once the configured one has loaded. The tab title and meta description are not runtime: the
  Vite build writes them into `index.html` from `APP_NAME` / `APP_TAGLINE` in `wrangler.toml`.
- `EnvironmentBadge` + `useEnvironmentTitle` read `APP_ENV`/`RELEASE_VERSION` from the session;
  staging must look different from production.

## Feature flags admin

`/admin/feature-flags` (`pages/admin/FeatureFlags.tsx` + `FlagOverrides.tsx`, lazy) keeps the two
layers visually apart: `availableInEnvironment` is config a redeploy moves, everything else is a
click. Overrides offer three states — On / Off / Default (delete the row, follow the platform) —
and the section is absent in single mode, matching the routes. The demo `Example feature` nav item
and page are the `example-feature` PLUGIN, not shell files; its nav test lives in that plugin.
