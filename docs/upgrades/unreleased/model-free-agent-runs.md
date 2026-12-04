---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: [feature-agents]
requires_surfaces: [feature-agents]
manual: false
---

## What changed

An agent that calls no model now runs when no AI chat provider is configured; one that calls the model still settles `failed` with the same `ai_not_configured` sentence.

- `executeRun` (`packages/kit-agents/src/runtime/internal/runtime.ts`) still resolves chat before the agent runs, but catches `AiNotConfiguredError` and hands the agent `unconfiguredChat(err, cfg.AGENT_MAX_OUTPUT_TOKENS)`: reading `ctx.chat.model` or `ctx.chat.client.provider`, or calling `complete` / `stream`, throws that same error, so the run fails with the sentence, `error` event and status it always had, with no `ai_usage` row. `ctx.chat.maxOutputTokens` reads normally. Any other resolver error still fails the attempt up front.
- With no provider the `execute#N` span carries no `rocketflare.model` attribute and the meter is not billed to the platform; nothing is metered or traced because no call is made.
- `agentCtx` (`packages/kit-sdk/src/ai.ts`) reads `chatModel` when it is asked for, not when the context is built, so a plugin or domain agent through `agentCtx` that never uses the model runs too. The published type is unchanged.
- Before, every run resolved chat first and failed with "No AI chat provider is configured" whether or not the agent used a model — the example sales domain's `qualify-lead`, which scores with rules, could not run on a fresh copy with no key.
- A model-using agent with no provider now fails at its first model use rather than before `run()` starts, so what it does before that call (a `ctx.once`, a tool call) has run. CONCEPTS §9 lists it under Known gaps.
- New `packages/kit-agents/tests/api/agent-run-no-provider.test.ts`; `tests/example-sales/api/example-sales.test.ts` adds a no-provider case.

## How to apply

- Take the kit's `packages/kit-agents/src/runtime/internal/runtime.ts` changes: the `.catch` on `resolveChat` in `executeRun`, the `chat` built from it, the trace metadata and meter lines that read `resolved` only when it is not an `AiNotConfiguredError`, and the exported `unconfiguredChat`.
- Take the `chatModel` getter in `packages/kit-sdk/src/ai.ts` `agentCtx`.
- If the copy's own code builds a context from `ctx.chat` (an adapter like `agentCtx`), read `ctx.chat.model` and `ctx.chat.client.provider` lazily (a getter or at call time), or a model-free agent through it still fails with no provider.
- Take `packages/kit-agents/tests/api/agent-run-no-provider.test.ts`, and the no-provider case in the example sales test if the copy kept that domain.

## Conflicts to expect

- `packages/kit-agents/src/runtime/internal/runtime.ts` → a copy that edited `executeRun` near the `resolveChat` call or the `ctx.chat` line → keep the copy's lines and apply the catch and the `chat` construction around them.

## Verify

- `pnpm test api packages/kit-agents/tests/api/agent-run-no-provider.test.ts` passes.
- With no `ANTHROPIC_API_KEY`, `DEV_WORKERS_AI=off` and no tenant AI config, a run of an agent that calls no model settles `succeeded`, and a run of `summarize-text` settles `failed` with "No AI chat provider is configured".
