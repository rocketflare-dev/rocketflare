# `@rocketflare/kit-sdk/units`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/units.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`ctx.units` as a unit reads it.

**Functions:** [`extensions`](#extensions) · [`extensionSources`](#extensionsources) · [`lazyHandler`](#lazyhandler)

**Types:** [`AsyncExportName`](#asyncexportname)

## AsyncExportName

type. Declared in `packages/kit-core/src/units/lazy-handler.ts`.

The names of `M`'s exports that are functions returning a promise.

```ts
type AsyncExportName<M> = { // biome-ignore lint/suspicious/noExplicitAny: any parameter list; the export keeps its own type. [K in keyof M]: M[K] extends (...args: any[]) => Promise<unknown> ? K : never }[keyof M] & string
```

## extensions

function.

Everything every unit contributed under one `extensions` key, in unit order.

```ts
function extensions(ctx: Pick<PluginContext, 'units'>, key: string): readonly unknown[]
```

## extensionSources

function.

Which units contributed under a key.

```ts
function extensionSources( ctx: Pick<PluginContext, 'units'>, key: string ): readonly string[]
```

## lazyHandler

function. Declared in `packages/kit-core/src/units/lazy-handler.ts`.

`load()`'s export `name`, loaded on the first call.

```ts
function lazyHandler<M, K extends AsyncExportName<M>>( load: () => Promise<M>, name: K ): M[K]
```
