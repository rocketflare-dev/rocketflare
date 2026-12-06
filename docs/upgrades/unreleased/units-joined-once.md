---
breaking: true
migrations: []
areas: [api, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-testkit/./fixtures/test-app#testApp
    change: breaking
  - row: kit-testkit/./fixtures/test-app#loadTestApp
    change: breaking
  - row: kit-testkit/./fixtures/test-app#provideTestApp
    change: breaking
---

## What changed

The app joins its unit list once, when `src/kit.ts` loads, instead of on every read: nothing a plugin or a domain imports reaches back for the app's assembly any more, so the import cycle the live list guarded against is gone.

- `kit.units` is a plain array; `apps/web/src/units/live-list.ts` and `apps/web/src/units/app-units.ts` (`provideApp`) are gone.
- An undefined entry in a unit list fails when the list is joined, naming the list and the position (`UnitListError`).
- The test kit's app (`testApp`, `loadTestApp`, `provideTestApp`) installs fixture plugins with `installPlugins(fixtures, { replace })`, which returns the undo, instead of exposing the live `plugins` and `domains` arrays.

## How to apply

- In `apps/web/src/kit.ts`, build `units` as `[...checkedUnits('kitUnits (src/kit.ts)', kitUnits), ...serverUnits]`, and delete the `provideApp(kit)` call and its imports.
- Delete `apps/web/src/units/live-list.ts` and `apps/web/src/units/app-units.ts`.
- A test that pushed into the test app's `plugins` or `domains`: call `installPlugins` and run the undo it returns.

## Conflicts to expect

- `apps/web/src/kit.ts` → the app edited its `units` → keep the app's lines inside the plain array.

## Verify

- `pnpm test config apps/web/tests/config/units-import-order.test.ts` passes.
