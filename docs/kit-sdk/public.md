# `@rocketflare/kit-sdk/public`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/public.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`PublicCtx` — what a plugin's PUBLIC route handler is handed.

**Functions:** [`memberCan`](#membercan) · [`publicCtx`](#publicctx) · [`publicSiteHosts`](#publicsitehosts) · [`resolvePublicSiteTenant`](#resolvepublicsitetenant)

**Constants:** [`PUBLIC_MOUNT_ROOT`](#public_mount_root) · [`PUBLIC_SITE_BY_VISITOR_HEADER`](#public_site_by_visitor_header) · [`PUBLIC_SITE_PAGE_CSP_HEADER`](#public_site_page_csp_header)

**Interfaces:** [`PublicCtx`](#publicctx-1) · [`PublicSiteBinding`](#publicsitebinding) · [`PublicSiteHostProblem`](#publicsitehostproblem) · [`PublicSiteVisitor`](#publicsitevisitor)

**Types:** [`PublicSiteHostsResult`](#publicsitehostsresult) · [`PublicSiteTenant`](#publicsitetenant)

## memberCan

function.

Does this person hold this grant in this tenant RIGHT NOW? For a public callback completing something a signed state started — an OAuth connection, a consent — where the state only proves who minted it, and when.

```ts
async function memberCan( ctx: PluginContext, who: { tenantId: string; userId: string }, action: Actions, subject: Subjects ): Promise<boolean>
```

## PUBLIC_MOUNT_ROOT

const.

The prefix every public mount lives under; the plugin's id is the next segment.

```ts
const PUBLIC_MOUNT_ROOT = '/api/hooks'
```

## PUBLIC_SITE_BY_VISITOR_HEADER

const. Declared in `packages/kit-core/src/http/middleware/public-sites.ts`.

Set by a router (to `1`) on an answer that would differ for a signed-in visitor.

```ts
const PUBLIC_SITE_BY_VISITOR_HEADER = 'x-public-site-by-visitor'
```

## PUBLIC_SITE_PAGE_CSP_HEADER

const. Declared in `packages/kit-core/src/http/middleware/public-sites.ts`.

A router's per-page additions to the public CSP (JSON, `PublicSiteCsp` shape).

```ts
const PUBLIC_SITE_PAGE_CSP_HEADER = 'x-public-site-page-csp'
```

## publicCtx

function.

Build a public handler's context.

```ts
function publicCtx(c: AppContext): PublicCtx
```

## PublicCtx

interface.

```ts
interface PublicCtx extends PluginContext, BackgroundMethods
```

- `readonly appUrl: string` — `APP_URL` — the origin a third party is told to call back, and to redirect a browser to.
- `readonly unitId: string | undefined` — The unit whose public mount or public site is answering (from `/api/hooks/<id>`).
- `readonly site?: PublicSiteBinding` — On a public site host, the host's binding as the deployment's config gives it; absent on a public mount.
- `readonly visitor?: PublicSiteVisitor` — On a public site with `publicSites.visitors`, the external person who is signed in on this host.
- `requireOn(tenantId: string): Promise<void>` — Call once the handler has proved which organisation the request is about.
- `defer(fn: () => Promise<unknown>): void` — As on `RequestCtx`.
- `notFound(message?: string, code?: string): never`
- `badRequest(message?: string, code?: string, details?: unknown): never`
- `forbidden(message?: string, code?: string): never`
- `unauthorized(message?: string): never`

Inherited from [`PluginContext`](types.md#plugincontext).

Inherited from [`BackgroundMethods`](jobs.md#backgroundmethods-1).

## PublicSiteBinding

interface. Declared in `packages/kit-core/src/http/internal/public-site-hosts.ts`.

One public host and what the deployment's config says about it.

```ts
interface PublicSiteBinding
```

- `readonly host: string` — Lowercase, no port.
- `readonly tenant: PublicSiteTenant`
- `readonly siteKey?: string` — The unit's own name for the site the host shows, when the entry gives one.

## PublicSiteHostProblem

interface. Declared in `packages/kit-core/src/http/internal/public-site-hosts.ts`.

```ts
interface PublicSiteHostProblem
```

- `readonly code: 'malformed_entry' | 'duplicate_host' | 'app_host' | 'tenant_not_allowed'`
- `readonly message: string`

## publicSiteHosts

function. Declared in `packages/kit-core/src/http/internal/public-site-hosts.ts`.

What the deployment's `hostsVar` says.

```ts
function publicSiteHosts( config: PublicSiteHostsConfig, hostsVar: string ): PublicSiteHostsResult
```

## PublicSiteHostsResult

type. Declared in `packages/kit-core/src/http/internal/public-site-hosts.ts`.

Every host the var binds, or everything wrong with it.

```ts
type PublicSiteHostsResult = | { readonly ok: true; readonly bindings: ReadonlyMap<string, PublicSiteBinding> } | { readonly ok: false; readonly problems: readonly PublicSiteHostProblem[] }
```

## PublicSiteTenant

type. Declared in `packages/kit-core/src/http/internal/public-site-hosts.ts`.

Whose organisation a host is.

```ts
type PublicSiteTenant = | { readonly by: 'single' } | { readonly by: 'id'; readonly tenantId: string } | { readonly by: 'unit' }
```

## PublicSiteVisitor

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-site-visitor.ts`.

```ts
interface PublicSiteVisitor
```

- `readonly userId: string`
- `readonly tenantId: string` — The organisation the host is bound to.
- `readonly email: string`
- `readonly name: string`
- `readonly role: string` — An external role, as the app registered it.
- `readonly attrs: Readonly<Record<string, unknown>>` — What the plugin that offers the role answered for them (`ServerPlugin.personAttributes`).

## resolvePublicSiteTenant

function. Declared in `packages/kit-core/src/org/internal/public-site-tenant.ts`.

The tenant `binding` names, or null when it is deleted or not `active`.

```ts
async function resolvePublicSiteTenant( db: KitDatabase, config: Pick<CoreConfig, 'TENANCY_MODE'>, binding: PublicSiteBinding ): Promise<Tenant | null>
```
