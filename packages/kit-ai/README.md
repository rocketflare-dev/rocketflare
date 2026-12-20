# @rocketflare/kit-ai

Models and the tool loop, prompts and decisions, AI spend, the knowledge base and chat. Every model
call the kit makes goes through this package.

**Not here:** durable runs, asks, run budgets and the audit record (`kit-agents`); the MCP server
(`kit-mcp`); the tracer and the span store (`kit-core`'s `observability/`); uploads in general
(`kit-core`'s `files/`). How the AI features work and their known gaps: `docs/CONCEPTS.md` §9.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`.

A domain or a plugin usually reaches AI through its context (`ctx.ai`, `ctx.knowledge`, `streamChat`),
not this package.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the standard files: unit, config, schema, relations, the database view |
| `internal/` | the package's database view |
| `spend/` | the usage ledger, the budget engine, the token estimate (context: spend) |
| `models/` | which model a tenant gets: providers, resolution, the client adapters and what wraps a call; chat, embedding and rerank models (context: inference) |
| `prompts/` | the prompt registry, its overrides and who may read a prompt (context: inference) |
| `decisions/` | the decision engines behind `ctx.decide`: TypeSafe’s Jev and the chat-model fallback (context: inference) |
| `tool-loop/` | the loop that calls tools, and what it checks before each call: the tool context, egress, autonomy tiers and limits, surfaces (context: inference). The tools themselves live with what they serve (knowledge/tools/, a domain, a plugin) |
| `knowledge/` | the knowledge base: retrieval, the Home part, the context database view (context: knowledge) |
| `chat/` | chat: the turn, history, compaction, stats, conversations, the AG-UI transport and endpoint (context: conversation) |

## How it works

**Four contexts, lowest first: spend, inference, knowledge, conversation.** A file imports its own
context and earlier ones, never a later one. To reach a later one, take the value as a parameter or call
a unit hook (`onEmbeddingsModelChanged` is the model). The root `unit.ts`, `schema.ts` and
`relations.ts` are conversation's; the root `config.ts` is spend's. Each context has its own database
view.

Before editing an area, read its guide:

- `src/models/README.md`: resolution, the adapters, reasoning, the reranker, a new provider or model.
- `src/tool-loop/README.md`: the loop, the approval gate, egress and governance.
- `src/knowledge/README.md`: documents, ingest, retrieval, platform documents, the tools.
- `src/knowledge/facts/README.md`: knowledge facts.

### Three units: the base, chat and knowledge

An app lists each in `kitUnits` (`apps/web/src/kit.ts`) and may leave chat, knowledge or both out:

| Unit | File | Owns |
|---|---|---|
| `kit:ai` | `unit.ts` | models, prompts, spend, autonomy limits |
| `kit:chat` | `chat/unit.ts` | conversations, the compaction job, the chat prompts |
| `kit:knowledge` | `knowledge/unit.ts` | documents, facts, their jobs, upload target, tools and prompts |

- **Code outside a unit never assumes chat or knowledge is there.** Read the unit list: no knowledge tools,
  a 404 for a message id, a job acknowledged without running
- The database type holds every kit-ai table whichever units an app lists, so the compiler does not
  catch a query on a table the app dropped
- Without knowledge, the plugin API's knowledge writes answer 503 `knowledge_not_installed`
- Removing one: `.claude/skills/rf-adapt/adapting.md`

## Where a new thing goes

- **A provider or a model:** `src/models/README.md`
- **A tool:** with what it serves, a domain's or a plugin's `tools` (`.claude/rules/kit/tools.md`). Only
  the kit's own knowledge tools are in `knowledge/tools/`
- **A prompt:** the kit's own is a `CORE_PROMPT_REGISTRY` entry; an agent's or a unit's is its unit's
  `prompts`. No migration
- **A job:** in the area that owns it, named after its type, registered on that area's unit
- **A table:** the area's `tables/`, re-exported from its unit's `schema.ts`
- **An entry point for a route:** an `…As` function in the area's public module, which asserts its ability
  first, then checks the raw id

## Rules you must not break

- **Models only through the resolver** (`src/models/README.md`), and prompts only through
  `resolvePrompt`: never a hard-coded prompt string
- **Credentials never leave the server**: a row leaves as `hasCredential`, an error as
  `describeAiError(err)`, never the vendor's body
- **Every model call writes a usage row** (`recordUsage`), named by its prompt key or `agent:<key>`. The
  knowledge base writes through `recordKnowledgeUsage`, which never fails an ingest or a search. An
  agent records nothing: the run's meter does. An unknown model's cost stays null, never a guess
- **Every model call is traced**: `withAgentTrace` with `traceChatClient`. Spans nest by themselves:
  never add a `trace` parameter to a service, and never trace a tool yourself. In a Workflow step, flush
  before the step's database client closes
- **A streamed turn has one implementation, `chat/chat-turn.ts`.** Extend it, never copy it. A cancelled
  turn emits neither `RUN_FINISHED` nor `RUN_ERROR`: that silence is the signal. Streaming rules:
  `.claude/rules/kit/api.md`
- **A conversation is its owner's.** An admin reading another member's thread gets the same 404
- **Prompts follow their unit**: an override is read by those who may open the prompt's unit, and written
  with `manage Prompt`. A prompt a person may not read is the unknown-key 404
- **Reading knowledge takes an `AccessScope`, never a tenant id**
- **Strip control characters (`stripControlChars`) before storing any text**: Postgres refuses a NUL, and
  converted PDFs carry them
- Only evals enter `withEvalScope`. Never add a request flag that does

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-ai/tests` (in an app: `pnpm test --kit kit-ai`)
- `pnpm --filter @rocketflare/kit-ai typecheck`
- A model's real behaviour is measured by `pnpm eval` (`.claude/skills/rf-evals/reference.md`), never in
  the gate
