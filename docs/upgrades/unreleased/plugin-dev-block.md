---
breaking: true
migrations: []
areas: [config, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Plugins no longer edit kit files: a plugin's dev wiring is a `dev` block in its `plugin.json`, read at start-up, and a manifest declaring `coreEdits` is refused.

- **Breaking for plugin authors**: `pnpm plugin check`, `plugin add` and `plugin upgrade` refuse a non-empty `coreEdits`, naming the `dev` block.
- `dev` declares `proxy` (Vite prefixes), `aliases` (onto files inside the plugin), `siteHosts` (the `*.localhost` catch-all, last) and `processes` (`dev` watchers and `build` steps); paths are relative to the plugin's directory (`docs/CONCEPTS.md` §16).
- One reader, `scripts/lib/plugin-dev.mjs`, feeds `apps/web/vite.config.ts`, `scripts/dev-server.mjs`, `scripts/lib/tunnel-dev.mjs` and the new `apps/web/scripts/plugin-builds.mjs`, which `build:ui` now ends with, so `pnpm build`, the gate and `pnpm run deploy` run plugin build steps.
- Every `apiPrefixes` entry is proxied by the dev server too.
- `plugin upgrade` and `plugin remove` still revert the lines an older release wrote, from that release's manifest; when the kit carries an identical line (`'/mcp': proxyTo(),`), the plugin's copy goes and the kit's stays where the kit put it.
- A plugin's `/rf-preflight` rows go in its own `src/plugins/<id>/preflight.md`, which the skill reads.
- The inert carried-capability machinery is gone: the guard's `capability` field in `localEdits`, `carriedPaths` / `carrierFor`, and the `name@1` step of the seam ladder.

## How to apply

- Port `scripts/lib/plugin-dev.mjs` and `scripts/lib/plugin-dev.d.mts` (new), `scripts/lib/plugin-lib.mjs`, `scripts/plugin.mjs`, `scripts/kit-guard.mjs` and `scripts/lib/kit-guard-lib.mjs` (with their `.d.mts`) from the release.
- Port `apps/web/vite.config.ts`, `apps/web/scripts/dev-server.mjs`, `apps/web/scripts/tunnel-dev.mjs`, `apps/web/scripts/lib/tunnel-dev.mjs` and the new `apps/web/scripts/plugin-builds.mjs`.
- In `apps/web/package.json`, end `build:ui` with `&& node scripts/plugin-builds.mjs`.
- For each installed plugin, run `pnpm plugin check`. One failing `<id>:manifest:coreEdits` is on a release that predates the `dev` block: run `pnpm plugin upgrade <id> --apply` to a release that has one. The upgrade removes the lines the old release wrote into `vite.config.ts`, `package.json`, `dev-server.mjs`, `tunnel-dev.mjs` and the preflight skill.
- If you author a plugin: delete `coreEdits` from its manifest and declare the same wiring in `dev` (`docs/CONCEPTS.md` §16 has the shape), move any preflight rows into `src/plugins/<id>/preflight.md`, and release it.
- Drop any `capability` field from `.rocketflare.json` `localEdits` entries.

## Conflicts to expect

- `apps/web/vite.config.ts` → plugin-written proxy and alias lines are gone, replaced by `...viteDevProxy(...)` and `...devAliases(...)` → keep the release's shape; run `pnpm plugin upgrade` for any plugin whose lines remain.
- `apps/web/package.json` → `build:ui` gained a step; a plugin's old `postbuild:ui` / `dev:site` scripts come out on its upgrade.

## Verify

- `pnpm plugin check` reports no `coreEdits` finding.
- `pnpm dev` starts each installed plugin's dev process beside `api` and `ui`.
- `pnpm gate` passes.
