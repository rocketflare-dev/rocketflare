---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A domain can lend UI to other domains through a UI door, `apps/web/src/<id>/ui/public.ts(x)`, which another domain's pages import along a `dependsOn` edge.

- The boundary check (`packages/kit-tools/src/plugins/internal/units.mjs`) accepts an import of `@/<owner>/ui/public` from a file under the importing domain's own `ui/` folder, or a test, when its `dependsOn` lists the owner. Without the edge it is `undeclared-dependency`, as for the server door.
- The same import from the server half (`server/`, `index.ts`, `public.ts`, `db/`) fails as `ui-door-from-server`. An import deeper into the owner's `ui/` is still `internal-import`.
- `isDomainUiDoor(target, id)` is exported beside `isDomainPublicEntry`.
- CONCEPTS §20 and `KIT.md` say so. A plugin's equivalent stays `@/plugins/<id>/ui`.

## How to apply

- Nothing to do for the kit's part: the check is in `packages/kit-tools`, which the upgrade merges, and `KIT.md` is replaced.
- A component that several domains use (copied into each, or kept in a folder outside the units) moves to the domain that owns it, is re-exported from that domain's `ui/public.ts(x)`, and each other domain lists the owner in `dependsOn` and imports `@/<owner>/ui/public`.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/units-lib.test.ts` passes.
- `pnpm test config apps/web/tests/config/units.test.ts` passes.
