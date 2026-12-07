---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's item for a lint or format tool whose 1.0 range sits below the app's floor now says to pin the version the app ran, and its `done` lints the whole tree.

- The item used to say "raise it to `^2.6.6`". With a caret, `pnpm install` took the newest patch (2.6.10). Under that version an app suppression became unused in a file no item held, because `done` linted only the changed files.
- `scripts/replant/carry-config.mjs` reads the version the app's 0.x `pnpm-lock.yaml` resolved (`lockedVersions`). The item now advises `~x.y.z`, or exactly `x.y.z`. Without a lockfile, it uses the app's floor. A lockfile with CRLF line ends (a Windows checkout) is read too; it used to read as empty.
- `scripts/replant/next-done.mjs` (`lintPaths`): closing such an item, alone or in a batch, runs Biome over the whole tree with the gate's flags.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
