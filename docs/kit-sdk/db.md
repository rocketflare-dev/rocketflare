# `@rocketflare/kit-sdk/db`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/db.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Database access and the lifecycle contexts that have a `db` but no request.

**Functions:** [`affected`](#affected) · [`allTables`](#alltables) · [`asDatabaseOwner`](#asdatabaseowner) · [`containsPattern`](#containspattern) · [`escapeLike`](#escapelike) · [`forgetForRequest`](#forgetforrequest) · [`isUniqueViolation`](#isuniqueviolation) · [`newestFirst`](#newestfirst) · [`pgErrorCode`](#pgerrorcode) · [`prefixPattern`](#prefixpattern) · [`rememberForRequest`](#rememberforrequest) · [`rows`](#rows) · [`tenantDatabase`](#tenantdatabase) · [`transaction`](#transaction)

**Interfaces:** [`HookCtx`](#hookctx) · [`SeedCtx`](#seedctx)

**Types:** [`AllTables`](#alltables-1) · [`Tenant`](#tenant)

## affected

function. Declared in `packages/kit-core/src/db/client.ts`.

The number of rows an `insert` / `update` / `delete` without `.returning()` touched.

```ts
function affected(result: unknown): number
```

## allTables

function.

The whole schema namespace the database handle was opened over, for a library that takes one (drizzle-cube's `createCubeApp({ schema })`), or a kit table no schema symbol names (`allTables(ctx.db).featureFlags`).

```ts
function allTables(db: { readonly _: { readonly fullSchema: AllTables } }): AllTables
```

## AllTables

type.

The merged drizzle schema.

```ts
type AllTables = RegisteredSchema
```

## asDatabaseOwner

function. Declared in `packages/kit-core/src/db/client.ts`.

Run `fn` as the tables' owner, past row-level security.

```ts
async function asDatabaseOwner<D extends object, T>( db: D, fn: (db: D) => Promise<T> ): Promise<T>
```

## containsPattern

function. Declared in `packages/kit-core/src/db/internal/like.ts`.

`%q%`.

```ts
function containsPattern(q: string): string
```

## escapeLike

function. Declared in `packages/kit-core/src/db/internal/like.ts`.

`q` with `\`, `%` and `_` escaped, for use inside a pattern.

```ts
function escapeLike(q: string): string
```

## forgetForRequest

function. Declared in `packages/kit-core/src/db/internal/request-memo.ts`.

Forget every key starting `prefix` in the memo `db` belongs to.

```ts
function forgetForRequest(db: object, prefix: string): void
```

## HookCtx

interface.

A lifecycle hook.

```ts
interface HookCtx extends Pick<PluginContext, 'db'>
```

- `tenant: Tenant`
- `tenantId: string`
- `userId: string | null` — Who caused it — the signing-up user, the approving admin.
- `features: readonly string[]` — The features this DEPLOYMENT ships.
- `units?: PluginContext['units']` — The app's units, as the hook was handed them (`onTenantCreated`'s last argument).

## isUniqueViolation

function. Declared in `packages/kit-core/src/db/client.ts`.

A unique / primary-key violation (`23505`), under either driver.

```ts
function isUniqueViolation(err: unknown, constraint?: string): boolean
```

## newestFirst

function. Declared in `packages/kit-core/src/db/internal/order.ts`.

`column DESC NULLS LAST`.

```ts
function newestFirst(column: AnyColumn): SQL
```

## pgErrorCode

function. Declared in `packages/kit-core/src/db/client.ts`.

The Postgres SQLSTATE (`23505`, `40001`…) of a driver error, wherever it hangs.

```ts
function pgErrorCode(err: unknown): string | undefined
```

## prefixPattern

function. Declared in `packages/kit-core/src/db/internal/like.ts`.

`q%`.

```ts
function prefixPattern(q: string): string
```

## rememberForRequest

function. Declared in `packages/kit-core/src/db/internal/request-memo.ts`.

`load()`, remembered under `key` for the rest of the invocation `db` belongs to.

```ts
function rememberForRequest<T>(db: object, key: string, load: () => Promise<T>): Promise<T>
```

## rows

function. Declared in `packages/kit-core/src/db/client.ts`.

The rows of a raw `db.execute(sql…)`, whichever driver ran it.

```ts
function rows<T = Record<string, unknown>>(result: unknown): T[]
```

## SeedCtx

interface.

`pnpm seed` (`hooks.seed`, every run) or `pnpm seed --demo` (`hooks.seedDemo`), after the core block.

```ts
interface SeedCtx extends Pick<PluginContext, 'db'>
```

- `tenantId: string`
- `ownerId: string`
- `demoId: (key: string) => string`
- `log: (line: string) => void`
- `setFeature?: (key: string, enabled?: boolean, tenantId?: string) => Promise<void>` — A per-organisation override of a registered feature flag (on by default; `tenantId` defaults to the seeded tenant).
- `units?: PluginContext['units']` — The app's units (`PluginSeedContext.units`).

## Tenant

type. Declared in `packages/kit-core/src/org/tables/tenants.ts`.

```ts
type Tenant = typeof tenants.$inferSelect
```

## tenantDatabase

function. Declared in `packages/kit-core/src/db/client.ts`.

`db` scoped to one organisation.

```ts
function tenantDatabase<D extends object>( db: D, tenantId: string, mode?: TenantScopeMode ): D
```

## transaction

function.

Run several writes as one transaction.

```ts
async function transaction<T>( db: PluginContext['db'], fn: (tx: PluginContext['db']) => Promise<T> ): Promise<T>
```
