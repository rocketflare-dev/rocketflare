---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A tool declaring both `requiresApproval: true` and a `requiresApprovalWhen` predicate is now judged as conditionally approved everywhere, matching the tool loop, where the predicate decides.

- The autonomy tier counts it as `act`, the trifecta counts it as unanswered egress, an agent's `maxAutonomy: 'approve'` refuses it, and the agent inventory labels it `conditional`.

## How to apply

- Take the kit's `packages/kit-ai` (it arrives with the kit upgrade).
- If one of the app's tools declares both and must count as approved, drop the predicate (every call asks a person) or answer its egress with a source rule or a recorded acceptance.

## Conflicts to expect

- None.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test config packages/kit-ai/tests/config/tool-governance.test.ts` passes.
