---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A domain's table can hold a foreign key to the kit's `files` and `agent_runs` through `@rocketflare/kit-sdk/schema-symbols`, and a domain can store a document as a `files` row through `@rocketflare/kit-sdk/uploads`.

- `@rocketflare/kit-sdk/schema-symbols` also exports `files` and `agentRuns`, the same table objects the app's schema holds, so a module-scope `.references(() => files.id)` generates the constraint a kit table would.
- `@rocketflare/kit-sdk/uploads` also exports `storeUploadedFile` and `recordStoredFile` (with `StoreUploadInput`, `RecordStoredFileInput`, `FileRow`): the kit's own "put the bytes under the tenant's prefix and write the `files` row", deleting the object if the row cannot be written.
- CONCEPTS §20, `.claude/rules/kit/database.md` and kit-sdk's README say so.

## How to apply

- Nothing to do for the kit's part: both files are in `packages/kit-sdk`, which the upgrade merges.
- A domain that imported `files` from `@rocketflare/kit-core/schema` or `agentRuns` from `@rocketflare/kit-agents/schema` (a `kit-import` failure) imports them from `@rocketflare/kit-sdk/schema-symbols` instead. The tables are the same objects, so `pnpm db:generate` writes no migration.
- A domain that copied the kit's filename rule and `files` insert into its own code may call `storeUploadedFile(ctx.db, ctx.storage(), { tenantId, ownerUserId, scope: 'uploads', file, filename, contentType })` or `recordStoredFile(...)` instead and delete its copy.

## Conflicts to expect

- `packages/kit-sdk/src/schema-symbols.ts` or `packages/kit-sdk/src/uploads.ts`, if the app already added these exports itself: keep one copy of each export.

## Verify

- `pnpm test config packages/kit-sdk/tests/config/schema-symbols-kit-tables.test.ts` passes.
- `pnpm test api packages/kit-sdk/tests/api/store-file.test.ts` passes.
- `pnpm db:generate` reports no schema change.
