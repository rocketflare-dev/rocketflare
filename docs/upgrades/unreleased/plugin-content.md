---
breaking: false
migrations: []
areas: [config, docs, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin can declare which of its files are content, such as a user guide, and CI then treats a pull request of only those as it treats documents.

- `content` in a plugin's `plugin.json` lists paths in `docs/<id>/`, `apps/web/src/host/<id>/` and `apps/web/public/<id>/`. Only Markdown, JSON and pictures there count.
- Such a pull request runs the plugin's own tests in the app, the tests that import or read the content, and every other gate step. The merge to `main` runs every test.
- `pnpm gate --changed` picks the same tests for a change to content.

## How to apply

- Nothing by hand. An installed plugin takes part once its release declares `content`.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` passes.
- `pnpm gate` passes.
