---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's guidance carry now keeps an own markdown table whole. The replant also no longer reads the rename's domain swap in kit text as an app edit.

- **Tables.** The guidance split counts each table row as a block of its own and a separator row (`|---|`) as the kit's. The carry joined the app's rows with blank lines and dropped the separator, so the app's table in `docs/app/SETUP.md` came out as single rows that did not render. `renderAppFile` (`scripts/replant/guidance-lib.mjs`) now joins a run of rows into one table. It puts the separator row back under the header it followed in the copy's text (`withTableSeparators`).
- **Domains.** The rename had put the app's domain where the kit's prose named the kit's own ("updating rocketflare.dev's changelog"), but the kit's releases are read with the kit's domain. Such files read as edited, and their blocks as "resembling kit text" for the app to settle. The inventory's comparison (`comparePairs`, now with `via: 'domain'`) and the guidance split now treat the app's domain and the kit's (`compareDomains`) as one. A file or block differing only there is the kit's.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-sort.test.ts apps/web/tests/kit-only/replant-inventory.test.ts` passes.
