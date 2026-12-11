---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's plugins step asks for a `--plugin-source` clone only when a plugin was installed from a plugin repository.

- `next` used to print `plugins --plugin-source '<clone>'` for every app, including an app whose only plugin is the kit's. It now reads the inventory. With no published plugin it runs the step without a clone and says so. With published plugins it gives one `--plugin-source <clone of …>` for each and names them.

## How to apply

- Nothing to do in an app. The replant tooling lives in the kit repository.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes in the kit repository.
