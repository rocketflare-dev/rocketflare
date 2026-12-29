# `@rocketflare/kit-sdk/http`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/http.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`RequestCtx` — everything a plugin's route handler needs, as one injected object.

**Functions:** [`clearFlowCookie`](#clearflowcookie) · [`cookieJar`](#cookiejar) · [`createRouter`](#createrouter) · [`pageWindow`](#pagewindow) · [`rateLimit`](#ratelimit) · [`readFlowCookie`](#readflowcookie) · [`requestCtx`](#requestctx) · [`setFlowCookie`](#setflowcookie) · [`validate`](#validate)

**Constants:** [`RATE_LIMITS_PER_MINUTE`](#rate_limits_per_minute)

**Interfaces:** [`CookieJar`](#cookiejar-1) · [`DetachedCtx`](#detachedctx) · [`PersonCtx`](#personctx) · [`PluginPublicMountOptions`](#pluginpublicmountoptions) · [`PublicSiteCsp`](#publicsitecsp) · [`PublicSiteFormPath`](#publicsiteformpath) · [`PublicSitesDeclaration`](#publicsitesdeclaration) · [`RequestCtx`](#requestctx-1) · [`RequestVisibility`](#requestvisibility) · [`UnitCookieJar`](#unitcookiejar) · [`UnitRateLimitOptions`](#unitratelimitoptions)

**Types:** [`AppRouter`](#approuter) · [`PluginMount`](#pluginmount) · [`PluginPublicMount`](#pluginpublicmount)

## AppRouter

type. Declared in `packages/kit-core/src/http/router.ts`.

```ts
type AppRouter = Hono<AppEnv>
```

## clearFlowCookie

function.

Clear a unit's own flow cookie (`setFlowCookie` says which names).

```ts
function clearFlowCookie(jar: UnitCookieJar, name: string): void
```

## cookieJar

function.

The request's cookies and the response's `Set-Cookie`, scoped to the unit whose mount is answering (a domain's, a plugin's, its public or outside mount).

```ts
function cookieJar(c: AppContext): UnitCookieJar
```

## CookieJar

interface. Declared in `packages/kit-core/src/identity/sessions/cookies.ts`.

Read the request's cookies, write the response's `Set-Cookie`.

```ts
interface CookieJar
```

- `get(name: string): string | undefined`
- `set(name: string, value: string, options: CookieOptions): void`
- `delete(name: string, options: Pick<CookieOptions, 'path' | 'secure'>): void`

## createRouter

function. Declared in `packages/kit-core/src/http/router.ts`.

```ts
function createRouter(): Hono<AppEnv>
```

## DetachedCtx

interface.

What survives the handler.

```ts
interface DetachedCtx extends PluginContext
```

- `tenantId: string`
- `userId: string`
- `role: PluginAuth['role']`
- `isAdmin: boolean`
- `unitRole: PluginAuth['unitRole']` — As on `RequestCtx`.
- `isUnitAdmin: boolean`
- `features: readonly string[]`
- `scope: AccessScope`
- `groups: readonly GroupRef[]` — As on `RequestCtx` — a value, so it survives the request that resolved it.

Inherited from [`PluginContext`](types.md#plugincontext).

## pageWindow

function. Declared in `packages/kit-core/src/http/pagination.ts`.

```ts
function pageWindow(query: PaginationQuery): { limit: number; offset: number }
```

## PersonCtx

interface. Declared in `packages/kit-sdk/src/person.ts`.

The signed-in person, their organisation, and what a service does for them.

```ts
interface PersonCtx extends PluginContext, PluginAuth
```

- `readonly scope: AccessScope` — Tenant-wide visibility scope — hand it to a predicate, never to a query as a tenant id.
- `readonly groups: readonly GroupRef[]` — The reader's groups in this organisation, each with the name of the TYPE it belongs to.
- `readonly visibility: RequestVisibility` — Read and write who may see one of this plugin's own rows — see `RequestVisibility`.
- `guard(action: Actions, subject: Subjects): void` — 403 unless this role may `action` the `subject`.
- `can(action: Actions, subject: Subjects): boolean` — The same question without throwing — for branching, e.g. "may they also see the archived ones".
- `hasFeature(name: string): boolean` — `true` when this deployment ships the feature AND this organisation has it.
- `page<T>( items: T[], total: number, query: PaginationQuery ): { items: T[]; pagination: PaginationMeta }` — `{ items, pagination }` — the one list shape every consumer parses.
- `defer(fn: () => Promise<unknown>): void` — Run something that may outlive the response (an email, an audit write, a nudge).
- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>` — Hand work to `JOBS_QUEUE`.
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>` — `enqueue` for several jobs in one send.
- `nudge(entity: string, id?: string): void` — Tell this organisation's open tabs that a family of rows moved.
- `storage(): StorageService` — R2, or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes.
- `emit: TenantEmit` — Emit a declared plugin event in THIS organisation.
- `durableObject<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, key?: string): Stub` — A per-tenant Durable Object stub.
- `startAgentRun( input: Omit<StartAgentRunInput, 'tenantId' | 'triggeredBy'> ): Promise<StartedAgentRun>` — Start an agent run AS the signed-in person, in this organisation.
- `answerAgentRun( runId: string, answer: { interruptId: string; status: 'resolved' | 'cancelled'; payload?: unknown } ): Promise<AgentRunInterrupt>` — Answer an ask on a run of THIS unit's own agent, as the signed-in person.
- `cancelAgentRun(runId: string): Promise<AgentRun>` — Cancel a run of THIS unit's own agent, as the signed-in person, under the unit's own route guard, as `answerAgentRun`.
- `settleAgentRun(runId: string): Promise<AgentRunStatus>` — Settle one of this organisation's runs against the run engine now (`settleAgentRun` in `./agent-runs`, which says what settles).
- `readonly ai: UnitAi` — One structured model call in this organisation, on this unit's own prompt, as the signed-in person.
- `notFound(message?: string, code?: string): never` — Throw a 404 in the error envelope.
- `badRequest(message?: string, code?: string, details?: unknown): never` — Throw a 400 in the error envelope, `details` carried as is.
- `forbidden(message?: string, code?: string): never` — Throw a 403 in the error envelope.
- `unauthorized(message?: string): never` — Throw a 401 in the error envelope.
- `conflict(message?: string, code?: string, details?: unknown): never` — Throw a 409 in the error envelope, `details` carried as is.
- `unavailable(message?: string, code?: string): never` — Throw a 503 in the error envelope.
- `readonly realtime: Realtime` — The realtime handle, for a plugin service that takes `realtime?` the way core services do.

Inherited from [`PluginContext`](types.md#plugincontext).

Inherited from [`PluginAuth`](auth.md#pluginauth).

## PluginMount

type. Declared in `packages/kit-sdk/src/plugin-types.ts`.

One entry of the mount table in `api/index.ts`.

```ts
type PluginMount = readonly [string, MountedRouter, MiddlewareHandler?]
```

## PluginPublicMount

type. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

One UNAUTHENTICATED mount.

```ts
type PluginPublicMount = readonly [string, MountedRouter, PluginPublicMountOptions?]
```

## PluginPublicMountOptions

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

How the host guards one public mount before its router runs.

```ts
interface PluginPublicMountOptions
```

- `rateLimit?: { max: number; windowSeconds: number } | false` — Per-IP KV sliding window, its bucket named after the prefix (no two mounts share one).
- `bodyLimitBytes?: number` — Replaces the global 1 MB body cap for everything beneath this prefix, whatever the content type (JSON, `application/x-www-form-urlencoded`, `application/scim+json`…).

## PublicSiteCsp

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

Developer-declared additions to the strict public CSP.

```ts
interface PublicSiteCsp
```

- `scriptSrc?: readonly string[]`
- `frameSrc?: readonly string[]`
- `imgSrc?: readonly string[]`
- `connectSrc?: readonly string[]`
- `formAction?: readonly string[]` — An origin, or a path of this site (`/submit`), which is pinned to the request's origin.

## PublicSiteFormPath

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

```ts
interface PublicSiteFormPath
```

- `path: string` — Exact path, e.g. `/forms/contact`.
- `bodyLimitBytes?: number` — Own body cap.
- `rateLimit?: { max: number; windowSeconds: number }` — Per-IP window; own bucket.

## PublicSitesDeclaration

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

A public website answered from the Worker on its own hostnames (`http/middleware/public-sites.ts`).

```ts
interface PublicSitesDeclaration
```

- `hostsVar?: string` — The config key that lists the hosts and binds each to a tenant (`SITES_HOSTS`), read by the kit itself (`publicSiteHosts`, `@rocketflare/kit-sdk/public`, documents the entries).
- `hosts: (config: AppConfig) => readonly string[] | null` — Hosts this plugin answers (lowercase, no port).
- `router: MountedRouter` — Answers everything on a matching host, so `/api/*`, `/auth/*` and `/ws` never reach core there.
- `csp?: (host: string, config: AppConfig, pathname: string) => PublicSiteCsp` — CSP additions for a host.
- `forms?: readonly PublicSiteFormPath[]`
- `visitors?: true | PublicSiteVisitors` — Let external people (a role the app registered with `external: true`) sign in on these hosts.
- `previews?: (pathname: string) => boolean` — Which paths show the site to its own staff and to nobody else, such as an unpublished page.
- `` cache?: { generation: (env: RegisteredBindings, config: AppConfig) => Promise<string | null> /** A function receives the request's pathname, for a path that may live longer than a page. */ ttlSeconds: number | ((pathname: string) => number) /** * Stored separately for each value: a format negotiated from `Accept`, for example. Return * `null` for no variant. Keep the set of values small and fixed, … `` — Omitted = no caching.

## RATE_LIMITS_PER_MINUTE

const. Declared in `packages/kit-core/src/http/middleware/rate-limit.ts`.

The standard limits, in requests a minute.

```ts
const RATE_LIMITS_PER_MINUTE = { … } as const
```

## rateLimit

function.

Rate-limit one of a unit's routes.

```ts
function rateLimit(options: UnitRateLimitOptions): MiddlewareHandler<AppEnv>
```

## readFlowCookie

function.

Read a unit's own flow cookie (`setFlowCookie` says which names).

```ts
function readFlowCookie(jar: UnitCookieJar, name: string): string | undefined
```

## requestCtx

function.

Build a plugin's request context from the core one.

```ts
function requestCtx(c: AppContext): RequestCtx
```

## RequestCtx

interface.

What a route handler is handed.

```ts
interface RequestCtx extends PersonCtx
```

- `uuid(name: string): string` — A `:id`-style parameter that must be a UUID.
- `valid<T>(target: 'json' | 'query' | 'param' | 'form' | 'header' | 'cookie'): T` — The value `validate('json' | 'query' | 'param', schema)` already parsed.
- `embeddable(contentType: string): boolean` — Let a same-origin page FRAME this one response (`X-Frame-Options: SAMEORIGIN` + CSP `frame-ancestors 'self'` instead of `DENY` + `'none'`) — the opt-in `/api/files/:id` uses for the document viewer's PDF embed.
- `detached(): DetachedCtx` — A snapshot of this context that outlives the handler.

Inherited from [`PersonCtx`](ai-2.md#personctx).

## RequestVisibility

interface. Declared in `packages/kit-sdk/src/person.ts`.

Reading and writing who may see one of a plugin's own rows.

```ts
interface RequestVisibility
```

- `resolve( input: { visibility?: ResourceVisibility; groupIds?: readonly string[] } | undefined ): Promise<SetResourceGroupsInput>` — Validate what a CLIENT asked for, against the caller's own groups.
- `set(kind: string, resourceId: string, input: SetResourceGroupsInput): Promise<string[]>` — Write the row's `visibility` and replace its grants, in ONE transaction, through the registry entry this `kind` names.
- `grantsFor(kind: string, resourceIds: readonly string[]): Promise<Map<string, GroupRef[]>>` — Which groups each of these rows is shared with, in ONE query — so a badge strip on a list costs one extra round trip rather than one per row.

## setFlowCookie

function.

A unit's own in-flight auth flow (an OAuth connect's state, PKCE verifier, return path), held in a short-lived cookie the kit's own sign-in uses too.

```ts
function setFlowCookie(jar: UnitCookieJar, name: string, value: string): void
```

## UnitCookieJar

interface.

A unit's own cookies, as cookieJar hands them out.

```ts
interface UnitCookieJar extends CoreCookieJar
```

- `readonly unitId: string`

Inherited from [`CookieJar`](#cookiejar-1).

## UnitRateLimitOptions

interface.

A unit route's own rate limit.

```ts
interface UnitRateLimitOptions
```

- `name: string` — The limit's name inside the unit.
- `limit: number` — Requests allowed per window, per key.
- `window: number` — The window, in seconds.
- `key?: (c: AppContext) => string` — Who is counted.

## validate

function. Declared in `packages/kit-core/src/http/validate.ts`.

```ts
function validate<T extends ZodSchema, Target extends keyof ValidationTargets>( target: Target, schema: T )
```
