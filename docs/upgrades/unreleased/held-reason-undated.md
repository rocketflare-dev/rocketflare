---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

When a held file's record has a reason but no `reasonAt`, the upgrade report no longer gives the reason a date it cannot know.

- Upgrades before 1.2.1 wrote no `reasonAt`. For such a record, the report said the reason "was written at" the release the app was on, and the lock recorded that release as `reasonAt`. It now says "written before <target> (the record has no reasonAt)", and the lock keeps no `reasonAt` until `pnpm kit:upgrade --held <path> --reason "…"` writes one.

## How to apply

- Nothing to do. The change is in `packages/kit-tools`, which the upgrade replaces.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-held.test.ts` passes.
