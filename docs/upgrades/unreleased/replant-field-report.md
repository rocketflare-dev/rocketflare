---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant tooling closes the gaps a real 0.51.4 replant reported (issue #375).

- `replant inventory` reads the app's `main` (`--main <branch>`, as `check` and `plant` take it), whatever branch the app checkout has out; its report notes when it read the branch through git.
- `replant next --id` on an item set aside (`--deferred`) or waiting on the owner (`--owner`) takes it back for good: the next load no longer replays the aside commit, so `done --batch` closes it.
- A single `replant done` takes `--files <path>` (repeatable), as a batch decision's `"files"`: a change that landed outside the item's paths closes without a one-decision batch file.
- `replant done` attributes more failing runs to the open item that causes them: an error vitest prints once under many test files, a module or package Node cannot find from a file an open item holds, and a `NavSourceError` at UI preload naming a unit whose files an open item holds.
- A `replant done` test refusal reads through a pipe: the failed runs (failing files capped at 20, their distinct errors, the tail) on stdout, the verdict alone and last on stderr, and the runs' whole output in `.upgrade/replant-<version>/done-tests.log`.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-inventory.test.ts apps/web/tests/kit-only/replant-loop.test.ts` passes.
