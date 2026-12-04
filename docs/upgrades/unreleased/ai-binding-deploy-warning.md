---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The deploy guard (`release-check.mjs --deployable`) and `pnpm preflight` now warn when a deploy toml has no live `[ai]` binding, so a copy that committed an older `bootstrap --offline` state stops deploying without Workers AI unnoticed.

- `aiBindingWarnings(tomls)` in `packages/kit-tools/src/setup/bootstrap-lib.mjs` returns one line per toml: the block commented out line by line (`# [ai]`, exactly what an older `--offline` wrote), or no `[ai]` block at all. Each line names the toml and what to restore.
- `release-check.mjs --deployable` prints them as `::warning::` lines and still exits 0, so the deploy goes ahead and the run page shows the warning.
- `pnpm preflight` already failed step 8 on a commented-out block; that failure now names the toml. A toml with no `[ai]` block at all gets a warning under step 8.

## How to apply

- Take `packages/kit-tools/src/setup/bootstrap-lib.mjs`, `packages/kit-tools/bin/release-check.mjs` and `packages/kit-tools/bin/bootstrap.mjs`.
- Then run `pnpm preflight`. If it reports `[ai]` commented out of a toml, run `pnpm bootstrap --online` (or `--offline`, to keep local dev offline through `DEV_WORKERS_AI=off` in `.dev.vars`): either restores the block in both tomls. Commit the restored tomls, so the next deploy has Workers AI again.
- A copy that removed `[ai]` on purpose for zero spend keeps the warning: it is a warning, never a failure.

## Conflicts to expect

None.

## Verify

- `pnpm preflight` shows no `[ai]` warning under step 8.
- `node packages/kit-tools/bin/release-check.mjs --deployable` prints no `::warning::` line about `[ai]`.
