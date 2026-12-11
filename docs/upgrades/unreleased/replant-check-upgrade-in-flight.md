---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant check` judges a 0.x copy's leftover upgrade plans correctly.

- A plan for the release `main` is already on is the hop `main` landed. It no longer counts as an upgrade in flight. Before, only plans below that release were skipped, so a copy whose last 0.x upgrade had never been marked continued was refused.
- An unfinished upgrade while another branch is checked out (an upgrade PR not merged into `main`) is a note, not a refusal. The replant reads `main` and leaves that branch out. The note says how to keep it (finish it and merge it into `main` first) or abandon it.
- The refusal and the note now name how to abandon: delete the `.upgrade/work/<release>` folders, which are the upgrader's git-ignored scratch.

## How to apply

- Nothing to do. The change is in the replant tooling (`scripts/replant/`), run from the kit's checkout.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-check.test.ts` passes.
