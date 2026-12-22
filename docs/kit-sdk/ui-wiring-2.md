# `@rocketflare/kit-sdk/ui-wiring`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ui-wiring.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The WIRING half of the UI kit — the only host module a plugin's `ui/index.ts` may import.

The contents are in [`@rocketflare/kit-sdk/ui-wiring`](ui-wiring.md).

## withPages

function. Declared in `packages/kit-sdk/src/assembly.ts`.

The UI half of a plugin as installed.

```ts
function withPages<E extends UiEngine>( engine: E, pages: PagesArg ): Assembled<E, UiPlugin<E['shared']>, PageSlot>
```
