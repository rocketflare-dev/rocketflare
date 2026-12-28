---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The empty documents list no longer tells a person who lacks `create Document` to paste text or upload a file.

- Only what is shown changes: who may read or add a document is as before
- `DocumentsList` picks the sentence by the reader's own permissions

## How to apply

None.

## Conflicts to expect

- `packages/kit-ui/src/components/documents/DocumentsList.tsx` → the empty state's description depends on `create Document` → take the kit's side, unless the app words it itself

## Verify

- `pnpm gate` passes
