---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's documents now say where deferred work went: nothing waits for a 1.1, the 0.x line takes security fixes only, and the public-name counts point at the ledger.

- `docs/CONCEPTS.md` §13.8: the `0.52` maintenance line, cut from tag 0.52.4, takes security fixes only until every copy is replanted.
- `docs/CONCEPTS.md` §13: a `requires` skip for package tests and a folder or file eject are not planned (they were "planned for 1.1").
- `docs/KIT-API.md`: the counts table describes the narrowing on the layout before the packages; the release's counts are the ledger's (`docs/ledger/<package>.json`, rows with `tier: public`).

## How to apply

- Take the kit's documents. An app's own text that promised a "1.1" feature from the list above: reword it.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs --quiet` exits 0.
