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
- `queueEmail` (`@rocketflare/kit-sdk/email`) no longer tells a caller to pass a transaction's handle: it enqueues at once, so it is called after the cause's transaction commits.
- Before the rename, a fresh copy's gate accepts the design `/rf-design` writes in `docs/design/` (and the app's own `docs/app/` and `.claude/rules/app/`), so `/rf-start`'s design commit no longer fails the kit's manifest coverage test; `/rf-start` says to add nothing else before the rename.
- The rename's row (k), shown when `.rocketflare.json` records no kit commit, says `kit:upgrade` then merges from the `kit.version` release tag (right for a copy cloned at that release) instead of saying it cannot tell where the copy started.
- The TanStack Query devtools are off in development unless `VITE_QUERY_DEVTOOLS=on` is in `apps/web/.env.local` (they were on unless it said `off`).

## How to apply

- Make the root `package.json` `cli` script `pnpm --dir apps/cli exec tsx src/cli.ts`. <!-- applies: always; done: package.json "cli": "pnpm --dir apps/cli exec tsx src/cli\.ts" -->
- In `apps/web/src/ui/App.tsx`, show the Query devtools only when `import.meta.env.VITE_QUERY_DEVTOOLS === 'on'`. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx VITE_QUERY_DEVTOOLS === 'on' -->
- Move each `queueEmail(…)` call that passes a transaction's handle (`{ ...ctx, db: tx }`) after that transaction commits, on `ctx.db`: inside the transaction the job can run before the row is visible, and the email is dropped. <!-- applies: grep apps/web/src/** queueEmail\(\s*\{\s*\.\.\.\w+,\s*db: -->
- The Query devtools no longer show in `pnpm dev` by default: put `VITE_QUERY_DEVTOOLS=on` in `apps/web/.env.local` to keep them. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- With no login, `pnpm cli whoami; echo $?` prints 2.
- `pnpm gate` passes.
