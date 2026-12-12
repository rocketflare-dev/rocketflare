---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./uploads#PluginUploadTarget
    change: compatible
  - row: kit-sdk/./uploads#RecordStoredFileInput
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-sdk/./schema-symbols#files
    change: compatible
  - row: kit-core/./schema#files
    change: compatible
  - row: kit-core/./db/client#CoreSchema
    change: compatible
---

## What changed

A unit's upload target can own the files it stores (`PluginUploadTarget.owner`), as kit-ai's `documents` target owns knowledge-base originals, and `DELETE /api/files/:id` now answers 404, not 409, to a reader the owner hides the record from.

- kit-sdk `uploads`: `PluginFileOwner { canRead(db, scope, fileId), deleteRefusal }` and `PluginUploadTarget.owner?`. The adapter passes it on to kit-core's `UploadTarget.owner`, handing `canRead` the app's database; kit-core's file service finds it by the row's scope (`ownerOf`), as it already does for `documents`.
- A target with an owner records each row in `confirm` with `recordStoredFile({ scope: <target id>, … })`. `files.scope` is typed `StoredFileScope` (a kit-core scope, or `<unit>.<name>`): a TypeScript type only, no migration (the column was always plain `text`). `RecordStoredFileInput.scope` takes it; `toStoredFile` refuses a row that is not one of kit-core's scopes rather than mislabel it.
- **Behaviour change**: `DELETE /api/files/:id` of a file whose owner hides its record from the reader is now the same 404 `File not found` as `GET`, where it was a 409 that told the reader the file exists. A reader the owner admits still gets the owner's 409 (`owned_by_document` for a knowledge-base original). This applies to kit-ai's `documents` too: a member who cannot see a restricted document now gets 404 on its original's id.
- A target with no owner behaves as before.
- Docs: `docs/CONCEPTS.md` (§6 `/api/files`, §16 upload targets), `.claude/rules/kit/plugin-server.md`, `docs/plugin-surface.json`.

## How to apply

- Check anything that reads the 409 from `DELETE /api/files/:id` for a knowledge-base original (a UI, a CLI script, an integration, an app test): a caller who cannot see the document now gets 404 `File not found` instead of 409 `owned_by_document`. Treat the 404 as "no such file"; delete the document through `DELETE /api/ai/documents/:id` as before.
- Code that reads `files.scope` (through `@rocketflare/kit-sdk/schema-symbols` or kit-core's schema) as a `FileScope` now sees `StoredFileScope`, which also allows a target's id: narrow it with `FILE_SCOPES` where it needs a kit scope.
- Nothing else to do unless a unit wants its uploads owned: give its target an `owner` and record rows with the target's id as `scope`. Files already stored under another scope keep it; move them with a migration of the app's own if the owner should answer for them.
- If the app added `owner` to kit-sdk's `uploads.ts` and `upload-targets.ts`, `StoredFileScope` to kit-core's `files/internal/tables/files.ts` and `files/internal/storage.ts`, and the 404 to `files/files.ts` (with the `plugin-upload-owner` and `file-access-rules` tests), take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the two packages go away.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text. The doc comment on `PluginUploadTarget.owner` in kit-sdk's `uploads.ts` was rewritten to describe the 404 and the 409; an app whose comment still says "always a 409" conflicts there only: take the kit's file.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/plugin-upload-owner.test.ts` passes.
- `pnpm test api packages/kit-core/tests/api/file-access-rules.test.ts` passes.
- `pnpm gate` passes.
