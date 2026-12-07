---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit's own chat turn (`streamChat`) now judges its tools as the kit's chat does: the organisation's autonomy limit on the unit and the trifecta refusal both apply to the tools it hands in.

- Under a `suggest` or `approve` limit on the unit, each write or egress tool stays listed and answers `autonomy_limited` instead of running.
- A set holding a content reader and an egress tool nothing answers makes that tool answer `trifecta_refused`.
- kit-ai's `tool-loop/surface-limits.ts` moved to `tool-loop/internal/surface-limits.ts`, kit-internal.

## How to apply

- Take the kit's `packages/kit-ai` and `packages/kit-sdk` (they arrive with the kit upgrade).
- If a `streamChat` tool reads organisation content and another sends data out, answer the egress with `requiresApproval`, a source rule (`egressGuard`) or a recorded acceptance (`egressAccepted`).

## Conflicts to expect

- None.

## Verify

- `TEST_KIT_PACKAGES=kit-sdk pnpm test api packages/kit-sdk/tests/api/security/stream-chat-tool-judgement.test.ts` passes.
