---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A 0.x app's upgrader asked for 1.0.0 now prints the replant's runnable commands, with the app's kit repository and paths filled in, and the update check's 1.0 line names `/rf-replant` and the replant guide.

- The refusal (`packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs` and the 1.x `scripts/upgrade.mjs` it hands to): the `git clone --branch 1.0.0` of the repository the app's provenance names, `pnpm install` there, `node scripts/replant.mjs check <app>`, then `/rf-replant` in Claude Code, and the guide (`docs/REPLANT.md` in that checkout, and its GitHub URL when the repository is on GitHub). An app below 0.51.0 is first told to take the newest 0.x release with its own upgrader. No kit name is printed: everything comes from the app's provenance file.
- `updateMessage()` takes the provenance's `repo` and says the same in one line.
- `REPLANT_GUIDE` is gone; `replantGuide()`, `replantGuideLine()`, `REPLANT_FIRST_PIN` and `REPLANT_DOC` replace it.

## How to apply

- Nothing for an app made from 1.0: it has no 0.x upgrader to refuse with. A 0.x app sees the new text by asking its upgrader for `--to 1.0.0`.

## Conflicts to expect

- None: an app does not edit kit-tools' upgrade library.

## Verify

- `pnpm gate` passes.
