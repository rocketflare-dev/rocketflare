---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A later replant step no longer writes back a file that a closed decision deleted or moved.

- `rewrite --also <file> --apply` runs over every own file again. It read each one from the copy's 0.x snapshot and wrote it whenever the worktree did not have it. That brought back every file that an earlier decision had deleted or moved, untracked, and the next batch would have committed them. Now an own file that the rewrite carried before, or that a commit naming an item (`Replant-Item:`) deleted, stays gone. The plan lists it as `removed`. The `--also` file is still rewritten from the worktree.
- The guidance and tests steps write from plans of their own and follow the same rule when run again. A path that a decision deleted is judged `removed` and is never written.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-rewrite.test.ts` passes.
