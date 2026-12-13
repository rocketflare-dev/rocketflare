---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./config#aiConfig
    change: compatible
---

## What changed

A new optional var, `CHAT_MAX_OUTPUT_TOKENS`, caps the output tokens one kit chat reply asks for; unset, a reply asks for `AGENT_MAX_OUTPUT_TOKENS` as before, and agents always keep that ceiling.

- `chat-turn.ts` asks for the smaller of the resolved cap and `CHAT_MAX_OUTPUT_TOKENS`; the chat inspector's `maxOutputTokens` reports the same.
- Why: a small-window provider a tenant may configure (a 24k-token model) refuses a request that reserves 16 384 output tokens once the knowledge tools' passages are in the input. Found in an app's replant, which had hard-coded a 4096 clamp in the kit.

## How to apply

- Nothing to do unless a tenant's provider has a small window: then add `CHAT_MAX_OUTPUT_TOKENS = "4096"` to `[vars]` in both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml` (and `.dev.vars` locally).
- An app that edited `packages/kit-ai/src/chat/chat-turn.ts` to clamp a reply with a constant (`CHAT_MAX_TOKENS`): take the kit's file, set `CHAT_MAX_OUTPUT_TOKENS` to the constant's value as above, and point any test that imported the constant at the var.

## Conflicts to expect

- `packages/kit-ai/src/chat/chat-turn.ts` and `packages/kit-ai/tests/api/chat.test.ts`, in an app that added its own clamp: keep the kit's, as above.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test api packages/kit-ai/tests/api/chat.test.ts` passes.
- `pnpm gate` passes.
