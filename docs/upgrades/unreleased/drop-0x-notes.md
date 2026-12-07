---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit no longer ships the 0.x porting notes or the roll-ups, which now live only on the `0.52` branch, and `docs/POSITIONING.md` is kit-only, so a copy never receives it.

- `docs/upgrades/` holds the 1.x notes only; `docs/upgrades/README.md` and `CHANGELOG.md` point at the `0.52` branch for the 0.x ones.
- The kit's guidance, `/rf-how-do-i`, `/rf-design` and the `how-do-i` eval no longer cite `docs/POSITIONING.md`.

## How to apply

- Nothing is required: an app born from 1.0.0 never had either.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
