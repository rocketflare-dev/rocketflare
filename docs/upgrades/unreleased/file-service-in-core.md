---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The file service behind `/api/files` moved from kit-ai to `@rocketflare/kit-core/files/files`, and an upload target can now own the files it stores.

- `openFile` and `deleteFile` take one more field, `units` (the route passes `unitsOf(c)`). kit-core no longer reads the documents table. Instead, the upload target named by a file's `scope` may carry an `owner` (`FileOwner`: `canRead`, `deleteRefusal`). kit-ai's `documents` target carries one.
- With knowledge installed, every answer is the same as before. Without it, a leftover `documents` file is a 404 when read, and its uploader or an admin may delete it.
- `@rocketflare/kit-ai/knowledge/documents/files` is gone. There is no stub, because the function signatures changed.
- `hasFeature` has a single form, `hasFeature(auth, name)`. The kit-internal array form in `features/internal/resolve` is removed.
- Comments in kit-ai name modules by their current paths, without decision numbers.

## How to apply

- Take the kit packages whole, plus `apps/web/src/api/routes/files.ts`.
- If the copy calls `openFile` or `deleteFile` itself, import them from `@rocketflare/kit-core/files/files` and pass `units: unitsOf(c)`.

## Conflicts to expect

`apps/web/src/api/routes/files.ts`: the import and the two calls change. Keep any lines the copy added, and take the kit's calls.

## Verify

- `pnpm typecheck` passes.
- `pnpm test api packages/kit-core/tests/api/file-access-rules.test.ts` passes.
