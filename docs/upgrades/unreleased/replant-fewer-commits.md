---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's item closes that change no file make no commit; a batch is one commit; `done` takes only its own files, and closes an item already committed with `--made-in`; parity compare accepts a renamed table.

- `done --nothing`, an obsolete close, a rule's close at `next` and `done --made-in` record the item in `.upgrade/replant-<version>/closed.json`. The next commit the loop makes carries it as `Replant-Item` and `Replant-Closed` trailers; `finish`'s report commit carries what is left. `status`, `next`, `done`, `refresh` and the report read the records as done, and `next --id <id> --reopen` takes one back.
- `done --batch` makes one commit for every decision that changed files, with a trailer per item; the decisions that changed nothing ride in it, or wait in `closed.json` when none changed a file.
- `done` lints, tests and commits only the item's own changed files: another open item's are left as they are. `--scope <path>` takes only the files under it.
- `done <id> --made-in <commit>` runs the item's checks on an earlier commit's files and records it citing that commit.
- The tests step closes a `test-with-edit` copy that differs from the kit's text at the pin only in formatting and import moves, at rung obsolete, with nothing planted and no commit. The edit's `--also` accepts it done.
- `parity compare` takes `--rename old=new`, or reads an explained `ALTER TABLE … RENAME TO …` beside the `--added-by` migration, and compares the renamed table as one table.

## How to apply

- Nothing to do. The change is in the replant's scripts, which run from the kit checkout. A replant branch made before keeps working: its empty commits are read as before.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts apps/web/tests/kit-only/replant-sort.test.ts apps/web/tests/kit-only/replant-database.test.ts` passes.
