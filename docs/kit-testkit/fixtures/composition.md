# `@rocketflare/kit-testkit/fixtures/composition`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/composition.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

What the app under test composes.

**Functions:** [`composedUnits`](#composedunits) · [`composes`](#composes)

## composedUnits

function.

The ids of the units the app under test composes, in its order.

```ts
async function composedUnits(): Promise<readonly string[]>
```

## composes

function.

Whether the app under test composes the unit `unitId`.

```ts
async function composes(unitId: string): Promise<boolean>
```
