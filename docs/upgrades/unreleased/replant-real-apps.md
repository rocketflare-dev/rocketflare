---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`docs/REPLANT.md` "Not verified yet" says what real-app replants have now proved, and what they have not.

- Two real apps have replanted (onto 1.0.0 and 1.2.0); a real app with published plugins carried as packages has not.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/doc-references.test.ts` passes in the kit repository.
