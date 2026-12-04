---
breaking: false
migrations: []
areas: [api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit-ai's functions take kit-ai's own views of the database, one per context, and its config slice (`AiConfig`) instead of the app's whole `Database` and `AppConfig`; nothing changes at run time.

- kit-ai is held in four contexts, lowest first: spend (the usage ledger, budgets), inference (models, prompts, the tool surfaces), knowledge (documents, retrieval, facts) and conversation (chat). A lower one may not import a higher one, so each has its own view, stacked: `AiSpendDatabase` (kit-core's tables and `ai_usage`), `AiInferenceDatabase`, `AiKnowledgeDatabase` and `AiDatabase` (the whole package), in `apps/web/src/db/schema/pkg/ai-{spend,inference,knowledge}-database.ts` beside the existing `ai-database.ts`.
- Every function in `services/ai/`, `services/knowledge/`, `services/prompts.ts` and `routes/agui.ts` that named `Database` or `AppConfig` now names its context's view (a lower one where it reads less: the file lookups take `KitDatabase`, the usage writers `AiSpendDatabase`) and `AiConfig` (`services/ai/config.ts`). So do kit-ai's own input objects (`AiConfigScope`, `ConversationScope`, `PromptAdminScope`, `AgentModelScope`, the facts admin scope…). `configs.ts`'s save deps carry the knowledge view, which `reindex.ts` re-exports, because a save may start a re-embed.
- The app's `Database`, kit-agents' and kit-mcp's views and a transaction on any of them pass in with no cast. Where kit-ai hands its view to app or plugin code it widens with `asAppDatabase` / `asAppConfig`: an entity type's resolver, mention finder and row search (`knowledge/entities.ts`, `knowledge/review.ts`), and the tool context the conversation stats panel builds through `toolsFor` (`ai/chat-stats.ts`).
- Unchanged: every carrier and every type handed to app or plugin code: `AgentToolContext`, `EntityResolveScope` and the rest of `knowledge/types.ts`, `HomeContext`, a chat turn's `buildTools`, every hook and plugin type, and the plugin API. The egress check's stub database (`tools/egress.ts`) keeps its assertion: it is a stand-in no schema describes, not a narrowed handle.
- `packages/kit-core/tests/config/kit-database.test.ts` proves the typing. Rationale: `.claude/rules/kit/database.md`, "Connection".

## How to apply

- A copy that calls kit-ai service functions from its own code needs nothing: its `Database`, `AppConfig` and transactions still fit every parameter.
- Take the kit's versions of the kit-ai files the release touches, and the three new view files in `apps/web/src/db/schema/pkg/`.
- Take the kit's `packages/kit-core/tests/config/kit-database.test.ts`.
- Take the docs: `.claude/rules/kit/database.md` (the `Database` bullet under "Connection"), `apps/web/src/db/CLAUDE.md` ("Package views") and `apps/web/src/api/services/CLAUDE.md` (the first "Shape" bullet).
- A service of the copy's own keeps `Database`; type a new kit-ai service function the kit's way (its context's view, `cfg: AiConfig`).

## Conflicts to expect

- A kit-ai service file the copy edited (recorded in its 0.x `localEdits`; a 1.0 app records such an edit as a patch, `pnpm kit:own <package> patch`) → conflicts on its signature and import lines → keep the copy's edit and take the kit's parameter types; where the copy's own code in that file passes the handle to a function of its own typed `Database`, wrap it in `asAppDatabase(...)`, never a cast.
- A copy whose own kit-ai edit reads a table of a higher context through `db.query` (a knowledge table from an inference file) → a type error after the merge → take the higher context's view only if the file sits in that context; otherwise read through a function of the higher context, which is the dependency the contexts exist to keep visible.
- A copy that implemented one of kit-ai's scope interfaces by hand → nothing: the narrower field type accepts its `Database`.

## Verify

- `pnpm --filter @rocketflare/web typecheck` passes.
- `pnpm test config packages/kit-core/tests/config/kit-database.test.ts` passes.
- `grep -rn "as unknown as Database" packages/kit-ai/src` finds nothing.
- `pnpm gate` passes.
