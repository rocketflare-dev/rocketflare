---
breaking: false
migrations: []
areas: [ai]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

A forced tool call on Workers AI that a model answers as a Llama "pythonic" call in its text, `[tool_name(key='value', n=2)]`, is now read as that tool call. Llama 4 Scout does this, notably with an image in the turn, so `ai.structured` and every forced tool used to fail with "no tool call in the response" although the answer was right. Only a whole reply that is one call naming the forced tool is read.

## How to apply

- Take `packages/kit-ai` as it is.

## Conflicts to expect

None, unless the app edited `packages/kit-ai/src/models/internal/client.ts`: keep its edits and add `parsePythonicToolCall` and its use in `recoverForcedToolCall`.

## Verify

- `pnpm test --kit kit-ai packages/kit-ai/tests/config/ai-client.test.ts` passes.
