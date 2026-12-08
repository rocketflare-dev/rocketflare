---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant tooling closes the gaps a real 0.51.4 replant reported, and `plugin check` stops warning on an app-owned plugin package's `@rocketflare/shared` imports.

- `replant inventory` reads the app's `main` (`--main <branch>`, as `check` and `plant` take it), whatever branch the app checkout has out; its report notes when it read the branch through git.
- `replant next --id` on an item set aside (`--deferred`) or waiting on the owner (`--owner`) takes it back for good: the next load no longer replays the aside commit, so `done --batch` closes it.
- A single `replant done` takes `--files <path>` (repeatable), as a batch decision's `"files"`: a change that landed outside the item's paths closes without a one-decision batch file.
- `replant done` attributes more failing runs to the open item that causes them: an error vitest prints once under many test files, a module or package Node cannot find from a file an open item holds, and a `NavSourceError` at UI preload naming a unit whose files an open item holds.
- A `replant done` test refusal reads through a pipe: the failed runs (failing files capped at 20, their distinct errors, the tail) on stdout, the verdict alone and last on stderr, and the runs' whole output in `.upgrade/replant-<version>/done-tests.log`.
- `replant plugins` opens the item `plugins:install` while the carried packages are not installed: `pnpm install`, the lock committed by its close, then `plugins --check`.
- `replant db-check` takes the worktree before the migration (`db-check <worktree> apps/web/migrations/<n>_replant.sql`), the form `next` prints.
- A `replant done` test refusal whose run names `pnpm plugin export` says that a kit import the change added is not in the package's `uses` yet.
- A `plugin-convert-left` self-path hint follows a target that moved into the package with the plugin, instead of pointing back at the 0.x tree.
- `replant finish`'s hand-over names `DROP ROLE <app>_app` for a server where `rocketflare_app` already existed; the skill's `loop.md` lists the 1.0 behaviour a 0.x test or unit runs into.
- `pnpm plugin check` no longer warns (`api-outside`) on an app-owned plugin package's imports of `@rocketflare/shared/*`, where helpers the app's own plugins share live (`packages/shared/src/<name>/`); a published plugin's still warn, and `@/` and `@testkit/` imports still warn for both.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there, and `plugin check` changes on its own.
- An app-owned plugin package that keeps helpers it shares with the app's other plugins under `packages/shared/src/plugins/` moves them to a folder of the app's own, `packages/shared/src/<name>/`.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-inventory.test.ts apps/web/tests/kit-only/replant-loop.test.ts` passes.
- `pnpm plugin check` shows no `api-outside` warning for an app-owned package's `@rocketflare/shared` imports.
