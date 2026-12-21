# `@rocketflare/kit-sdk/uploads`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/uploads.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A plugin's upload target (`ServerPlugin.uploadTargets`).

**Functions:** [`recordStoredFile`](#recordstoredfile) · [`storeUploadedFile`](#storeuploadedfile)

**Interfaces:** [`PluginConfirmedUpload`](#pluginconfirmedupload) · [`PluginFileOwner`](#pluginfileowner) · [`PluginUploadPrepared`](#pluginuploadprepared) · [`PluginUploadPrepareInput`](#pluginuploadprepareinput) · [`PluginUploadTarget`](#pluginuploadtarget) · [`RecordStoredFileInput`](#recordstoredfileinput) · [`StoreUploadInput`](#storeuploadinput)

**Types:** [`FileRow`](#filerow)

## FileRow

type. Declared in `packages/kit-core/src/files/internal/tables/files.ts`.

```ts
type FileRow = typeof files.$inferSelect
```

## PluginConfirmedUpload

interface.

```ts
interface PluginConfirmedUpload
```

- `uploadId: string`
- `key: string`
- `filename: string`
- `contentType: string`
- `size: number`
- `state: Record<string, unknown>`
- `storage: StorageService` — The target's store (`platform.bucket(binding)`: the `FILES` store `ctx.storage()` reads, or the plugin's own bucket) — the object is in it, at `key`.
- `bucket: RegisteredObjectBucket` — **Deprecated.** Use `storage`: read the object through it. The same bucket as the runtime's raw binding (a

## PluginFileOwner

interface.

A unit target's `owner` (kit-core's `FileOwner`, with the app's database).

```ts
interface PluginFileOwner
```

- `canRead(db: Database, scope: AccessScope, fileId: string): Promise<boolean>` — May this reader open the record the file belongs to? `false` answers the same 404 as no file at all; an orphan (the record gone, the row left) must answer `false`.
- `deleteRefusal: { message: string; code: string }` — A direct delete is a 409 with this message and code.

## PluginUploadPrepared

interface.

```ts
interface PluginUploadPrepared
```

- `key?: string` — Defaults to `tenants/<tenantId>/<pluginId>/<uploadId>-<filename>`.
- `contentType?: string` — A canonical type to sign instead of the declared one (the client is told to send it).
- `state?: Record<string, unknown>` — JSON carried to `confirm` — never trust the client for it there.

## PluginUploadPrepareInput

interface.

```ts
interface PluginUploadPrepareInput<F = unknown>
```

- `uploadId: string` — The upload's id — unique, so a key built from it never collides.
- `filename: string` — The client's filename, sanitised to one safe path segment.
- `contentType: string` — The declared `Content-Type`, lowercased, parameters dropped.
- `size: number`
- `fields: F` — `fields`, parsed by the target's schema.

## PluginUploadTarget

interface.

```ts
interface PluginUploadTarget<F = unknown>
```

- `id: string` — `<pluginId>.<name>` — what the client sends as `target`.
- `bucket?: { binding: string name: (env: PluginBindings) => string | undefined }` — Omitted.
- `permission: { action: Actions; subject: Subjects }` — What the caller must be allowed to do to upload here, checked by the host before `prepare` — exactly as the core targets check `create File` / `create Document` (403 otherwise).
- `maxBytes: number` — The largest file accepted, in bytes.
- `contentTypes?: readonly string[]` — Accepted types (exact, lowercase); omitted = any type.
- `fields?: z.ZodType<F>` — Validates the request's `fields`; omitted = `fields` must be absent or empty.
- `owner?: PluginFileOwner` — Set when the files this target stores belong to a record of the unit's own (a domain's attachments), as kit-core's `documents` target's do.
- `prepare?(ctx: RequestCtx, input: PluginUploadPrepareInput<F>): Promise<PluginUploadPrepared>` — Called before the upload URL is signed, after the permission check.
- `confirm( ctx: RequestCtx, upload: PluginConfirmedUpload ): Promise<{ status?: 200 | 201; body: unknown }>` — Called once the bytes are stored.

## recordStoredFile

function. Declared in `packages/kit-core/src/files/internal/storage.ts`.

The `files` row for an object that is already stored (a confirmed direct upload).

```ts
async function recordStoredFile( db: KitDatabase, storage: StorageService, input: RecordStoredFileInput ): Promise<FileRow>
```

## RecordStoredFileInput

interface. Declared in `packages/kit-core/src/files/internal/storage.ts`.

```ts
interface RecordStoredFileInput
```

- `tenantId: string`
- `ownerUserId: string`
- `scope: StoredFileScope` — A kit-core scope, or the confirming upload target's id (its `owner` then answers for the row).
- `key: string` — Already in storage, under `tenants/<tenantId>/`.
- `filename: string` — Already sanitised.
- `contentType: string`
- `sizeBytes: number`

## storeUploadedFile

function. Declared in `packages/kit-core/src/files/internal/storage.ts`.

Put the bytes under a tenant-scoped key, then insert the `files` row that is the ONLY thing the browser can name.

```ts
async function storeUploadedFile( db: KitDatabase, storage: StorageService, input: StoreUploadInput ): Promise<FileRow>
```

## StoreUploadInput

interface. Declared in `packages/kit-core/src/files/internal/storage.ts`.

```ts
interface StoreUploadInput
```

- `tenantId: string`
- `ownerUserId: string`
- `scope: FileScope`
- `file: Blob` — The bytes — a Blob carries its length, which R2 needs.
- `filename: string` — The client's filename (sanitised here).
- `contentType: string`
