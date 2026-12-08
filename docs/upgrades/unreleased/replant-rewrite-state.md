---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant rewrite` keeps its report beside the replant's state, `.upgrade/replant-<version>/`, on any release, so `next` takes in its writes as the item `phase:rewrite`.

- The rewriter finds the replant's state as every other step does (`loadWorktreeState`) and refuses a worktree that has none.
- Its report and its record of earlier runs are `rewrite.json` beside that state, where `next` reads them, not `.upgrade/replant-1.0.0/`.
- Without `--from` it reads the copy at the recorded branch point, not at the tip of `main`.
- Once the rewrite has run, `rewrite --also <file>` writes the files it names and no other, and changes only their rows of the report. With `--from <ref>` it resolves their imports at that commit and still carries nothing else from it.
- `rewrite --also` on an own file at its 1.0 place rewrites it from the worktree. It used to write nothing while the plan said `rewrite`.
- A file `--also` names is read where it sits now: an import that names a file in the worktree is left alone with no item, and one a patch added resolves as the copy wrote it, from where the copy had the file. Running it again changes nothing.
- A new item kind, `not-carried`: with `--from`, an import of an own file that commit added is pointed at the file's 1.0 place, and the item names both paths, because the run does not carry that file. The item keeps its id on a later run while the file is still missing, with or without `--from`.
- An import of an own file goes where the file is on the branch now (the report's row, then the branch's renames), not where the rewriter would place it today.
- An `--also` run prints the files it named, not every file an earlier run carried.
- `CONTRIBUTING.md` says where the report is and which commit it reads.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-rewrite.test.ts` passes in the kit repository.
- `pnpm gate` passes.
