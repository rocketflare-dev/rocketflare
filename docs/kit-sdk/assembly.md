# `@rocketflare/kit-sdk/assembly`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/assembly.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Putting a plugin together.

**Functions:** [`withPages`](#withpages) · [`withRoutes`](#withroutes)

**Interfaces:** [`PluginPages`](#pluginpages) · [`PluginRoutes`](#pluginroutes)

## PluginPages

interface.

What a plugin's UI assembly attaches to its engine's UI half.

```ts
interface PluginPages
```

- `readonly routes?: readonly PluginRoute[]`
- `readonly nav?: readonly PluginNavGroup[]`
- `readonly settingsTabs?: AnyUiPlugin['settingsTabs']`
- `readonly homeLinks?: readonly QuickLink[]`
- `readonly homeCards?: readonly PluginHomeCard[]`
- `readonly header?: readonly PluginHeaderItem[]`

## PluginRoutes

interface.

What a plugin's server assembly attaches to its engine.

```ts
interface PluginRoutes<S extends SharedPlugin = SharedPlugin>
```

- `readonly mounts?: readonly (readonly [ApiPrefix<S['id']>, MountedRouter, MiddlewareHandler?])[]` — Behind the kit's auth, at `/api/<id>` or below.
- `readonly publicMounts?: readonly (readonly [ HookPrefix<S['id']>, MountedRouter, PluginPublicMountOptions?, ])[]` — No session, no key, at `/api/hooks/<id>` or below.
- `readonly outsideMounts?: readonly UnitOutsideMount[]` — At an exact path below `/api` outside the two above, each with a `reason` (a vendor's fixed webhook URL).
- `readonly extensions?: Readonly<Record<string, readonly unknown[]>>` — Added to the engine's `extensions`, key by key, after the engine's own entries.

## withPages

function.

The UI half of a plugin as installed.

```ts
function withPages<E extends UiEngine>( engine: E, pages: PagesArg ): Assembled<E, UiPlugin<E['shared']>, PageSlot>
```

## withRoutes

function.

The server half of a plugin as installed.

```ts
function withRoutes<E extends AnyServerPlugin>( engine: E, routes: RoutesArg<E['shared']> ): Assembled<E, ServerPlugin<E['shared']>, RouteSlot>
```
