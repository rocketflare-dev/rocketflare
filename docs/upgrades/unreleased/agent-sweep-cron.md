---
breaking: false
migrations: []
areas: [api, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./unit#createKitAgentsUnit
    change: compatible
---

## What changed

`createKitAgentsUnit(agents, prompts, { sweepCron })` lets an app choose when the agent sweep runs; the default stays hourly at `16 * * * *`, so nothing changes for an app that does not pass it.

- kit-agents `unit.ts`: `DEFAULT_AGENT_SWEEP_CRON` (`'16 * * * *'`) and `KitAgentsUnitOptions { sweepCron? }`, the third parameter. `sweepLostRuns` and `sendReminders` run on the expression named. If that is the nightly `0 4 * * *`, the prunes and the sweep share the key rather than one pair replacing the other.
- kit-tools `plugins/internal/plugin-lib.mjs`: `kitCronsIn` also reads the `sweepCron` an app passes in `apps/web/src/kit.ts` (a string literal, or a `const` in the same file; `sweepCronsIn`). A plugin removal or upgrade then keeps that expression in the tomls, as it keeps the kit's own.
- Docs: `docs/CONCEPTS.md` (scheduled work) and kit-agents' README.

## How to apply

- To keep the hourly sweep: nothing.
- To sweep more often (a lost run settled, or an approver reminded, sooner): pass `{ sweepCron: '*/10 * * * *' }` as the third argument where `src/kit.ts` builds the agents unit, preferably through a named `const`. In both tomls' `[triggers] crons`, put the expression in place of `16 * * * *`. A sub-hourly trigger keeps the database compute awake.
- An app that already made this edit to kit-agents: take the kit's files at the upgrade. They are the same text.

## Conflicts to expect

None for an app that made the same edit.

## Verify

- `pnpm test config packages/kit-agents/tests/config/agents-unit-sweep-cron.test.ts packages/kit-tools/tests/config/kit-crons.test.ts` passes.
- `pnpm gate` passes.
