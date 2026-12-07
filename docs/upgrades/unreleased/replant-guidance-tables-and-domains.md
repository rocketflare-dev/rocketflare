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
- **Two tables under one heading.** `withTableSeparators` now places each own row in its table in the copy's text. `renderAppFile` breaks a run of rows where the table changes, and puts back a table's header and separator rows above the app's rows when the header was the kit's. Rows of two tables used to be joined into one table with neither header.
- **Domains.** The rename had put the app's domain where the kit's prose named the kit's own ("updating rocketflare.dev's changelog"), but the kit's releases are read with the kit's domain. Such files read as edited, and their blocks as "resembling kit text" for the app to settle. The inventory's comparison (`comparePairs`, now with `via: 'domain'`) and the guidance split now treat the app's domain and the kit's (`compareDomains`) as one. A file or block differing only there is the kit's.
- **The exact swap, in markdown only.** The comparison folds only the domain itself, keeping a host's labels: `app.rocketflare.dev` and `app.acme.example` are one, `app.rocketflare.dev` and `crm.acme.example` are not. An earlier fold made any host under the domain one, so a kit code file where the app had changed `app.acme.example` to `admin.acme.example` was classed identical and the edit was lost, and an app guidance line naming its own host was read as the kit's. The inventory folds only in a markdown file (`.md`, `.mdx`): a host in a code file is configuration, never folded.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-sort.test.ts apps/web/tests/kit-only/replant-inventory.test.ts` passes.
