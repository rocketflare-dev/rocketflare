---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The chat inspector's `systemPrompt` share now counts the chat tools' `promptHint`s, as the turn sends them, so a hint-heavy tool set no longer reads smaller than it is.

- `chat-stats.ts` measures `withToolHints(prompt, tools)` for the system prompt and the summary delta. Found in an app's replant.

## How to apply

- Nothing to do.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test api packages/kit-ai/tests/api/chat-stats.test.ts` passes.
- `pnpm gate` passes.
