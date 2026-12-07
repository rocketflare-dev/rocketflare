---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An agent run whose requester was removed from the organisation or blocked since it was queued no longer gets the tool set of a run nobody requested. The run still goes on as its unit on their behalf, as before, but its tool list opens no governed unit, matching its knowledge reads (`scope.domains` empty).

- `openUnits` without a `ToolRequester` follows `scope.domains` when the scope carries it, and reads `unitsOff` only when it does not. The runtime passes `unitsOff` only for a run nobody requested.
- A run nobody requested is unchanged: every unit not turned off.

## How to apply

- Take the kit's `packages/kit-ai` and `packages/kit-agents` (they arrive with the kit upgrade).
- If the app builds an `AgentToolContext` by hand for a person who may have lost access, give it the `scope` from `runRequester`, which carries `domains`.

## Conflicts to expect

- None.

## Verify

- `TEST_KIT_PACKAGES=kit-agents pnpm test api packages/kit-agents/tests/api/security/lost-requester-run-tools.test.ts` passes.
