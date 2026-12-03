---
breaking: false
migrations: []
areas: [api, ui, config, tests, docs]
touches_surfaces: [feature-chat, feature-knowledge, example-hr, example-agent-research-topic]
requires_surfaces: []
manual: true
---

## What changed

kit-ai now registers as three units, `kit:ai`, `kit:chat` and `kit:knowledge`, so an app can remove chat or the knowledge base with `pnpm examples remove feature-chat|feature-knowledge`.

- `kitAiUnit` keeps the spend part of Home only. `kitChatUnit` (`@rocketflare/kit-ai/chat/unit`) owns `chat.compact` and the chat Home part; `kitKnowledgeUnit` (`@rocketflare/kit-ai/knowledge/unit`) owns the document and facts jobs, the dropped-document handling, the `documents` upload target and visibility resource, the knowledge Home part and the re-embed after an embeddings change. Both depend on `kit:ai`.
- Each unit has its schema slice and relation parts: `@rocketflare/kit-ai/models/schema`, `chat/schema`, `knowledge/schema` and `models/relations`, `chat/relations`, `knowledge/relations`. `@rocketflare/kit-ai/schema` and `@rocketflare/kit-ai/relations` still export everything.
- `saveAiConfig` and `deleteAiConfig` take the app's `units` instead of a knowledge `db`; the re-embed is the knowledge unit's `onEmbeddingsModelChanged`.
- The knowledge tools and the chat and knowledge prompts are offered only while their unit is registered. A queued job with no registered handler is acknowledged without running. The plugin API's knowledge writes answer 503 `knowledge_not_installed` without `kit:knowledge`; feedback, eval export and traces answer a message id with a 404 without `kit:chat`.
- The app types its database against every kit-ai table (`src/env.ts`), and every opener takes `registeredSchema` (`src/db/registered-schema.ts`) instead of the barrel.
- A system actor for a chat or knowledge job is now `kit:chat` or `kit:knowledge` in activity and audit rows (it was `kit:ai`).
- `pnpm examples` removes an optional feature with a recipe by name (never `--all`); recipes gained `remove.tables`, `entries` matches member paths, tuples and objects by `id`, and a `routes` edit removes a JSX route. `example-hr` and the research agent require `feature-knowledge`.

## How to apply

- Take the kit's files named above and the new `.rocketflare.json` `remove` recipes for `feature-chat` and `feature-knowledge`, and the `requires` on `example-hr` and `example-agent-research-topic`.
- In `apps/web/src/kit.ts`, list `kitChatUnit` and `kitKnowledgeUnit` after `kitAiUnit`, and open the database with `registeredSchema`. Add `src/db/registered-schema.ts`, and widen `DatabaseRegistry.schema` in `src/env.ts` by `typeof import('@rocketflare/kit-ai/schema')`.
- In `src/db/schema/index.ts`, replace `export * from '@rocketflare/kit-ai/schema'` with the three slices; in `relations.ts`, spread the per-unit parts (`chatUserRelations`, `knowledgeUserRelations`, `aiBaseTenantRelations`, `chatTenantRelations`, `knowledgeTenantRelations`) instead of `aiUserRelations` and `aiTenantRelations`.
- Pass `units: unitsOf(c)` to `saveAiConfig` / `deleteAiConfig` in `routes/ai-config.ts`, and to `recordFeedbackAs`, `exportEvalCaseAs` and `getTraceAs` in their routes.
- Scripts and tests that open a database (`scripts/seed.ts`, `scripts/agent-replay.ts`, `tests/test-app.ts`, the driver implementation) take `registeredSchema` too.
- A copy that already removed chat or knowledge by hand: delete that unit's line and slice line, then `pnpm db:generate` (it drops only that unit's tables).

## Conflicts to expect

- `apps/web/src/db/schema/index.ts` and `relations.ts`, if you added lines beside the kit-ai ones.
- A test of your own that expected `kit:ai` as the system actor of a chat or document job, or that imported chat or knowledge tables from `@/db/schema`: import them from `@rocketflare/kit-ai/schema`.

## Verify

- `pnpm db:generate` writes nothing in a full app; `pnpm gate` passes.
- `pnpm examples` lists `feature-chat` and `feature-knowledge` under the removable features, and `pnpm examples remove feature-chat` plans without a refusal.
