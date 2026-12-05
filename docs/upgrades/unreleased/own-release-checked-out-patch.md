---
breaking: false
migrations: []
areas: [scripts]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:own <pkg> release` no longer refuses a patched package whose files were put back to the release's bytes, as `git checkout -- packages/<pkg>` leaves them before the patch is committed.

- It used to refuse with "has edits the saved patch does not hold", listing files that held exactly the release's bytes. An unsaved edit is now a file that differs from the release as well as from the release plus the saved patch; such a file still refuses without `--discard`.

## How to apply

- Take the kit's files.

## Conflicts to expect

None: every file is under `packages/kit-tools`, which a copy does not edit.

## Verify

- `pnpm test config packages/kit-tools/tests/config/own.test.ts` passes.
