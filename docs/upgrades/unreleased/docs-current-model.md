---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's documents now describe the upgrade as it works since 1.6 and invite an app to send a kit bug or a missing seam back to the kit as an issue or a pull request.

- `docs/ADAPTING.md` §0 and `rf-setup`: the kit is not the app's git upstream, and improvements flow back by issue or pull request; the release that ships the seam carries a `take-kit` step that retires the app's edit.
- `KIT.md`, `docs/CONCEPTS.md` §13.3 and `docs/ADAPTING.md`: a kit bug or a missing seam is worth an issue or a pull request to the kit; a changed kit guidance file is merged three ways, or offered as a suggestion on conflict; a package conflict is written with git's markers.
- `docs/THREAT-MODEL.md`: an upgrade merges the kit's changes into an edited threat model, or offers them as a suggestion on conflict.
- `docs/CONCEPTS.md` §13 "Known gaps": the replant has run on real apps.

## How to apply

- Nothing to do: the changes are to the kit's documents, which the upgrade replaces or merges. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
