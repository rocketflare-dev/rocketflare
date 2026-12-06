---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./models/types#ChatParams
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#CallStructuredToolOptions
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#RunToolLoopOptions
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#runStreamingChat
    change: compatible
  - row: kit-contracts/./registry/agents#AgentMeta
    change: compatible
  - row: kit-sdk/./ai#AgentDecide
    change: compatible
  - row: kit-sdk/./ai#AiNotConfiguredError
    change: compatible
  - row: kit-sdk/./ai#PickOptions
    change: compatible
  - row: kit-sdk/./ai#SiftOptions
    change: compatible
  - row: kit-sdk/./observability#SpanParams
    change: compatible
---

## What changed

Model calls take per-call options, `ModelCallOptions { privacy?: 'standard' | 'strict'; requireConfigured?: boolean; temperature?: number }`, on the tool loop, structured calls, `ctx.decide` and an agent's `meta.modelCall`, with the defaults unchanged.

- New public types `ModelCallOptions` and `ModelPrivacy` in `@rocketflare/kit-contracts/ai/config`, re-exported from `@rocketflare/kit-ai/models/types`; `ChatParams` gains optional `privacy` and `requireConfigured`.
- `runToolLoop`, `callStructuredTool` and `runStreamingChat` accept the three fields and put them on every request; `modelCallParams` and `tightenModelCall` (`@rocketflare/kit-ai/tool-loop/agent-loop`) are the helpers.
- `AgentMeta.modelCall?: ModelCallOptions` applies to every call of every run of the agent; a call's own options can only tighten it.
- `ctx.decide(key, request, options?)` and the same fields on `sift` / `pick` options choose the decisions engine and reach the chat fallback's requests.
- `requireConfigured`: only an `agent_models` assignment's config or the organisation's default `ai_configs` row answers (a `decisions` row for decisions); never `ANTHROPIC_API_KEY`, `TYPESAFE_API_KEY` or Workers AI. Otherwise 503 `ai_not_configured` with `details.reason: 'require_configured'`.
- `privacy: 'strict'`: OpenRouter gets `provider: { data_collection: 'deny', zdr: true, allow_fallbacks: false }`, `api.openai.com` Chat Completions gets `store: false`, other hosts and Anthropic get no new field (none exists); Workers AI is refused with 503 `ai_not_configured`, `details.reason: 'strict_privacy'`. The call's spans carry no content in the OTLP export, `ai_spans` or an app's span sink, even with `OBSERVABILITY_CAPTURE_CONTENT=true`.
- A strict agent (`meta.modelCall.privacy: 'strict'`) records no content on any span of its runs, and its `agent_run_turns` journal is deleted when the run settles: it cannot be replayed from its journal afterwards.
- `AiNotConfiguredError` gains an optional `reason` (`require_configured` | `strict_privacy`), also in `details`. Kit-internal: tracing's `content: false` on traces, spans and generations; `finishStep`'s `privacyOf`.

| Row | Change |
|---|---|
| `kit-contracts/./ai/config#ModelCallOptions`, `#ModelPrivacy` | added |
| `kit-ai/./models/types#ModelCallOptions`, `#ModelPrivacy` | added (re-export) |
| `kit-ai/./tool-loop/agent-loop#modelCallParams`, `#tightenModelCall` | added |
| `kit-ai/./models/types#ChatParams` | compatible (optional `privacy`, `requireConfigured`) |
| `kit-ai/./tool-loop/agent-loop#CallStructuredToolOptions`, `#RunToolLoopOptions`, `#runStreamingChat` | compatible (optional fields) |
| `kit-contracts/./registry/agents#AgentMeta` | compatible (optional `modelCall`) |

## How to apply

- Nothing is required: an app that sets no option sends every request it sent before.
- An app that edited kit-ai for per-call options (a `privacy` or `temperature` parameter on `runToolLoop` or `callStructuredTool`, a `requireConfigured` flag on `resolveChat`) puts the package files back to the release's and passes the public fields instead: on the loop or structured call (`privacy: 'strict'`, `requireConfigured: true`, `temperature`), or once for an agent with `meta.modelCall`.
- An agent that handles data the provider must not keep declares `meta.modelCall: { privacy: 'strict' }`. Check its tenants have a chat provider other than Workers AI, or its runs fail at their first model call with the `strict_privacy` sentence.
- A client that branches on `ai_not_configured` may read `details.reason` to tell the two new cases from "nothing configured".

## Conflicts to expect

- A copy's own edit to `packages/kit-ai/src/models/internal/client.ts`, `resolve.ts` or `tool-loop/agent-loop.ts` that added the same options conflicts where its lines overlap, and the upgrade holds the file: put the kit's file back (above).

## Verify

- `pnpm test config packages/kit-ai/tests/config/model-call-options.test.ts` passes.
- `pnpm test api packages/kit-ai/tests/api/model-call-resolve.test.ts packages/kit-agents/tests/api/agent-model-call.test.ts` passes.
- `pnpm gate` passes.
