---
breaking: false
migrations: []
areas: [cli, ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./checks#KIT_CHECK_KEYS
    change: compatible
---

## What changed

Small fixes from the 1.8 issue review: `pnpm cli` keeps the CLI's exit code and the Query devtools are opt-in.

- The root `cli` script runs `pnpm --dir apps/cli exec tsx src/cli.ts`, so a script calling `pnpm cli` sees 2 (not logged in) and 3 (forbidden) instead of 1 for every failure.
- `queueEmail` (`@rocketflare/kit-sdk/email`) no longer tells a caller to pass a transaction's handle: it enqueues at once, so it is called after the cause's transaction commits.
- Before the rename, a fresh copy's gate accepts the design `/rf-design` writes in `docs/design/` (and the app's own `docs/app/` and `.claude/rules/app/`), so `/rf-start`'s design commit no longer fails the kit's manifest coverage test; `/rf-start` says to add nothing else before the rename.
- The rename's row (k), shown when `.rocketflare.json` records no kit commit, says `kit:upgrade` then merges from the `kit.version` release tag (right for a copy cloned at that release) instead of saying it cannot tell where the copy started.
- The `unscoped-allowlist` kit check reads every composed unit's `unscopedAllowlist`, an app domain's as well as a plugin's (`unitAllowlists` in `@rocketflare/kit-tools/checks/unscoped`); a domain's entry was ignored.
- The `shared-imports` kit check's runtime-composer rule covers a domain's contracts (`packages/shared/src/<domain>/`) as well as `src/plugins/`; in an app a finding is a warning.
- The units kit check's fix hint for a cron task names `perTenantTask` from `@rocketflare/kit-sdk/jobs`, not the retired `@/plugins/api`.
- The rename no longer rewrites `docs/design/`, the app's own design `/rf-design` writes before the rename (its links to other systems and its `design.json` kept as written).
- A membership a unit or an identity provider manages (`source = 'idp'`) says "managed outside this app" on its 409 `idp_managed` and its "Managed" badge, since any unit, a domain included, may write one with `provisionFor(…).setMembership`.
- `deploy.yml`'s production job deploys a `workflow_dispatch` at a tag (a rollback) as that tag's version, not `<tag>-<sha7>`, and runs the release-facts check for it as it does for a Release.
- The route conformance kit check ships the app's own `environmentGated` flags named under the new `routeFeatures` key of `apps/web/src/kit-checks.ts` (flag → why) beside `mcp`, so a kit route the app mounts behind its own gate is checked as deployed instead of failing 404 `feature_disabled`; an entry naming no such flag fails. A flag whose rollout leaves it off still answers 404 there, as it does deployed.
- The rename leaves any block between a `rename:off` and a `rename:on` HTML comment as it is; `docs/ADAPTING.md` §0–§1 (the copy and the rename, in the kit's names) sit in one, so a renamed copy keeps them readable.
- The rename lists, as careful row (l), every name it rewrote that looks like an outside system's (a web address on another host, a name ending in the kit's, an MCP tool prefix), for a person to put back.
- The TanStack Query devtools are off in development unless `VITE_QUERY_DEVTOOLS=on` is in `apps/web/.env.local` (they were on unless it said `off`).

## How to apply

- Make the root `package.json` `cli` script `pnpm --dir apps/cli exec tsx src/cli.ts`. <!-- applies: always; done: package.json "cli": "pnpm --dir apps/cli exec tsx src/cli\.ts" -->
- In `apps/web/src/ui/App.tsx`, show the Query devtools only when `import.meta.env.VITE_QUERY_DEVTOOLS === 'on'`. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx VITE_QUERY_DEVTOOLS === 'on' -->
- Move each `queueEmail(…)` call that passes a transaction's handle (`{ ...ctx, db: tx }`) after that transaction commits, on `ctx.db`: inside the transaction the job can run before the row is visible, and the email is dropped. <!-- applies: grep apps/web/src/** queueEmail\(\s*\{\s*\.\.\.\w+,\s*db: -->
- An app domain's own `unscopedAllowlist` now counts: a file the app allow-listed in `apps/web/src/kit-checks.ts` only because the domain's entry was ignored may move back to the domain's `defineDomain({ unscopedAllowlist })`, with its reason. <!-- applies: info -->
- In `apps/web/src/ui/pages/settings/People.tsx`, make the "Managed" badge's title "Managed outside this app: change it where it is managed". <!-- applies: edited apps/web/src/ui/pages/settings/People.tsx; done: apps/web/src/ui/pages/settings/People.tsx Managed outside this app -->
- In `.github/workflows/deploy.yml`'s production job, resolve the version of a dispatch at a tag as the tag (`elif [ "$GITHUB_REF_TYPE" = "tag" ]; then VERSION="$GITHUB_REF_NAME"` after the `release` branch of "Resolve release version"), and run "Kit release facts" on `github.event_name == 'release' || github.ref_type == 'tag'`. <!-- applies: edited .github/workflows/deploy.yml; done: .github/workflows/deploy.yml elif \[ "\$GITHUB_REF_TYPE" = "tag" \] -->
- An app that edited `packages/kit-testkit/src/conformance/routes/app-host.ts` to ship its own gated flag: take the kit's file and name the flag in `apps/web/src/kit-checks.ts` under `routeFeatures` with its reason. <!-- applies: edited packages/kit-testkit/src/conformance/routes/app-host.ts; resolve: take-kit -->
- The Query devtools no longer show in `pnpm dev` by default: put `VITE_QUERY_DEVTOOLS=on` in `apps/web/.env.local` to keep them. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- With no login, `pnpm cli whoami; echo $?` prints 2.
- `pnpm gate` passes.
