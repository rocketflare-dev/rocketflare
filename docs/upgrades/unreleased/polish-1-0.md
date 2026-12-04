---
breaking: false
migrations: []
areas: [api, docs, scripts]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-testkit/./fixtures/test-app#provideTestApp
    change: compatible
---

## What changed

Seven fixes before 1.0.0, to the test kit and the commands that write a checkout.

- **A plugin's test may import the plugin's own entry first.** `@/plugins/api/peers` no longer
  imports the unit list (and through it the server barrel): it reads the assembled app
  (`units/app-units.ts`). A plugin test that imports its plugin's server entry before anything
  else (`import analyticsServer from '../..'`) used to meet the barrel half-built and fail with
  `UnitListError`; on CI's fresh runner the larger files ran first and hid it, and a local run
  that had once failed it ran it first and broke every later file in that worker. The shared
  test projects (`api`, `api-fixtures`, `config`) now load the app first
  (`apps/web/tests/shared-setup.ts`), and `provideTestApp(loader, { wanted })` lets an isolated
  file have the app loaded when it reads one of those readers. No test needs an added import.
- **Tests that read the brand read `@/brand`**, not the kit's literals: an app whose `brand.ts`
  says another name and tagline keeps them green. The kit's own values stay pinned in kit-only.
- **`pnpm plugin upgrade <id>` on the app's own tree plugin** (recorded `appOwned`, no source
  repository, `.`, or the app's own remote) says so and names the ways on (edit it in place, or
  `pnpm plugin convert <id>`), exit 0, instead of "no reachable source" (exit 3) or a clone of the
  app itself. `list` shows its source as "this app's own"; `remove`'s plan says only git history
  keeps it.
- **`pnpm plugin check <id>`** shows that plugin's findings and exits on them alone; collisions with
  other plugins stay in scope for both, and a last line counts the other plugins' findings.
  `--json` adds `scope`. With no id, unchanged.
- **`--accept-changed=<entry>#<name>[,…]`** names each changed member it accepts. The refusal prints
  the exact flag to copy; a bare `--accept-changed` is refused with that flag; a named member that
  did not change is warned about and accepts nothing.
- **One command writes a checkout at a time.** `plugin add|upgrade|remove|convert` with `--apply`,
  `kit:upgrade --apply`, `kit:own --apply` and the rename take `.upgrade/tree.lock`; a second
  refuses naming the first, a stale lock (its pid gone) is taken over with a line saying so. Plans
  take none.

Fixed at 1.0.0: `check <id>`'s scope and exit code, the `--accept-changed=<entry>#<name>` form,
the lock's place and refusal, and `upgrade`'s exit 0 for the app's own plugin.

## How to apply

- Take the kit's packages (`kit:upgrade` replaces them) and `apps/web/tests/shared-setup.ts`,
  `apps/web/tests/test-app.ts`, `apps/web/vitest.config.ts` (the shared projects' `setupFiles` end
  with `./tests/shared-setup.ts`; `tests/config/shared-setup.ts` is deleted).
- A copy's own test that added `import '@/plugins/api/peers'` (or `@/plugins/server`) first only
  to load the barrel: delete the line.
- A copy's own test pinning the kit's brand text ('Rocketflare', its tagline, `rocketflare.dev`
  accounts): read `BRAND` from `@/brand` instead.
- A script or note that runs `pnpm plugin add|upgrade --accept-changed`: name the members, as the
  refusal prints them.

## Conflicts to expect

- `apps/web/vitest.config.ts` → the shared projects' `setupFiles` → keep the copy's own entries,
  add the kit's.
- `apps/web/tests/test-app.ts` → `provideTestApp` takes a second argument → take the kit's lines.

## Verify

- `pnpm test config packages/kit-tools/tests/config/tree-lock.test.ts` passes.
- `pnpm test config apps/web/tests/config/plugin-api-load-order.test.ts` passes.
- `pnpm gate` passes.
