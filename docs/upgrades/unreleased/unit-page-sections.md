---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: [example-hr, example-sales]
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#UiPlugin
    change: compatible
  - row: kit-sdk/./ui-wiring#UiPlugin
    change: compatible
  - row: kit-ui/./kit-ui#KitUiUnit
    change: compatible
---

## What changed

A unit puts a lazily-loaded section on its own page or another unit's through `UiPlugin.sections`, rendered by the host page's `<UnitSections slot recordType recordId />` behind a guard, `Suspense` and an error boundary; the boundary check enforces the `dependsOn` edge.

- `UiPlugin.sections` (new, optional): `{ id, slot: '<host unit id>.<name>', Component: lazy(...), guard?, order? }[]`. A unit that declares none, and a page with no `<UnitSections>`, render exactly as before.
- `UnitSections` and `UnitSectionProps` (`@rocketflare/kit-sdk/ui-kit`, `@/plugins/api/ui`), `UnitSection` (`@rocketflare/kit-sdk/ui-wiring`): the host passes the slot and the record's type and id, never the record.
- `createKitUi` ANDs the unit's domain into each section's guard and stops the app at start on a malformed slot or a duplicate section id.
- The boundary check (`sectionFindings` in `packages/kit-tools/src/plugins/internal/units.mjs`, run by `apps/web/tests/config/units.test.ts` and `pnpm plugin check`) fails a section on a slot of a unit its `dependsOn` does not list, of no unit, of a domain when the filler is a plugin, a non-literal slot, and a unit rendering a slot that is not its own; a plugin filling another plugin's slot is a warning.
- The examples: `example-sales` puts a section on `example-hr`'s pending leave requests (`example-hr.leave-request`).

## How to apply

- Take the kit's `packages/kit-ui/`, `packages/kit-sdk/`, `packages/kit-tools/` (sealed) and `apps/web/src/plugins/api/ui.ts`.
- A copy that built its own record-section component for another domain's page: declare each section in the contributing unit's `defineDomainUi({ sections })` with a literal `slot`, render `<UnitSections slot="<host id>.<name>" recordType=… recordId=… />` in the host page, make sure the contributor lists the host in `dependsOn`, then delete the hand-built component.

## Conflicts to expect

- `apps/web/src/plugins/api/ui.ts` → two names added to the SDK re-export lists → take the kit's lines.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/unit-sections.test.tsx` passes.
- `pnpm test config apps/web/tests/config/units.test.ts` passes.
