---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A domain may run a cron more often than hourly. The gate warns that it can cost money instead of failing.

- `apps/web/tests/config/units.test.ts` failed a domain whose cron fires more often than hourly (a plugin's only warned). A domain that polls every few minutes, such as a mailbox pickup, now passes the same way a plugin does, with a warning.
- The warning, shared with `pnpm plugin check`, says why it costs money: each trigger is a Worker invocation, and one that touches Postgres keeps a deployed Neon compute awake, so it is billed around the clock. Its fix line says the cron is allowed when the work needs it (say why in the unit's README); otherwise run it hourly at a fixed minute.
- `docs/CONCEPTS.md` §20 says the same. A domain's cron must still be an expression both tomls trigger.

## How to apply

- `apps/web/tests/config/units.test.ts` is the app's copy. Take the release's `it('may run crons more often than hourly, with a warning that it costs money', …)` in place of `it('run their crons hourly at most, …')`. An app that already relaxed this test the same way keeps its version.
- Nothing else: the warning text is in `packages/kit-tools`, which the upgrade replaces.

## Conflicts to expect

- `units.test.ts`, if the app edited that test: keep the app's other edits and take the new body.

## Verify

- `pnpm test config apps/web/tests/config/units.test.ts` passes, and a sub-hourly domain cron prints `[units] … can cost money`.
