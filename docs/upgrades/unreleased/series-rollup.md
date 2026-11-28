---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A roll-up note, `docs/upgrades/rollups/0.47-0.49.md`, takes a copy from 0.46.1 to 0.49.0 in one document: the order, the breaking step, the one decision and what waits for configuration.

- `docs/upgrades/rollups/0.47-0.49.md` orders the 0.47.0, 0.48.0 and 0.49.0 notes for a copy that jumps all three; each note stays the authority for its own file list.
- `docs/upgrades/README.md` ("Roll-ups") and `CHANGELOG.md` link roll-ups; a roll-up covers a series and is written by the kit, never by an app.

## How to apply

- A copy on 0.46.1 that moves straight to 0.49.0 follows `docs/upgrades/rollups/0.47-0.49.md` top to bottom instead of reading the three notes in turn.
- A copy already on 0.48.0 has nothing to do for the roll-up: this note is its instruction set.

## Conflicts to expect

None.

## Verify

- `docs/upgrades/rollups/0.47-0.49.md` exists in the copy after `pnpm kit:upgrade --apply`.
- `pnpm gate` passes.
