---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

The config checks the kit owns run from the test kit in every app (`packages/kit-testkit/checks/config/`, the always tier), and an app's exemptions move to `apps/web/src/kit-checks.ts`.

- 23 files leave `apps/web/tests/config/` for `checks/config/` (`theme-names.test.ts` is now `theme-agreement.test.ts`): global scope, Node APIs, the driver seam, the unscoped allow-list, instance checks, job payloads, tool egress and governance, wrangler parity, runtime names, units, plugins, shared imports, the module registry, the roles table, the test kit alias, the isolation contract, the test tiers, the dev server's files, the UI bundle, single copy, sources and CSP.
- Harm still fails. A check over how the kit chose to build things fails in the kit and, in an app, prints a `⚠ [kit-check] <id>: …` line instead: an import between the app's own domains past `dependsOn` or `public.ts`, what `packages/shared` imports, the single copy of React and its chunks, the UI sources, the module registry's flags, the DLQ and staging naming conventions, the roles table, and a stale entry in a list the kit owns.
- New `kit-checks.ts` keys, each entry `{ '<what>': '<why>' }`: `unscopedAllowlist` and `nodeApiExempt` (a file relative to `apps/web`), `jobPayloadAllowlist` (`<type>.<field>`), `instanceCheckGates` (`'<file>: <action> <Subject>'`), `sharedImports` (a package `packages/shared` may import), `wranglerParity` (a top-level key or `vars.<NAME>` that may differ between the tomls). A failure an app may excuse names its key; an entry nothing uses fails.
- The kit's own instance-check gates apply only where their file exists, so removing or rewriting the agents pages no longer fails the check.
- `seed-accounts`, `run-timeline` and `guidance-split` no longer pin the kit's seed entry, agent forms or the `@KIT.md` first line of `CLAUDE.md`; `bindings-registry` reads `apps/evals/tsconfig.json` only where it exists.

## How to apply

- `kit:upgrade` removes the 23 files where the app left them as shipped. A kept copy (the app edited it) runs beside the kit check: move what you changed into `kit-checks.ts` (below) or a test of your own, then delete the copy.
- If you edited `job-payloads.test.ts`'s `APP_ALLOWLIST`, `unscoped-allowlist.test.ts`'s allow-list, `instance-checks.test.ts`'s `GATES`, `node-apis.test.ts`'s exemptions, `shared-imports.test.ts`'s allowed packages or `wrangler-parity.test.ts`'s differing keys, carry each entry to the matching `kit-checks.ts` key with its reason.

## Conflicts to expect

None: the moved files are scaffold the upgrade deletes or keeps.

## Verify

- `pnpm gate --list` counts `config` under `kit checks: always`.
- `pnpm test config` passes; any `⚠ [kit-check]` line names an opinion, not a failure.
