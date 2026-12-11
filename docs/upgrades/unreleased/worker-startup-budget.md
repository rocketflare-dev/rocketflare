---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

`pnpm build` now checks the Worker's startup: it names any never-at-startup library in the code every isolate loads, with the chain of imports, and prints each unit's code bytes as information. The ban only reports this release (`banMode: 'report'` by default); `'fail'` makes it fail the build. No byte figure is a limit: what Cloudflare limits is the whole Worker's startup, whoever owns the code, and that is watched at deploy (the warning on "Worker Startup Time") and by `pnpm startup --cloud`. `pnpm startup [--cloud]` measures the time.

- New `workerBuildReport()` (`@rocketflare/kit-tools/deploy/worker-build-report`), a Vite plugin on the Worker build, writes `dist/worker-build.json` beside `dist/api`: each chunk's hash, its modules with their code and literal bytes, the module graph, the budget.
- New `packages/kit-tools/bin/check-worker-bundle.mjs`, run by `apps/web/package.json`'s `build` after the UI bundle check: the startup graph is the chunks `worker.js` reaches by static imports; `react-dom/server`, `pdf-lib`, `@xmldom/xmldom`, `xml-crypto`, `xpath` and `drizzle-cube/mcp-app-html` there are printed with the chain of imports and the fix, marked `(reported only: banMode 'report')`, and fail the build under `banMode: 'fail'`; a missing or stale report always fails it. The published analytics, sso and sites plugins each put one there today: under `'report'` a copy with them installed still builds.
- Code bytes (string and template literals left out) are counted per unit: the kit, the app, each plugin, and a library only one plugin reaches is that plugin's. A plugin `.rocketflare.json` records `appOwned: true` (the app wrote it) counts as the app's, shown as `plugin <id>` among the app's units, so the app's figure is everything the app wrote. There are no ceilings to configure.
- New `pnpm startup` (root and `apps/web`): `wrangler check startup` on `dist/api` N times, totals and sampled time by unit; `--cloud [-n 8] [--registry new|legacy]` uploads `dist/api` to a throwaway `<worker>-startup-probe` Worker (no routes, bindings or URLs), prints the median and the maximum of "Worker Startup Time", and deletes the Worker afterwards.
- New `apps/web/tests/config/module-registry.test.ts`: a toml whose `compatibility_date` is 2026-11-17 or later must set `new_module_registry` or `legacy_module_registry`.
- New rule `.claude/rules/kit/worker-startup.md`, loaded with a domain's server code (`server/`, `index.ts`, `public.ts`), a plugin's and the Worker's (`packages/kit-tools/tests/config/worker-startup-rule.test.ts` holds its paths); `docs/CONCEPTS.md` §10 gains "Worker startup"; `.claude/rules/kit/plugin-server.md`, `KIT.md` and the `rf-how-do-i`, `rf-plugin`, `rf-design` and `example-feature` skills point at them.

## How to apply

- Take the release: `pnpm kit:upgrade` brings the package files, the rule, the test and `KIT.md`.
- In `apps/web/vite.config.ts` (the app's), import `workerBuildReport` from `@rocketflare/kit-tools/deploy/worker-build-report` and add it to `plugins` after `uiBuildReport(...)`: `workerBuildReport({ webDir, banMode: 'report' })`. Without it the check fails the build, saying so. If the app's `vite.config.ts` already passes `ceilings` or `ceilingMode` (taken from the kit's main branch before this release), drop both keys: the option no longer exists.
- If the upgrade left `apps/web/package.json` alone, add `node ../../packages/kit-tools/bin/check-worker-bundle.mjs &&` to `build` right after the `check-ui-bundle.mjs` step, and `"startup": "node ../../packages/kit-tools/bin/startup.mjs"` to its scripts; in the root `package.json`, `"startup": "pnpm --filter @rocketflare/web startup"`.
- Run `pnpm build`. If it reports a never-at-startup library, load it with `import()` where it is used (the chain says which import brings it in); never take it off the list. One that comes from a published plugin goes away when that plugin's release that loads it lazily is installed. Once none is reported, set `banMode: 'fail'` to keep it so.
- The bans report only this release; a later one fails them by default. The code bytes are never a limit: watch the deploy's startup warning, and run `pnpm startup --cloud` when the Worker grows.
- An app that already set a `compatibility_date` from 2026-11-17 without a registry flag: run `pnpm startup --cloud --registry legacy` and `--registry new`, then set the flag of the one that reads no worse.

## Conflicts to expect

`apps/web/vite.config.ts` and `apps/web/package.json` are the app's: an app that edited them takes the lines above by hand. An app that edited `.claude/rules/kit/plugin-server.md` near the `appOwned` bullet keeps its file; take the pointer to `worker-startup.md` by hand.

## Verify

- `pnpm build` prints `✔ worker bundle: nothing banned at startup` (or `N banned at startup, reported only`, each with its chain) and each unit's code bytes.
- `pnpm test config apps/web/tests/config/module-registry.test.ts` passes.
- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/worker-bundle-check.test.ts` passes.
- `pnpm gate` passes.
