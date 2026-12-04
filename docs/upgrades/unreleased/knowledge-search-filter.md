---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit's server code can narrow a knowledge search with a filter (`KnowledgeFilter`, including source prefixes) and give agents a narrowed search tool of its own; the kit chat is unchanged.

- `KnowledgeFilter` (kit-ai retrieval, re-exported from `@rocketflare/kit-sdk/knowledge` and `@/plugins/api`): the HTTP `searchFiltersSchema` fields plus `sourcePrefixes`, composed into the SQL predicate inside tenant and visibility scope (`starts_with(source, prefix)`, ORed among themselves, ANDed with the rest). It only narrows. Not in the HTTP contract.
- `searchKnowledge(ctx, { query, filters })` takes it.
- `knowledgeSearchTool(ctx, { name, description, filters })` (`KnowledgeSearchToolOptions`) builds the kit's `search_knowledge` under the unit's own tool name, bound to the filter: the model cannot widen it, and an empty answer lists no other document. It refuses the kit's tool name, a name outside `[a-z][a-z0-9_]*`, and a filter that narrows nothing.
- kit-ai's `searchKnowledgeTool` takes optional `filters`, `name` and `description`.
- `example-hr`'s tools add `example_hr_search_policies`, HR's policy source only.

## How to apply

- Take the kit packages (`packages/kit-ai`, `packages/kit-sdk`) and the `@/plugins/api` re-exports (`apps/web/src/plugins/api/index.ts`: `KnowledgeFilter`, `KnowledgeSearchToolOptions`, `knowledgeSearchTool`).
- A copy that edited kit-ai's retrieval to filter by a source prefix from its own route: release the edit and pass `filters: { sourcePrefixes: [...] }` to `searchKnowledge`.

## Conflicts to expect

- `apps/web/src/plugins/api/index.ts` → two type names and one value join the knowledge exports → keep the copy's own members, take the kit's lines.

## Verify

- `pnpm test api packages/kit-ai/tests/api/knowledge-filter.test.ts packages/kit-sdk/tests/api/knowledge-search-tool.test.ts` passes.
- `pnpm gate` passes.
