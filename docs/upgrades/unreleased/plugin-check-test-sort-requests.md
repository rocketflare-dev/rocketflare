---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check`'s `test-sort` warning now counts a test as driving a plugin route only when it requests the path, so a mount path that appears as data in an engine test is no longer flagged.

- Before, any quoted `/api/<id>` or `/api/hooks/<id>` in a test file counted, so `expect(plugin.publicMounts[0][0]).toBe('/api/hooks/<id>/x')`, a test title or a comment made an engine test look like a route test, and `` `/api/<id>${path}` `` was missed.
- Now `requestedPaths` (`packages/kit-tools/src/plugins/plugin-sort.mjs`) reads the test's syntax: a path counts when it is handed to a call that is not an assertion, a test title, or a string or collection method. It may be written literally, through a constant, a template (an origin first is skipped), a `+` concatenation, a `for … of` over literals, an object constant's property or `new URL`/`new Request`.
- A UI test is sorted by what it imports alone: one that renders an engine component and stubs `fetch` for its hook's path is an engine test; one that renders a page or the routes file is a scaffold test.
- Warnings only; the exit code is unchanged.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-sort.mjs`, `packages/kit-tools/src/plugins/plugin-sort.d.mts`, `packages/kit-tools/src/plugins/internal/surface.mjs` and `packages/kit-tools/src/plugins/internal/surface.d.mts` (`parseProgram`).

## Conflicts to expect

None expected: the files are kit tooling a copy does not edit.

## Verify

`pnpm plugin check` gives no `test-sort` warning for an engine test that only asserts a mount path, and still gives one for an engine test that calls `request('/api/<id>/…')`.
