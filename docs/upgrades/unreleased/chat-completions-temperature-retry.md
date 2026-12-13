---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An `openai_compatible` provider's `/chat/completions` `complete()` retries once without `temperature` when the model answers 400 naming it, as the Responses client already recovers a refused sampling value.

- `models/internal/client.ts`: the non-streaming chat-completions call drops `temperature` on a 400 whose message names it and sends the request once more. Found in an app's replant (a reasoning model behind a compatible endpoint).

## How to apply

- Nothing to do.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test config packages/kit-ai/tests/config/ai-client.test.ts` passes.
- `pnpm gate` passes.
