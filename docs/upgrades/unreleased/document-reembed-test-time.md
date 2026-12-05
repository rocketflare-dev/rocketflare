---
breaking: false
migrations: []
areas: [api, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The `document.reembed` batch bounds can be passed in by a test, so the bounded-batch test re-embeds three documents with a batch of two instead of 21 with the production batch of twenty.

- `reembedBatch` (`packages/kit-ai/src/knowledge/documents/reindex.ts`) takes an optional last `limits: ReembedLimits` argument, defaulting to `REEMBED_BATCH_DOCUMENTS` / `REEMBED_BATCH_CHUNKS`; `handleDocumentReembed` takes an optional third argument and passes it through. The consumer passes none, so production batches are unchanged.
- `packages/kit-ai/tests/api/document-reembed.test.ts` "works in bounded batches and re-enqueues itself while more remain" calls the handler with a batch of 2 over 3 stale documents (about 95 ms alone, down from about 440 ms).

## How to apply

- Take the kit's `packages/kit-ai/src/knowledge/documents/reindex.ts` changes (the `ReembedLimits` interface, the defaults object, the `limits` parameter of `reembedBatch` used in place of the two constants) and `packages/kit-ai/src/knowledge/documents/document-reembed.ts` (the optional `limits` argument passed to `reembedBatch`).
- Take the kit's version of the "works in bounded batches" test in `packages/kit-ai/tests/api/document-reembed.test.ts`.

## Conflicts to expect

None.

## Verify

- `pnpm test api document-reembed` passes.
- `pnpm gate` passes.
