---
breaking: false
migrations: []
areas: [knowledge, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit can now list the knowledge documents it (or a sync) wrote by source prefix and read one document's whole text, both under the caller's access scope.

- `@rocketflare/kit-sdk/knowledge` adds `listKnowledgeDocuments(ctx, { sourcePrefix, limit? })`: the caller's tenant documents whose `source` starts with the prefix, by title, with no text. An empty prefix is a 400 `invalid_source`, and the limit is held to 1–500 (default 500).
- It adds `readKnowledgeDocumentText(ctx, documentId)`: the whole text, read window by window. It answers `null` for a document that is absent, hidden from the reader or not converted yet.
- kit-ai's `knowledge/documents/documents.ts` adds the two reads behind them, `listSourceDocuments` and `readDocumentText` (`docs/CONCEPTS.md`, knowledge search).

## How to apply

- If the app added `listKnowledgeDocuments` and `readKnowledgeDocumentText` to kit-sdk's `knowledge.ts`, and `listSourceDocuments` and `readDocumentText` to kit-ai's `knowledge/documents/documents.ts`, take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the two packages go away.
- Nothing to do for any other app: the change is in `packages/kit-sdk` and `packages/kit-ai`.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text.

## Verify

- `pnpm test api packages/kit-ai/tests/api/knowledge-source-reads.test.ts packages/kit-sdk/tests/api/knowledge-reads.test.ts` passes.
- `pnpm gate` passes.
