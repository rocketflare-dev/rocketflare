---
breaking: false
migrations: []
areas: [plugins, docs]
touches_surfaces: [example-feature]
requires_surfaces: []
manual: true
---

## What changed

A plugin's scaffold now puts the plugin together: `withRoutes` and `withPages` attach its routes and pages to an engine that imports neither, and `example-feature` is converted.

- `@rocketflare/kit-sdk/assembly` exports `withRoutes(engine, { mounts, publicMounts, extensions })`, and `@rocketflare/kit-sdk/ui-wiring` exports `withPages(engineUi, { routes, nav, settingsTabs, homeLinks, homeCards, header })`. `withRoutes` is also re-exported from `@/plugins/api`. Each returns the same `ServerPlugin` / `UiPlugin` the barrels list. A mount outside `/api/<id>` (public: `/api/hooks/<id>`) or an empty assembly does not compile, and is refused again at load.
- `plugin.json` gains `scaffold.assembly { server, ui, cli }`, naming the scaffold files that import both halves. `plugin add`, `remove` and `check` write and read the barrel lines from it: the server line imports `./<id>/server`, the UI line `./<id>/ui`.
- With an assembly, an engine file importing a scaffold file of its own plugin fails `plugin check` (`engine-imports-scaffold`). A plugin still on `scaffold.mounts` loads unchanged and gets one `no-assembly` warning naming the two files to create.
- `example-feature`: `api/mount.ts` is gone. The new `server.ts` attaches the routers to the engine (`index.ts`, export `exampleFeatureEngine`). `ui/routes.ts` became `ui.ts`, attaching the page and nav to `ui/engine.ts` (was `ui/index.ts`, export `exampleFeatureUiEngine`). The server barrel line imports `./example-feature/server`; the UI line is textually unchanged and now resolves to `ui.ts`.

## How to apply

If the copy never edited `apps/web/src/plugins/example-feature/`, take the kit's tree whole: delete `api/mount.ts` and `ui/index.ts`, add `server.ts`, `ui.ts` and `ui/engine.ts`, take `plugin.json`, and change the server barrel line in `apps/web/src/plugins/server.ts` to `import { exampleFeatureServer } from './example-feature/server'`.

If the copy edited the example or wrote a plugin from it, nothing is required: the older shape keeps working. To convert one, move its mount tuples into `<id>/server.ts` (`withRoutes`) and its route table and nav into `<id>/ui.ts` (`withPages`), rename the engine's UI half to `ui/engine.ts`, replace `scaffold.mounts` with `scaffold.assembly`, delete the old mount files, fix the two barrel lines, then run `pnpm plugin export <id> --in-place`.

## Conflicts to expect

A copy that edited `ui/routes.ts` or `api/mount.ts` gets a delete/modify conflict: carry its routes, nav and gates into `ui.ts` and `server.ts`. Code importing `exampleFeatureServer` from `./example-feature` (the engine) now imports `exampleFeatureEngine` there, or `exampleFeatureServer` from `./example-feature/server`.

## Verify

`pnpm plugin check example-feature` reports no warning, and `pnpm test api apps/web/src/plugins/example-feature/tests`, `pnpm test ui apps/web/src/plugins/example-feature/tests` and `pnpm test config apps/web/tests/config/units.test.ts` pass.
