---
breaking: false
migrations: []
areas: [web]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`apps/web/package.json` lists `@rocketflare/kit-testkit` and `@rocketflare/kit-tools` under `devDependencies`: the Worker never imports either; only the tests, the local scripts (seed, agent replay, tool egress) and the build and dev commands do.

## How to apply

- Move the two `workspace:*` lines from `dependencies` to `devDependencies` in `apps/web/package.json` (the upgrade does it when you have not changed the file), then `pnpm install`.

## Conflicts to expect

`apps/web/package.json` → you added dependencies of your own → keep yours, move the two lines.

## Verify

- `pnpm gate` passes.
