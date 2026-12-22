---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

A unit route that runs its own model loop, such as a library's agent, gets the workspace's chat model from `openChat`, which checks access and budget before the stream and records every call's spend.

- `openChat(c, { unitId })` (`@rocketflare/kit-sdk/chat`) refuses before any stream: 404 `domain_unavailable` when the unit is off for the organisation or closed to the person, 429 `ai_budget_exceeded` when a chat cap or the unit's daily cap is spent, 503 `ai_not_configured` with no model.
- `OpenedChat.run(fn)` hands the loop a traced `ChatClient` and a database client for the run's life: each call records its usage as `feature: 'chat'` under the unit's `domain`, and each call after the first is refused once a cap is crossed.
- `@rocketflare/kit-sdk/chat` also exports the `ChatClient`, `ChatParams`, `ChatDelta` and `ChatResult` types, so a provider adapter for a library's loop is typed against the kit's client.

## How to apply

- Replace any plugin or domain route that resolves a chat model or records its own chat usage around a library's model loop with `openChat` and `run`; the rule is in `.claude/rules/kit/plugin-server.md`. <!-- applies: info -->

## Conflicts to expect

- `packages/kit-sdk/src/chat.ts` → `openChat` and the model type re-exports added at the end of the file → when the app added its own `openChat` there, take the kit's and move the app's callers to `run`.

## Verify

- `pnpm test --kit kit-sdk` passes.
- `pnpm gate` passes.
