---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:upgrade` now refuses to carry an app on kit 0.x to 1.0.0 or later, and the session update notice offers such an app only the newest 0.x release.

- Kit 1.0.0 will not be an upgrade for an app on 0.x: such an app replants onto it (a fresh tree of that release, with the app's own code carried over). Nothing changes until 1.0.0 is released.
- With no `--to`, `kit:upgrade` aims a 0.x app at the newest 0.x release and says that 1.0 is reached by replanting. `--to 1.0.0` (or a later release, or a branch past it) is refused, `--force` included, and the refusal names the newest 0.x release to take instead.
- The SessionStart update check no longer suggests `/rf-upgrade` for 1.0.0 or later. It announces later 0.x releases as before, and mentions once that 1.0 exists and is a replant.
- `pnpm kit:release` (kit repository only) knows `replant: true` as a porting-note field that only 1.0.0 may carry.

## How to apply

1. Nothing to do by hand: the change is in `scripts/upgrade.mjs`, `scripts/kit-update-check.mjs` and `scripts/lib/`, which the upgrade ports.

## Conflicts to expect

None, unless the app edited the upgrader's scripts.

## Verify

1. `pnpm kit:upgrade` plans as before and reports `Already on` or the next 0.x release.
