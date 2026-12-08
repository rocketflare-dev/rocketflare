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
- `CONTRIBUTING.md` says where the report is and which commit it reads.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-rewrite.test.ts` passes in the kit repository.
- `pnpm gate` passes.
