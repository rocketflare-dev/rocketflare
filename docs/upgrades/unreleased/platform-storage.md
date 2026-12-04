---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

File storage now goes through the platform's `storage` and `bucket()`, so only `packages/kit-platform-cloudflare/src/storage.ts` reads an R2 bucket or signs an upload; keys, signed URLs, limits and answers are unchanged.

- New `packages/kit-platform-cloudflare/src/storage.ts`: the R2 adapter (`createR2Storage`, moved from `services/storage.ts`), the presigned `PUT` (`presignPut`, the call the upload service made, unchanged), `cloudflareStorage(env, config)` (`FILES`) and `cloudflareBucket(env, config, binding, s3Name?)`, each `null` without the binding. `services/uploads/sigv4.ts` moved beside it as `platform/cloudflare/sigv4.ts`, unchanged. `cloudflarePlatform` fills `storage` and `bucket()` from them.
- `StorageService.presignPut` exists only with the R2 key pair AND the bucket's S3 name; the upload service signs through it, else hands out the Worker's own URL as before. `PutOptions` gains `ifAbsent` (one conditional write; `StorageObjectExistsError` when an object is there), which the Worker's upload URL uses for its write-once rule.
- Callers take the store from the platform: `routes/files.ts` and `routes/ai-documents.ts` pass `platformOf(c).storage`; `tenant.purge` and `document.convert` read `ctx.platform.storage`; `createUpload`, `confirmUpload` and `receiveLocalUpload` resolve `platformOf(c).bucket(binding, s3Name)`. `null` still means 503 `storage_not_configured`, an ack, a throw or an object left behind, as before.
- Upload targets: the core `ConfirmedUpload` carries `binding` instead of the raw `bucket`. A plugin target's `confirm` still gets `bucket` (its `R2Bucket`), and `PluginUploadTarget.bucket.name` takes `PluginBindings` (the same type in the app).
- Plugin contexts: `ctx.storage()` answers the request's or event's `platform.storage`, else a store built from the context's bindings (`storageOf(ctx)` in `plugins/api/storage.ts`); `filesStorage` now takes a store, not an env. Nothing a plugin imports was removed or renamed.
- The nightly `prunePendingUploads` still looks buckets up on `env`: a cron task is handed no platform yet.
- Tests: `@testkit/unit` adds `MemoryStorage`; `packages/kit-testkit/src/fixtures/platform.ts` adds `testStorage(env)` (call it in a hook or a test: it reads the app's config).

## How to apply

- Take the kit's `packages/kit-platform-cloudflare/src/storage.ts`, `platform/cloudflare/sigv4.ts` (delete `api/services/uploads/sigv4.ts`), `platform/cloudflare/platform.ts`, `platform/types.ts`, `api/services/storage.ts`, `api/services/uploads/{service,targets}.ts`, `api/queues/handlers/{tenant-purge,document-convert}.ts`, `api/routes/{files,ai-documents}.ts` and `plugins/api/{storage,http,emit,jobs,ai,knowledge,uploads}.ts`.
- In the copy's own code, replace `c.env.FILES ? createR2Storage(c.env.FILES) : null` with `platformOf(c).storage` (import `platformOf` from `api/middleware/platform`), `createR2Storage(ctx.env.FILES)` in a job with `ctx.platform.storage`, and `filesStorage(env)` with `filesStorage(platformOf(c).storage)` or `filesStorage(storageOf(ctx))`.
- An import of `createR2Storage` from `api/services/storage` becomes one from `platform/cloudflare/storage` (Cloudflare-only code), or the store from the platform (anything else).
- In tests, replace `createR2Storage(env.FILES)` with `testStorage(env)`, and a store for neutral code with `new MemoryStorage()`.

## Conflicts to expect

- `packages/kit-platform-cloudflare/src/platform.ts` → one import, two members and `config` used → keep any other members the copy filled.
- A copy's own upload target typed `ConfirmedUpload` reading `upload.bucket` → fails to compile → use `upload.storage` (or `upload.binding`).
- A copy's code importing `presignUrl` from `api/services/uploads/sigv4` → fails to compile → import it from `platform/cloudflare/sigv4`, or call the store's `presignPut`.

## Verify

- `pnpm test config packages/kit-platform-cloudflare/tests/config/platform-storage.test.ts packages/kit-core/tests/config/storage.test.ts` and `pnpm test api packages/kit-core/tests/api/uploads.test.ts packages/kit-core/tests/api/tenant-purge.test.ts packages/kit-ai/tests/api/document-convert-job.test.ts` pass.
- `grep -rln '\.FILES\b' apps/web/src packages/kit-*/src` names no code outside `packages/kit-platform-cloudflare/src/` (only the rule in `apps/web/src/plugins/KIT.md`).
- `pnpm gate` passes.
