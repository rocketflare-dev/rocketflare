---
breaking: false
migrations: []
areas: [cli, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Small fixes from the 1.8 issue review: `pnpm cli` keeps the CLI's exit code and the Query devtools are opt-in.

- The root `cli` script runs `pnpm --dir apps/cli exec tsx src/cli.ts`, so a script calling `pnpm cli` sees 2 (not logged in) and 3 (forbidden) instead of 1 for every failure.
- The TanStack Query devtools are off in development unless `VITE_QUERY_DEVTOOLS=on` is in `apps/web/.env.local` (they were on unless it said `off`).

## How to apply

- Make the root `package.json` `cli` script `pnpm --dir apps/cli exec tsx src/cli.ts`. <!-- applies: always; done: package.json "cli": "pnpm --dir apps/cli exec tsx src/cli\.ts" -->

- In `apps/web/src/ui/App.tsx`, show the Query devtools only when `import.meta.env.VITE_QUERY_DEVTOOLS === 'on'`. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx VITE_QUERY_DEVTOOLS === 'on' -->
- The Query devtools no longer show in `pnpm dev` by default: put `VITE_QUERY_DEVTOOLS=on` in `apps/web/.env.local` to keep them. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- With no login, `pnpm cli whoami; echo $?` prints 2.
- `pnpm gate` passes.
