---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Crons are hourly at a minimum by default, and `pnpm plugin upgrade` / `remove` now take a cron the plugin stops declaring out of both tomls instead of leaving the old schedule firing beside the new one.

- `pnpm plugin check` warns (`<id>:cron:<expr>`, exit code unchanged) on a plugin cron whose minute field is anything but one value (`*`, `*/15`, `0,30`, `0-5`): each trigger that touches Postgres wakes the Neon compute.
- An app domain's sub-hourly `scheduledTasks` expression fails `tests/config/units.test.ts`, as a domain's plain cron task does.
- `plugin upgrade` removes from `[triggers] crons` in both tomls each cron the installed release declared and the new one does not; `plugin remove` removes the plugin's crons. An expression another installed plugin declares, an app domain's source names, or the kit owns (`KIT_CRONS`: `0 4 * * *`, `16 * * * *`) stays.

## How to apply

- Take `scripts/plugin.mjs`, `scripts/lib/plugin-lib.mjs` and `scripts/lib/plugin-lib.d.mts` as they are, and `apps/web/tests/config/units.test.ts` if you have not changed it.
- Check both tomls for a plugin's old cron left behind by an earlier upgrade (connectors' `*/15 * * * *`, freeagent's `*/30 * * * *`): delete it from BOTH `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml` if no installed plugin's `plugin.json` still declares it.
- Move any app domain cron that fires more often than hourly to a fixed minute (`17 * * * *`), in its `scheduledTasks` and both tomls.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/units.test.ts` passes, with no sub-hourly cron for your domains.
- `pnpm plugin check` passes; any `<id>:cron:` warning names a plugin to move to an hourly schedule in its next release.
- `[triggers] crons` in both tomls lists only the kit's and what installed plugins and domains declare, and `pnpm gate` passes.
