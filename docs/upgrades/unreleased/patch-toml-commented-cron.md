---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

`pnpm plugin add`, `pnpm plugin upgrade` and `pnpm provision` now write a plugin's cron even when the toml already quotes that expression in a comment, so the analytics plugin's `"15 * * * *"` reaches `[triggers]` again.

- The toml patcher read every quoted string inside `crons = [ … ]` as a value, comments included. The kit's crons comment quotes the analytics plugin's `"15 * * * *"`, so that cron was reported written and never was: the fact-table refresh never ran, and the deploy-time parity check (`REQUIRE_PROVISIONED=1`) named it missing.
- Now only quoted strings outside a comment count as already present; the same holds for `run_worker_first`.
- An app that already has the plugin installed is repaired by the next write of the declarations: `pnpm provision declarations`, `pnpm provision cloudflare <env>`, or `pnpm plugin upgrade analytics --apply` (which runs the declarations writer). An app that already has the line is unaffected.

## How to apply

Take `apps/web/scripts/provision/patch-toml.ts` (`appendToArray`). Then, in an app with the analytics plugin installed, run `pnpm provision declarations` (or add `"15 * * * *",` by hand to `[triggers] crons` in BOTH `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`), commit both tomls and deploy.

## Conflicts to expect

None expected unless you edited `appendToArray`; keep your edit and filter comment text out of the `present` set.

## Verify

`grep -cF '"15 * * * *",' apps/web/wrangler.toml apps/web/wrangler.staging.toml` prints `1` for each file in an app with analytics installed.
