# `@rocketflare/kit-sdk/types`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/types.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The plugin context family — the base every execution context extends, and the handful of types a plugin must be able to NAME rather than receive.

**Interfaces:** [`DatabaseHandle`](#databasehandle) · [`PluginContext`](#plugincontext) · [`StorageService`](#storageservice) · [`StoredObject`](#storedobject) · [`StoredObjectMeta`](#storedobjectmeta)

**Types:** [`Actor`](#actor) · [`Database`](#database) · [`KitConfig`](#kitconfig) · [`KitSchema`](#kitschema) · [`Logger`](#logger) · [`PluginBindings`](#pluginbindings) · [`PluginConfig`](#pluginconfig) · [`PluginLogger`](#pluginlogger) · [`PluginPlatform`](#pluginplatform) · [`PluginUnits`](#pluginunits)

## Actor

type. Declared in `packages/kit-core/src/permissions/internal/actor.ts`.

Who a piece of work acts for.

```ts
type Actor = PersonActor | SystemActor | PublicActor
```

## Database

type. Declared in `packages/kit-core/src/db/client.ts`.

The app's database.

```ts
type Database = SchemaDatabase<RegisteredSchema>
```

## DatabaseHandle

interface. Declared in `packages/kit-core/src/db/client.ts`.

```ts
interface DatabaseHandle<S extends DatabaseSchema = RegisteredSchema>
```

- `db: SchemaDatabase<S>`
- `close(): Promise<void>` — Ends the underlying client (and, under `neon`, the transaction pool).

## KitConfig

type.

The kit's config, for a package compiled on its own (`KitSchema`).

```ts
type KitConfig = AgentsConfig
```

## KitSchema

type.

The kit's registrations for a package compiled on its own, in place of an app's `src/env.ts`.

```ts
type KitSchema = AgentsSchema & Pick< typeof import('@rocketflare/kit-integrations/schema'), 'integrationInstallations' | 'integrationConnections' >
```

## Logger

type. Declared in `packages/kit-core/src/observability/logger.ts`.

```ts
type Logger = pino.Logger
```

## PluginBindings

type.

What `ctx.env` is, named for the same reason.

```ts
type PluginBindings = RegisteredBindings
```

## PluginConfig

type.

What `ctx.config` is, named so a plugin's own function signature can take it.

```ts
type PluginConfig = AppConfig
```

## PluginContext

interface.

The five things every execution context carries, whatever invoked it.

```ts
interface PluginContext
```

- `db: Database` — The drizzle handle for THIS unit of work, and never a value to store.
- `config: PluginConfig` — Validated config, including whatever this plugin's `SharedPlugin.config` added to the schema.
- `logger: PluginLogger`
- `env: PluginBindings` — The Worker bindings.
- `platform: PluginPlatform` — The host's runtime capabilities (`src/platform/types.ts`).
- `units: PluginUnits` — The app's units — the kit's own, the installed plugins and the app's domains — as the invocation that built this context was handed them (`kit.units`).
- `contracts: KitContracts` — The app's contracts object (`kit.contracts`), handed in beside `units`.
- `actor: Actor` — Who this invocation acts for (`Actor`).

## PluginLogger

type.

The four level methods, and deliberately no more.

```ts
type PluginLogger = Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>
```

From [`Logger`](#logger), only `debug`, `info`, `warn`, `error`.

## PluginPlatform

type.

What `ctx.platform` is, named for the same reason.

```ts
type PluginPlatform = Platform
```

Members of `Platform` (`packages/kit-core/src/platform/types.ts`):

- `readonly jobs: Jobs | null` — The background-job producer.
- `readonly storage: StorageService | null` — The default object store (uploads, avatars, documents).
- `bucket(binding: string, s3Name?: string): StorageService | null` — Kit-only.
- `readonly realtime: RealtimeHub | null` — Socket fan-out and the `/ws` upgrade.
- `readonly runs: RunEngine | null` — Durable agent runs.
- `readonly rateLimiter: RateLimiter | null` — Per-IP throttling; absent = no limit.
- `readonly locks: Locks | null` — Per-operation mutex; absent = the operation simply runs.
- `readonly publicSiteSwitches: PublicSiteSwitches | null` — Kit-only.
- `readonly ai: ModelRuntime | null` — Kit-only.
- `readonly converter: DocumentConverter | null` — Document → markdown; absent = only text-like uploads are indexable.
- `readonly mailer: Mailer | null` — The runtime's own email sender; absent = Resend (or logging) only.
- `readonly versionId: string | null` — Kit-only.
- `readonly dispatch?: Dispatcher | null` — Kit-only.
- `readonly telemetry?: Telemetry | null` — The APP's telemetry, not the runtime's.

## PluginUnits

type.

What `ctx.units` is, named for the same reason.

```ts
type PluginUnits = readonly CoreUnit[]
```

## StorageService

interface. Declared in `packages/kit-core/src/platform/types.ts`.

```ts
interface StorageService
```

- `put(key: string, body: StorageBody, options: PutOptions): Promise<StoredObjectMeta>`
- `get(key: string): Promise<StoredObject | null>` — `null` when the key does not exist.
- `head(key: string): Promise<StoredObjectMeta | null>`
- `delete(key: string): Promise<void>` — Idempotent — deleting a missing key is not an error.
- `deleteMany(keys: readonly string[]): Promise<void>` — Delete a batch in ONE call (up to 1 000 keys).
- `listPage(prefix: string, options?: { cursor?: string; limit?: number }): Promise<StorageListPage>` — ONE page of a prefix.
- `list(prefix: string): Promise<StoredObjectMeta[]>` — Every object under a prefix, accumulated.
- `presignPut?(key: string, options: PresignPutOptions): Promise<PresignedPut>` — A URL a client `PUT`s ONE object to directly.

## StoredObject

interface. Declared in `packages/kit-core/src/platform/types.ts`.

```ts
interface StoredObject extends StoredObjectMeta
```

- `body: ReadableStream<Uint8Array>`

Inherited from [`StoredObjectMeta`](#storedobjectmeta).

## StoredObjectMeta

interface. Declared in `packages/kit-core/src/platform/types.ts`.

```ts
interface StoredObjectMeta
```

- `key: string`
- `size: number`
- `contentType: string`
- `etag: string` — Quoted, HTTP-ready — usable as an `ETag` header verbatim.
- `uploaded: Date`
- `metadata: Record<string, string>`
