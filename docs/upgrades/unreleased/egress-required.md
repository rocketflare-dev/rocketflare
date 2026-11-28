---
breaking: true
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
app_steps: [decision:tool-egress]
---

## What changed

Every tool must now answer `egress`: `pnpm gate`, `pnpm plugin check` and the runtime refuse a tool without it, and `kit:upgrade` walks a copy through answering its own.

- `defineTool` no longer compiles without `egress`. `Tool.egress` stays optional on the type only for a terminal tool (no `handler`), which runs nothing.
- The gate (`tests/config/tool-egress.test.ts`) FAILS a tool with no `egress` answer. It reads the values every unit's `tools(ctx)` returns, so an `as Tool` cast hides nothing, and also reads every plugin's and domain's `defineTool` calls, for a builder that queries before it builds. The failure names the unit, the tool and the file.
- `pnpm plugin check` raises the same finding as a failure (`<id>:egress:<tool>`, `<id>:egress-unverifiable`), where it was a warning.
- At run time `buildAgentTools` refuses a list holding a tool with no answer and throws `ToolEgressUnansweredError` (code `tool_egress_unanswered`), naming the tool and its unit. Chat, agent runs and the MCP server all refuse it, and nothing runs. An agent run settles `failed` and is never retried.
- The trifecta warning now also judges a unit from its `defineTool` calls when its builder could not be called with the stub context, so a plugin that reads its settings row first is no longer missed. The trifecta is still a warning.
- `kit:upgrade` has a manual decision, `tool-egress`. It lists every app-owned tool without an answer and proposes one per tool from what the handler does, with the line the proposal rests on. It asks one question per tool and writes every answer on one confirmation: `pnpm kit:upgrade --decide tool-egress`.
- A porting note may name `app_steps`, and `pnpm kit:release` refuses a `breaking: true` change that names none.

## How to apply

- Run `pnpm kit:upgrade --decide tool-egress` after applying this release. On a terminal it asks, for each app-owned tool without an answer, "Can this tool send your data outside your organisation (to another service, email, webhook, or the internet)?", with a proposed answer and the line it rests on. One confirmation then writes `egress:` into every tool and formats the files with Biome. Without a terminal (an agent's run) it writes the proposals to `.upgrade/decisions/tool-egress.json`. Ask the person each question, set every `answer`, and once they confirm the list, run `pnpm kit:upgrade --decide tool-egress --apply`.
- Answer each tool from what its handler does, and never default it to `false`. Fetch, email, a webhook, a remote MCP tool or a published page is `true`. Reading or writing this organisation's own records is `false`. The app's own AI providers (embeddings, reranker, chat model) are not outside the organisation.
- Add `egress` to every `defineTool({ … })` call that typecheck now reports.
- If your own code catches errors from `buildAgentTools` or `toolsFor`, handle `ToolEgressUnansweredError` as a refusal, not as an outage.

## Conflicts to expect

- `apps/web/src/api/services/agents/tools/index.ts` → `buildAgentTools` now wraps the new `assembleAgentTools` and refuses unanswered tools → keep any tool you append inside `assembleAgentTools`'s list, with `egress` answered.

## Verify

- `pnpm kit:upgrade --decide tool-egress` prints "nothing to decide".
- `pnpm test config apps/web/tests/config/tool-egress.test.ts` passes.
- `pnpm plugin check` reports no `egress` failure.
- `pnpm gate` passes.
