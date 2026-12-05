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
  - row: kit-sdk/./plugin-types#DomainUiDefinition
    change: compatible
  - row: kit-sdk/./plugin-types#UiDomain
    change: compatible
  - row: kit-sdk/./plugin-types#UiUnit
    change: compatible
  - row: kit-sdk/./ui-wiring#DomainUiDefinition
    change: compatible
  - row: kit-sdk/./ui-wiring#UiDomain
    change: compatible
  - row: kit-sdk/./ui-wiring#UiUnit
    change: compatible
---

## What changed

A unit puts a lazily-loaded section on its own page or another unit's through `UiPlugin.sections`, rendered by the host page's `<UnitSections slot recordType recordId />` behind a guard, `Suspense` and an error boundary; the boundary check enforces the `dependsOn` edge.

- `UiPlugin.sections` (new, optional): `{ id, slot: '<host unit id>.<name>', Component: lazy(...), guard?, order? }[]`. A unit that declares none, and a page with no `<UnitSections>`, render exactly as before.
- `UnitSections` and `UnitSectionProps` (`@rocketflare/kit-sdk/ui-kit`, `@/plugins/api/ui`), `UnitSection` (`@rocketflare/kit-sdk/ui-wiring`): the host passes the slot and the record's type and id, never the record.
- `createKitUi` ANDs the unit's domain into each section's guard and stops the app at start on a malformed slot, a duplicate section id, a domain's section on a slot of a unit its UI `dependsOn` does not list, and a plugin's section on a domain's slot (`NavSourceError`), however the sections were built.
- `defineDomainUi({ dependsOn })` (new, optional): the units whose slots the domain's sections fill, a subset of its server half's `dependsOn` (the app's `tests/config/units.test.ts` holds it). `KitUiUnit` gains `kind` and `dependsOn`; a unit without `kind` is held to a plugin's rules.
- The boundary check (`sectionFindings` in `packages/kit-tools/src/plugins/internal/units.mjs`, run by `apps/web/tests/config/units.test.ts` and `pnpm plugin check`) fails a section on a slot of a unit its `dependsOn` does not list, of no unit, of a domain when the filler is a plugin, a non-literal slot, and a unit rendering a slot that is not its own; a plugin filling another plugin's slot is a warning. It reads only literals and fails what it cannot read: a `sections` value that is not an array literal (a const, a shorthand, `.concat`), a spread or a non-object entry, an entry with a spread, `UnitSections` imported under an alias or through `import * as` on a slot not its own, and `UnitSections` used other than as a JSX tag. A `sections` key is the page-slot list in a unit's UI entry (`ui/index.ts`, `ui.ts`), in a file naming `UiPlugin`/`defineDomainUi`, in an object with `routes`/`nav`/`homeLinks`/`notificationLinks`/`chatCards`, or when its list holds a `slot`.
- The examples: `example-sales` puts a section on `example-hr`'s pending leave requests (`example-hr.leave-request`).

## How to apply

- Take the kit's `packages/kit-ui/`, `packages/kit-sdk/`, `packages/kit-tools/` (sealed) and `apps/web/src/plugins/api/ui.ts`.
- A domain whose UI `sections` fill another unit's slot: add `dependsOn: ['<host id>']` to its `defineDomainUi`, matching its `defineDomain`; without it the app stops at start.
- A unit building its `sections` list in a const, a spread or a helper: write it inline as an array of object literals with literal slots.
- In an app whose `apps/web/tests/config/units.test.ts` was changed: take the kit's "claim in a UI half no edge their server half lacks" case.
- A copy that built its own record-section component for another domain's page: declare each section in the contributing unit's `defineDomainUi({ sections })` with a literal `slot`, render `<UnitSections slot="<host id>.<name>" recordType=… recordId=… />` in the host page, make sure the contributor lists the host in `dependsOn`, then delete the hand-built component.

## Conflicts to expect

- `apps/web/src/plugins/api/ui.ts` → two names added to the SDK re-export lists → take the kit's lines.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/unit-sections.test.tsx` passes.
- `pnpm test config apps/web/tests/config/units.test.ts` passes.
