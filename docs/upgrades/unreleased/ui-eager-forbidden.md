---
breaking: false
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./design/ui-build-report#uiBuildReport
    change: compatible
---

## What changed

The UI bundle check now looks for a forbidden heavy library in every file `index.html` loads, the `vendor` chunk included, and an app can add its own libraries with `uiBuildReport({ eagerForbidden })`.

- `check-ui-bundle.mjs` scanned only the entry chunk for `recharts`, `drizzle-cube` and `react-markdown`, but `vite.config.ts` puts every start-up `node_modules` module in the `vendor` chunk, so a static import of one passed. Every start-up JavaScript file is now checked, by name in its source or by a module under `node_modules/<name>/` in the build report.
- `uiBuildReport({ eagerForbidden: string[] })` adds package names to the kit's list. The build report carries them, and they are chunk discipline like the kit's own: a `⚠` line in an app, a failure in the kit repository.
- A hit outside the entry reads `the start-up chunk <file> carries <name>`.

## How to apply

- Run `pnpm build`. If it now warns `the start-up chunk vendor-….js carries <name>`, the library was already loading at start: move its import behind a lazy page. <!-- applies: always -->
- An app whose heavy libraries must stay out of start-up can list them in `uiBuildReport({ eagerForbidden: [...] })` in `apps/web/vite.config.ts`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm build` prints `✔ ui bundle: … chunk discipline holds`.
- `pnpm gate` passes.
