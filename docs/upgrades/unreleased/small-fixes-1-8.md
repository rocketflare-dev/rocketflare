---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Small fixes from the 1.8 issue review: `pnpm cli` keeps the CLI's exit code.

- The root `cli` script runs `pnpm --dir apps/cli exec tsx src/cli.ts`, so a script calling `pnpm cli` sees 2 (not logged in) and 3 (forbidden) instead of 1 for every failure.

## How to apply

- Make the root `package.json` `cli` script `pnpm --dir apps/cli exec tsx src/cli.ts`. <!-- applies: always; done: package.json "cli": "pnpm --dir apps/cli exec tsx src/cli\.ts" -->

## Conflicts to expect

None.

## Verify

- With no login, `pnpm cli whoami; echo $?` prints 2.
- `pnpm gate` passes.
