---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`pnpm gate --changed` works in a checkout with neither `origin/main` nor `main` (a fresh copy whose first branch has another name): it compares against the last commit, so it checks what is not yet committed, where it used to stop and ask for a base. `--changed=HEAD` names the same base anywhere. The root `KIT.md` lists `pnpm gate --changed` as the command to run while working, and `pnpm map next` points to it in the integrate phase, and to `pnpm gate --failed` then one more full gate in the verify phase.

## How to apply

- Take `packages/kit-tools` and the root `KIT.md` as they are.

## Conflicts to expect

`KIT.md`, if the app edited its "Commands" block: keep the app's lines and add the `pnpm gate --changed` line.

## Verify

- `pnpm test --kit kit-tools packages/kit-tools/tests/config/gate-changed.test.ts` passes.
