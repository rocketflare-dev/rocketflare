---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: [example-feature]
requires_surfaces: []
manual: true
---

## What changed

The UI assembly now merges the query families: `queryKeys` in `ui/lib/query-keys.ts` is the kit's alone, and `kitUi.queryKeys` holds the kit's, the app's own and every unit's, refusing a root declared twice.

- `packages/kit-ui/src/api/query-keys.ts` imports nothing of the app's. Its `queryKeys` is a frozen plain object of the kit's families (no Proxy), `KitQueryKeys` is its type, and every key array is unchanged.
- New `packages/kit-ui/src/api/query-key-merge.ts`: `mergeQueryKeys`, `QueryKeyRootCollisionError`, and the types `QueryFamilies`, `AppQueryKeys`, `UnitQueryKeys`, `MergedQueryKeys`. `createKitUi` calls the merge once, when it is called: the kit's families, then the app's own (the new `queryKeys` option), then each unit's in unit order. A root that two of them declare stops the app at start with an error naming both. Before, nothing refused it: a kit family won over a unit's, and a later unit silently replaced an earlier one's family.
- `createKitUi({ queryKeys })` takes the app's own families. Their roots need no `<id>:` prefix; a kit root among them is a compile error (and refused at start).
- `kitUi.queryKeys` is typed from what each unit declares (`DeclaredBy`), so a family nobody declares does not compile. `units/ui.ts` types `uiUnits` as each unit was installed (`AppUiUnit`), and `defineDomainUi` keeps a domain's `queryKeys` type, which it used to erase.
- `KitUiUnit` has an optional `queryKeys`, `KitUiInput` and `KitUi` take the families' type as a second parameter, and `testKitUi` (`@testkit/integration`) merges a test's units' families the same way.
- `@/plugins/api/ui-wiring` exports `defineDomainUi` in sorted order: the cycle that forced it first is gone, because no module the wiring loads reads a unit list.
- No published name changed. A plugin's and a domain's hooks read their own keys objects, as before. Rationale: `docs/CONCEPTS.md` §7.

## How to apply

- Take the kit's `packages/kit-ui/src/api/query-key-merge.ts`, `ui/lib/query-keys.ts`, `ui/lib/kit-ui.tsx`, `units/ui.ts`, `plugins/api/domain.ts`, `plugins/api/ui-wiring.ts`, `plugins/types.ts` and `packages/kit-testkit/src/kit-ui.ts`.
- A copy that added families of its own to `CORE_QUERY_KEYS` moves them, roots unchanged, to a new `apps/web/src/ui/query-keys.ts` (`export const appQueryKeys = { … } as const`) and passes them in `apps/web/src/ui/kit.ts`: `createKitUi({ …, queryKeys: appQueryKeys })`. Its hooks import that file instead of reading them from `queryKeys`. A family that belongs to one of the copy's domains moves to that domain's `ui/query-keys.ts` and its `defineDomainUi({ queryKeys })` instead.
- Code of the copy's that read a unit's family through `queryKeys` (`queryKeys['my-domain:things']`) reads the unit's own keys object, or `kitUi.queryKeys`.
- A copy test that walked `queryKeys` for every root (as `websocket-provider.test.tsx` did) walks `kitUi.queryKeys`.
- Take the kit's `packages/kit-ui/tests/ui/query-keys-golden.test.ts`, `query-keys-realtime.test.tsx`, `query-keys-types.test.ts`, `query-keys-collisions.test.ts`, `ui-entry-load-order.test.ts`, `helpers/query-key-golden.ts` and `helpers/realtime-nudge.tsx`, and the example domains' and plugin's `query-keys` tests if the copy kept them.
- Run `pnpm kit:boundaries --update` (four lines go) if the copy keeps it.

## Conflicts to expect

- `packages/kit-ui/src/api/query-keys.ts` → the copy's own families beside the kit's → move them to `ui/query-keys.ts` as above, then take the kit's file.
- `apps/web/src/ui/kit.ts` → the copy's assembly → keep it, and add `queryKeys: appQueryKeys` if the copy has families of its own.
- `apps/web/src/units/ui.ts` → the copy's edits to the join → keep them inside the kit's `liveList`, and keep the `as readonly AppUiUnit[]`.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/query-keys-golden.test.ts packages/kit-ui/tests/ui/query-keys-realtime.test.tsx packages/kit-ui/tests/ui/query-keys-collisions.test.ts packages/kit-ui/tests/ui/websocket-provider.test.tsx` passes.
- `pnpm typecheck` passes, `packages/kit-ui/tests/ui/query-keys-types.test.ts` included.
- `pnpm dev`: a page's list still refreshes on its realtime nudge (start a run and watch the runs list) with no reload.
- `pnpm gate` passes.
