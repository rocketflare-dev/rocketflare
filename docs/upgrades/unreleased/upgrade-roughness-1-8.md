---
breaking: false
migrations: []
areas: [build, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` no longer lists a porting step as to do when a clean merge already carried its change into the app's file.

- A step's condition may end `; done: <glob> <regex>`: once the tree the upgrade leaves matches, the step is done by the upgrade ("in place after the merge", `by: 'present'` in `report.json`), not a `porting-note` item.
- An `absent <glob> <regex>` step needs no `done:`: its own glob and regex are its done test, so a step that adds what the app lacked is done once a clean merge added it (1.8.0's `appBuildHeader` and `fsync=off` steps among them).

## How to apply

- Nothing is required: the upgrader that runs is the target release's, and it reads the earlier notes with the new rule.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
