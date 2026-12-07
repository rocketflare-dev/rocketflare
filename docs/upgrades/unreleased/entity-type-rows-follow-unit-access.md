---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A registered knowledge entity type's table is searched, resolved and labelled for a reader only while that reader may open the unit that registered the type (`AccessScope.domains`: the access mode, their grants and the kill switch).

- For a unit closed to the reader: `lookup_facts` and the `search_knowledge` facts block resolve none of its rows, a row's label falls back to its id, the entity card of a row answers 404, a staging entity of the type is not `promotable`, and the Promote picker and `/promote` answer 400 `entity_type_not_promotable`.
- One rule decides it, kit-internal: `openEntityTypes(units, reader)` in kit-ai's facts registry.

## How to apply

- Take the kit's `packages/kit-ai` (it arrives with the kit upgrade).
- Nothing in the app: a unit's registration is unchanged.

## Conflicts to expect

- None.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test api packages/kit-ai/tests/api/security/entity-type-rows-follow-unit-access.test.ts` passes.
