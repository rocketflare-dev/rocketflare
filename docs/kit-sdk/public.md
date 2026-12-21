# `@rocketflare/kit-sdk/public`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/public.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`PublicCtx` — what a plugin's PUBLIC route handler is handed.

**Functions:** [`memberCan`](#membercan) · [`publicCtx`](#publicctx)

**Constants:** [`PUBLIC_MOUNT_ROOT`](#public_mount_root) · [`PUBLIC_SITE_PAGE_CSP_HEADER`](#public_site_page_csp_header)

**Interfaces:** [`PublicCtx`](#publicctx-1)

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
- `requireOn(tenantId: string): Promise<void>` — Call once the handler has proved which organisation the request is about.
- `defer(fn: () => Promise<unknown>): void` — As on `RequestCtx`.
- `notFound(message?: string, code?: string): never`
- `badRequest(message?: string, code?: string, details?: unknown): never`
- `forbidden(message?: string, code?: string): never`
- `unauthorized(message?: string): never`

Inherited from [`PluginContext`](types.md#plugincontext).

Inherited from [`BackgroundMethods`](jobs.md#backgroundmethods-1).
