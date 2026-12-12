---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's own tests that ask "with the flag off" now respect an app's rollout cohort. An app that runs a role ahead of rollout (`aheadOfRollout` on its role contracts) no longer sees these kit tests fail because the role sees a flag on.

- They ask the dark case as the highest role outside the cohort (`runsAheadOfRolloutIn(contracts.roles, role)`), the owner in the kit, and check the cohort's view apart (skipped where the cohort is empty):
  - kit-ai: `ai-routes-guards`, `knowledge-context`, `knowledge-review`;
  - kit-core: `feature-gate-no-tenant`, `home`;
  - kit-agents: `agent-feature-gate`.
- kit-ai `roles-chat-only-member` and kit-core `roles-fixture-app` build their narrowed matrix over `withAppRoles(kitRoles, kit.contracts.roles)`, as the app's own matrix is built, so both sides carry the same cohort.
- Nothing changes in the kit's runtime; in the kit, with no cohort, the tests ask exactly what they asked before.

## How to apply

Nothing. An app that edited these tests the same way: take the kit's copies at the upgrade.

## Conflicts to expect

Those test files, for an app that edited them with other comments: take the kit's.

## Verify

`pnpm gate` passes.
