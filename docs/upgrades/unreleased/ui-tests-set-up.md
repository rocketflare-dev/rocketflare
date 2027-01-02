---
breaking: false
migrations: []
areas: [tests, ui, api]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./knowledge#searchKnowledge
    change: compatible
  - row: kit-ai/./knowledge/documents/documents#ingestDocumentText
    change: compatible
  - row: kit-ai/./knowledge/documents/documents#searchDocuments
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#afterTextIndexed
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#convertAndIndexDocument
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#indexDocument
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#ingestFile
    change: compatible
  - row: kit-ai/./knowledge/documents/ingest#ingestText
    change: compatible
  - row: kit-ai/./spend/usage#recordKnowledgeUsage
    change: compatible
---

## What changed

A UI test that needs fixture units can share its worker's loaded app: it renders with a `kitUi` whose `contracts` are built with them, and mocks no barrel. The kit's own tests of the agents pages and of `ui-contracts` do so now.

- `.claude/rules/kit/testing.md` says so for an app's own UI tests

Fixed: in Settings, Edit an MCP server, a click beside the question "Change …?" did not close it, as the question's dialog was inside the form and asked again.

- `packages/kit-ui/src/components/integrations/EditMcpServerForm.tsx` renders it beside the form
- `packages/kit-ui/src/components/integrations/IntegrationUpdates.tsx`: a Copy button's "Copied" no longer runs on after the page is closed
- `packages/kit-ui/src/components/search/SearchView.tsx` names its box `<form role="search">`, which was a `<search>` around a form

Changed: what the knowledge base could not record or enqueue ("knowledge usage not recorded", "knowledge extraction not enqueued", "document.contextualize not enqueued") is a warning of the app's logger, with its level and, in a request or a job, its ids. These were bare `console.warn` lines, which `LOG_LEVEL` did not hold.

- `packages/kit-ai/src/spend/usage.ts` and `packages/kit-ai/src/knowledge/` take an optional `logger` beside what they were given; `ingestDocument` and `searchKnowledge` pass the context's

The setup of UI tests (`apps/web/tests/ui/setup.ts`) no longer lets React warn of a page that finished loading after its test.

## How to apply

None. A UI test of yours that mocks `@rocketflare/shared/plugins` still works, isolated. An alert or a saved log search on the three messages above reads the logger's `msg` field, as before, and now its `level` and `err`.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
