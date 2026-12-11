---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`docs/REPLANT.md` and the `rf-replant` skill now name the release a replant targets, not 1.0.0.

- The branch is `replant/<release>` and the report is `docs/app/replant-<release>.md`. The workbench is a checkout at the release the app replants onto, and an app's 0.x upgrader prints the replant commands when asked for any 1.x release. The section on 1.0.0 being cut again is history and stays as written.

## How to apply

- Nothing to do in an app. The replant guide and skill live in the kit repository.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/doc-references.test.ts` passes in the kit repository.
