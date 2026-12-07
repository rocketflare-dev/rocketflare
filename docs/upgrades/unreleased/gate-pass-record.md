---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A full `pnpm gate` that passes records the exact tree it ran on in `.test-results/gate-passed.json`, so a runner about to gate the same tree again can skip it.

- The key is the git tree of the working tree as it is (HEAD plus staged, unstaged and untracked files that are not ignored), with the Node version, `TEST_KIT_PACKAGES`, the test target and the suite driver. A commit keeps it; any edit drops it.
- Only the full gate writes it (every step, no `--changed`, `--failed` or `TEST_FILES_FROM`); a full gate that fails deletes it. No record is written when the tree changed while the gate ran or `node_modules` is not the lockfile's install.
- The logic: `packages/kit-tools/src/gate/gate-record.mjs`. Nothing in an app reads the record yet.

## How to apply

- Nothing to do: `.test-results/` is already git-ignored. Add it to the root `.gitignore` if an earlier upgrade did not.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/gate-record.test.ts` passes (with `TEST_KIT_PACKAGES=kit-tools` in an app).
- After a full `pnpm gate` passes, it prints `· recorded: passed on tree <sha>` and `.test-results/gate-passed.json` exists.
