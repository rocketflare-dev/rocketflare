# Plan: keep Worker startup cheap, in the kit and in every app built from it

Status: slice 1 built (§2.1 test, §2.2, §2.3, §2.6), §2.4 routes built, §2.4b the kit's own startup built, §2.4 behaviour built, §2.5 built, spikes S1–S4 done · 2026-12-10 · kit `kit/worker-startup`; plugins:
analytics (rocketflare-plugins), sso and sites (rocketflare-commercial-plugins)

## Why

Cloudflare rejects a deploy whose top-level code takes longer than its startup limit allows
("Script startup exceeded CPU time limit", code 10021). One 0.x copy has started
failing this check on staging deploys, then passing on a re-run. The same code has passed at
427 ms and at 735 ms, and failed on other attempts, which print no figure.

Nothing in the kit measures Worker startup today. The browser bundle has a start-up budget
(`packages/kit-tools/bin/check-ui-bundle.mjs`). The Worker has none, so plugins and app code make
startup slower without anyone seeing it. Every app built from the kit inherits that.

**Done means:**

- The kit runs on the new module registry (§2.1). It moves once lazy loading has made the
  new registry no slower than the legacy one on Cloudflare.
- The kit's build fails when heavy code reaches Worker startup.
- A unit can declare its routes, its public site and its behaviour (jobs, agents, tools, hooks) to
  be loaded on first use.
- Analytics, sso and sites adopt all of these.
- An app with every plugin installed starts within the bare kit plus 25%.
- The result is proven by the median and the maximum of repeated real uploads, not by local
  profiles.

## 1. What we know

### Cloudflare (research notes, 2026-12-10)

- **The limit.** It is **1 s** of CPU time for the top-level code, on every plan; it was 400 ms
  until 2025-10-10. Error 10021 adds that there are constraints on "how much CPU it can use, or how
  long it can take".
- **The reported figure.** `wrangler deploy` and `wrangler versions upload` print a "Worker
  Startup Time". The docs do not say this is the number the check compares against the limit.
- **The local profile.** `wrangler check startup` runs on your own machine and gives a different
  number.
- **The module registry.** The legacy registry compiles every uploaded module at startup, whether
  anything imports it or not. The new registry compiles a module when it is first imported, and
  shares compiled code between isolates. The new one is the default from `compatibility_date`
  2026-11-17 (flag `new_module_registry`). The kit pins `2026-06-01`, so it gets the legacy one.
  **On today's builds, S3 measured the new registry slower on Cloudflare** (§1, "On Cloudflare",
  and §2.1).
- **Large static data** belongs in Workers Static Assets, KV or R2, not in the bundle. A Worker
  reads its own asset with `env.ASSETS.fetch()`.
- **A second Worker** behind a service binding adds no request fee and no latency, and runs on the
  same thread by default. It is a separate deploy, with its own routes.

### Measure the artefact that deploys

`pnpm run deploy` uploads the Vite build in `dist/api`: `worker.js` plus `assets/*.js`, each chunk
a separate module. A plain `wrangler check startup` profiles something else. It runs
`wrangler deploy --dry-run` against `wrangler.toml` (`main = src/worker.ts`), so it profiles
wrangler's own esbuild bundle: one 14.6 MB script with every `import()` inlined. A global `-c`
does not reach that inner deploy. The profile of the real artefact is:

    wrangler check startup --args=--config=dist/api/wrangler.json

To compare registries without rebuilding, toggle `new_module_registry` in `dist/api/wrangler.json`.
Compare **totals** (active + idle). Under the legacy registry, compile time is reported as idle;
under the new one, as active.

(A 0.x copy deploys with plain `wrangler deploy`, so for it the plain form is the
right one.)

### On Cloudflare (spike S3, the figure that decides a deploy)

Each build below was deployed to a throwaway Worker (no routes) 7–9 times, interleaved, and each
upload's "Worker Startup Time" was recorded.

| Build | Legacy: median (min–max) | New registry: median (min–max) |
|---|---|---|
| bare kit | **174** (114–307) | 254 (203–816) |
| every plugin, as published (F0) | **276** (212–474) | 522 (339–915) |
| every plugin, with the S2 changes (F3b) | **218** (172–834) | 416 (315–629); one upload **failed 10021** |

- **One upload is one noisy sample.** The same build can read 2–4 times higher on one upload than
  on the next. A deploy fails when one sample goes over the limit, so the margin must cover the
  maximum, not the median. That copy shows the same pattern: 427 ms, then 735 ms, and three
  failures, all from the same code.
- **The new registry is slower on Cloudflare, not faster.** Its median is 1.5–1.9 times the legacy
  one for every build, and it produced the only failure. The local profiles suggested the
  opposite. The local runner does not predict how the registries compare.
- **Lazy loading under the legacy registry is not proven.** The S2 changes moved the full app's
  median from 276 to 218 ms, but with p = 0.18 on these samples that could be noise.
- **The full app with the S2 changes** still has a median 44 ms above the bare kit.

### Measured locally on the deployed artefact (kit 1.1.0, mean of 6–10 runs)

These local figures are kept as a diagnostic. They do not predict Cloudflare's figures (see
above).

| Build | Legacy registry total | New registry total |
|---|---|---|
| bare kit | 94 ms | 89 ms |
| every plugin (F0) | 186 ms | 166 ms |
| every plugin, with the S2 changes (F3b) | 188 ms | 153 ms |
| a separate single-bundle Hono Worker, for comparison | ~190 ms | — |

- Locally, loading code lazily saves time only under the new registry. On Cloudflare the
  opposite holds (above).
- The full app still costs about 64 ms more than the bare kit after the S2 changes, because most
  plugin code is still loaded when the Worker starts (§1, "What is still in the startup graph").

### Where each plugin's cost came from, and what S2 removed

These are cumulative changes on the deployed artefact under the new registry (S2, 10 interleaved
runs; a mean is accurate to ±1–4 ms).

| Step | Change | Total | Static-graph bytes | Code bytes (no string literals) |
|---|---|---|---|---|
| F0 | every plugin, as published | 166 | 11.81 MB | 8.16 MB |
| F1 | analytics: drizzle-cube 0.12.2 → 0.17.2 | 163 | 9.81 | 8.23 |
| F2 | sso: SAML libraries loaded with `import()` | 154 | 9.18 | 7.66 |
| F3 | sites: public router loaded on first request | 151 | 8.69 | 7.22 |
| F3b | sites: admin mount loaded on first request | 153 | 8.66 | 7.20 |

**analytics.** `tools/cube-tools.ts` imports `getCubeTools` from `drizzle-cube/mcp`. In 0.12.2,
that module statically imports the 2 MB MCP App HTML, which the plugin never uses. drizzle-cube
0.13.0 (#1435) fixed this: the HTML is now passed in by the caller, and a test guards that no
adapter imports it statically. Upgrading removes 2 MB from the startup graph but saves only about
3 ms, because a big string literal is cheap to compile. The upgrade trips the plugin's pinned
tool-definition fixture, which needs reviewing and regenerating.

**sso.** `saml/xml.ts` and `saml/xmldsig.ts` loaded `@xmldom/xmldom`, `xpath` and `xml-crypto`
at module scope. Loading them on the SAML path saves about 9 ms. To make that work:

- `NS` and `escapeXml` moved to `saml/xml-text.ts`.
- `importMetadata` and `parseIdpMetadata` became async.

**sites.** `public/page.tsx` and `public/markdown.ts` import `react-dom/server`. Loading the public
router on first request takes react-dom (415 KiB) out of the startup graph and saves about 4 ms.

**What is still in the startup graph:**

- drizzle-cube's compiler, its hono adapter and the MCP tools (1.5 MB): these need the lazy cube
  router and lazy tools.
- the sites plugin's own code (625 KiB): `api-unit.ts` reaches every service through the plugin's
  agents, jobs, tasks and hooks, so lazy routes alone do not move it.

**That 0.x copy** has neither sso nor sites. Its cost is analytics, plus about 30 ms of zod
contracts in its own domains that are built at load. Its PR #713 removed what it could locally.

### Integrated: the whole stack with every plugin (2026-12-10)

Kit at `kit/worker-startup-deploy-warning` with all 12 plugins (analytics, sso and sites from
their `perf/startup-*engine` branches, the rest at their releases) against the same 12 plugins at
their releases on `kit/worker-startup-budget` (the report, none of the lazy work).

| | Before | After |
|---|---|---|
| Startup graph, code (with literals) | 8.22 MB (11.89 MB), 1 492 modules | 3.98 MB (4.40 MB), 996 modules |
| kit · sites · analytics · sso | 4.65 · 1.32 · 0.82 · 0.71 MB | 2.98 · 0.23 · 0.03 · 0.03 MB |
| Banned libraries at startup | 4 | none |
| Local, legacy (mean of 7) | 187 ms | 164 ms |
| Local, new registry (mean of 7) | 162 ms | 96 ms |
| Cloudflare, legacy (8 uploads) | median 232, max 400 ms | median 174, max 278 ms |
| Cloudflare, new registry (8 uploads) | median 607, max 899 ms, 1 upload failed 10021 | median 250, max 529 ms, none failed |

The before build under the new registry reproduces the failure this plan started from. After,
the new registry no longer fails and its worst sample nearly halves, but on Cloudflare it is
still slower than legacy (every legacy sample but two below the new registry's fastest bar one),
so §2.1's condition is not met: stay unpinned on the current compatibility date, and measure
again after the next cuts (the database drivers, module-scope zod, `authorization.ts`).

## 2. The kit

### 2.1 The new module registry: optimise for it, then move (last)

The new registry is the platform's direction: it is the default for new compatibility dates. It
compiles a module only when something first imports it. Today's builds give it nothing to skip,
because about 7 MB of code is reachable at startup, and S3 measured it slower:

| Build | New registry median minus legacy median | p (permutation test) |
|---|---|---|
| bare kit | +80 ms | 0.015 |
| full app, as published | +246 ms | 0.001 |
| full app, with the S2 changes | +198 ms | 0.026 |

The rest of this plan makes the startup set small, which is what the new registry rewards. So:

- Until the move, stay on the current `compatibility_date`, which already selects the legacy
  registry. Do not pin `legacy_module_registry`; pinning it would work against the platform.
- A config test fails when `compatibility_date` is 2026-11-17 or later and neither registry flag is
  set. Moving the date would otherwise switch the registry without anyone choosing it. The
  test's message points here.
- **The move is the last step.** Run `pnpm startup --cloud` under both registries. Move when the
  new registry's median and maximum are no worse than the legacy one's. Record the result here.
- Two incompatibilities need tests at that point: invalid import attributes, and `require()` of a
  module that uses top-level await.
- If the new registry is still slower once the startup set is small, find out why before moving.
  One suspect is the number of chunks: 81 in the full app.

### 2.2 A Worker startup budget (build gate)

`packages/kit-tools/bin/check-worker-bundle.mjs` runs after `vite build` in `pnpm build`, beside
`check-ui-bundle.mjs`. It reads `dist/api`, the artefact that deploys. It follows the **static import graph** from `worker.js`, which is what every isolate
compiles and runs at startup, and attributes it to units and libraries through the chunks' source
maps.

S4 found that raw bytes do not track startup CPU: the 2 MB HTML literal was almost free. Code
bytes do track it, once string and template literals are removed (an oxc parse is enough), at
roughly 8–16 ms per MB. The rate per byte varies about 2× from library to library.

The check fails when a library on the **never at startup** list is in the static graph. The list
is `react-dom/server`, `pdf-lib`, `@xmldom/xmldom`, `xml-crypto`, `xpath` and
`drizzle-cube/mcp-app-html`, and an app can add to it. It reports, as information, each unit's code bytes: the kit, the app, each plugin. It holds no
byte ceiling (owner's decision, 2026-12-11; "As built", below).

S4 calibrated against local profiles under the new registry. Under the legacy registry on
Cloudflare, the S2 changes cut 0.96 MB of code and 58 ms of median, which is a similar order of
magnitude. ±5 ms of timing noise is about 0.5 MB of code, so a byte figure shows growth; it does
not predict milliseconds.

**Cost.** The gate and `pnpm build` already build `dist/api`, so the check adds no build of its
own. The S4 prototype (an oxc parse of the static graph plus source-map decoding) takes 0.4 s on
the bare kit and 0.6 s on the full app. The real check reads a build report instead of decoding
source maps:

- A Vite plugin applied to the Worker environment records each chunk's modules and their
  `renderedLength` in `generateBundle`, as `ui-build-report.mjs` already does for the browser. It
  writes `dist/worker-build.json`.
- The check then parses only the static graph's chunks with oxc (already a kit-tools dependency),
  to remove string literals.

`plugin check` does not build, so a plugin's banned library is caught wherever a build happens:
in the app's own build, and in the plugins repositories' CI, which builds a kit copy with the
plugin installed. `pnpm startup --cloud` is never in the gate or in a release.

**Tests** (kit-tools package tests, on fixture `dist/api` trees, so they run in any app):

- **The graph.** A static import is counted; an `import()` is not; a chunk reached both ways is
  counted; `export … from` is followed.
- **Attribution.** Each module goes to the right unit: a kit package, `packages/plugin-<id>`, an
  app domain, or a library by package name. A library only one plugin imports is that plugin's.
- **Literals.** A 2 MB string literal adds nothing to code bytes, while the same bytes as code do.
- **The rules.** A banned library in the static graph fails, naming the chain of importers that
  brought it in. The same library behind `import()` passes. No figure of code bytes warns or
  fails. A missing or stale build report fails closed, never passes.
- **Mutations.** Each rule is proved by breaking it (count dynamic imports, keep literals, drop the
  ban list) and seeing the matching test fail, as the plan for access-control code requires.

**End to end:**

- The kit's own `pnpm build` runs the check in every gate.
- A kit-only test builds once with a fixture plugin that statically imports a banned library, and
  asserts that the build fails with the importer chain. CI's copy jobs (renamed, examples removed,
  plugins) then run it on the trees apps actually have.

**Rollout to apps.** The ban list reports and does not fail in the first release (`banMode`,
`'report'` by default), with a porting note: the
published analytics, sso and sites each put a banned library at startup today, and a copy with
them installed must not start failing its build on upgrade (owner's decision, 2026-12-10).
Tightening the default to `'fail'` is a later release, after those plugins' fixes (§3) ship. A
plugin the app owns (`appOwned` in `.rocketflare.json`) is reported as the app's, as
`plugin <id>` among its units.

**As built (slice 1, branch `kit/worker-startup-budget`).**

- `workerBuildReport()` (`@rocketflare/kit-tools/deploy/worker-build-report`, public) runs in
  `writeBundle` on the Worker environment and writes `dist/worker-build.json` beside `dist/api`:
  each chunk's sha256, its modules with `size` (rendered bytes) and `literals` (string and
  template literal bytes, counted with oxc in `deploy/code-bytes.mjs`), the module graph and the
  budget. Literals are counted per module in the build, not by the check, because the chunks'
  final code differs from each module's rendered code (rolldown drops unused declarations after
  rendering, so a module cannot be located in its chunk: 40% of the bytes could not be), and the
  report must not decode source maps. Cost: about 0.26 s of build.
- `bin/check-worker-bundle.mjs` (rules in `deploy/worker-bundle.mjs`) walks the startup graph from
  `worker.js` with oxc's module record (static imports, `export … from`; `import()` left out),
  verifies every chunk's hash and that the report lists exactly the `.js` files on disk (else it
  fails: "not the report of the build"), then sums code bytes per owner (`kit`, `app`,
  `plugin:<id>`, `plugins (shared)`) and per unit. It takes about 0.09 s on the bare kit.
- A banned module is matched by package name; a subpath (`react-dom/server`) is resolved from the
  installed package's `exports` under every condition. The chain is the shortest path of static
  module imports from the entry's facade (`virtual:cloudflare/worker-entry → apps/web/src/worker.ts
  → … → react-dom/server.edge.js`); a module the bundler put in a startup chunk with no static path
  is reported with the chain of chunks instead.
- The options are the app's: `workerBuildReport({ webDir, banMode, neverAtStartup })` in
  `apps/web/vite.config.ts`. `banMode` is `'report'` in the kit's scaffold this release; under it a banned library is a warning that still prints the chain and
  the fix, and the success line says `N banned at startup, reported only`, never `none found`.
- `workerBuildReport()` reads `.rocketflare.json` above `webDir` (`readKitManifest`) and writes the
  ids of the `plugin` surfaces recorded `appOwned: true` into the report (`appOwnedPlugins`; none
  without the file), so the check stays a function of the report: their modules, and a library
  only they import, are owner `app`, unit `plugin <id>`.
- **The bare kit (1.1.0, legacy registry, 2026-12-10):** 51 of 54 chunks and 1 008 modules at
  startup; 4.68 MB of code (5.12 MB with literals): kit 4.47 MB (`@anthropic-ai/sdk` 775 kB, kit-ai
  587 kB, kit-core 573 kB, `@modelcontextprotocol/server` 447 kB, kit-agents 323 kB, kit-contracts
  279 kB, drizzle-orm 194 kB, zod 183 kB), app 0.17 MB, the example-feature plugin 0.04 MB.
- **No byte ceilings (owner's decision, 2026-12-11).** Slice 1 shipped per-owner ceilings (kit
  5 000 000, app 400 000, `ceilingMode`), and a single `total` ceiling was considered next. Both
  are gone: what Cloudflare limits is the whole Worker's startup CPU, whoever owns the bytes, and
  a byte figure predicts it only loosely (§1 "Integrated": 8.22 MB failed once under the new
  registry and peaked at 400 ms under legacy; 3.98 MB peaked at 278 / 529 ms). A real app with
  0.86 MB of its own code in a 3.72 MB startup graph is fine, yet the app ceiling flagged it. The
  limit that counts is watched directly: the deploy's warning on "Worker Startup Time" (§2.5) and
  `pnpm startup --cloud`. The build keeps the report (the totals, each owner with its largest
  units) and the never-at-startup list with `banMode`; `ceilingOf`, `overCeilings`, the
  `ceilings` and `ceilingMode` options and their types are removed. The kit's own regression
  guard is the kit-only build test that bans the heavy SDKs from the bare kit's startup.
- Tests: `packages/kit-tools/tests/config/worker-bundle-check.test.ts` (fixture `dist/api` trees:
  graph, attribution, ban list and chain, code bytes never warning or failing, missing, stale and malformed
  reports), `worker-build-report.test.ts` (literal bytes, the report's shape) and the kit-only
  `apps/web/tests/kit-only/worker-startup-ban.test.ts`: the Worker environment alone is built with
  the app's `vite.config.ts` into a temp folder, a fixture page importing `react-dom/server` added
  at the top of `src/worker.ts`, and the real check run on it must fail with the chain under
  `banMode: 'fail'` (a second report plugin in the fixture's build) and pass printing it under the
  app's `'report'`. It takes about 1.5 s a build, so it stays in the kit-only suite, and kit.yml's `plugins` job runs it over a copy
  with every plugin (`scripts/lib/copy-tests.mjs`).
- **The published plugins:** analytics (drizzle-cube 0.12.2 → `mcp-app-html`), sso (SAML
  libraries at module scope) and sites (`react-dom/server` in its public router) each put a
  never-at-startup library in the startup graph. Under `banMode: 'report'` a copy with them
  installed builds and prints each with its chain, so this kit release does not wait for their S2
  changes (§3); the default moves to `'fail'` in a later release, after they ship.

### 2.3 `pnpm startup`: local profile and real samples

- `pnpm startup` runs `wrangler check startup --args=--config=dist/api/wrangler.json` N times and
  reports total CPU by unit and by library. It is for diagnosis: it shows where the time goes, but
  not what Cloudflare will measure.
- `pnpm startup --cloud [-n 8]` measures what Cloudflare will measure. It deploys `dist/api` N
  times to a throwaway Worker on the configured account. The Worker gets no routes, workers.dev and
  preview URLs off, and only the code and compatibility settings; the bindings are stripped. The
  command reports the median and the maximum of "Worker Startup Time", then deletes the Worker.
  This is S3's method. It is never part of the gate.

**As built (slice 1).** `pnpm startup` (root, and `apps/web`) runs
`packages/kit-tools/bin/startup.mjs`; the work is `deploy/startup-probe.mjs`, its command runner
injected.

- Local (default 5 runs): `pnpm exec wrangler check startup --args=--config=<dist/api/wrangler.json>
  --outfile <tmp>` from `apps/web`; each profile's total (active + idle), active, idle and GC; the
  sampled active time by owner and by unit or library, through the chunks' source maps (a small
  VLQ decoder: column and source only). A chunk's own top-level frame is reported as `top level`.
  About 3.5 s per run. `--registry new|legacy` profiles a copy of the built config with the flag
  set (written beside it and removed after).
- `--cloud` (default 8 uploads): the code (`worker.js`, `assets/*.js`, no maps) copied to a temp
  folder with a config of `main`, `compatibility_date`, `compatibility_flags`, `no_bundle`, `rules`
  (and `account_id` if the build has one, so the configured account is used), named
  `<worker>-startup-probe`, `workers_dev`, `preview_urls` and `upload_source_maps` false.
  `wrangler deploy -c` N times; each "Worker Startup Time" read; an upload refused for 10021
  counted as a failure and the run goes on; any other failure stops it. Then `wrangler delete
  --name … --force` always: after a failure, an exception, or Ctrl-C (SIGINT/SIGTERM stop the
  loop rather than the process). Wrangler's output is never printed; error lines are, with 32-hex
  ids, long tokens, e-mails and URLs redacted. `--registry new|legacy` sets the flag for §2.1's
  comparison. Tested with a stubbed runner only: it has not been run against an account from
  this branch.

### 2.4 Slots loaded on first use

**Routes (spike S1, proven in Node tests).** `mounts`, `publicMounts` and `publicSites.router` also
accept a loader: `() => import('./routes').then(m => m.router)`. The function is
`mountRouter(app, prefix, router | loader)`, in kit-core
(`spike/lazy-mount`: `packages/kit-core/src/http/lazy-router.ts`).

- It keeps one load per isolate, and a failed load is retried on the next request.
- It matches the request on a private mounted app, swaps `c.req` for a `HonoRequest` built on the
  inner match, and runs the matched handlers through a copy of Hono's `compose` (Hono does not
  export it), with the kit's `onError`.
- If nothing matches, it restores the outer request and lets the outer chain continue.
- Against an eager mount of the same router it passes on all six points: context values, error
  envelopes, middleware once, SSE, 404 and HEAD (`apps/web/tests/api/lazy-mount.test.ts`, with
  mutation tests).
- Nothing derives types from mounts.
- It relies on two Hono internals: the `HonoRequest` constructor, and an own `req` property on the
  context. Pin Hono, and let the test guard it.
- Data validated by an outer middleware is not carried through; no kit middleware validates before
  a mount today.
- `publicSites` already has a dispatcher (`dispatcherFor`), so it loads the router inside it.
- **Proven in workerd** (`pnpm dev`, real requests with an API key): the example-feature mount, loaded
  lazily, answers 200 for a list, the kit's `validation_failed` 400, 202 with a queued job, the kit's
  404 for an unknown path and for a wrong method, and 200 for HEAD, with no errors in the log.

**As built (routes, branch `kit/worker-startup-lazy-routes`).**

- `mountRouter(app, prefix, router | loader)` and the types `RouterLoader`, `MountedRouter`:
  `@rocketflare/kit-core/http/lazy-router` (public; the types re-exported by
  `@rocketflare/kit-sdk/plugin-types`). A router is `app.route`; a loader gets one `ALL
  ${prefix}/*` handler. The single load per isolate (shared by concurrent first requests, forgotten
  after a rejection, a loader that throws synchronously included) is `http/load-once.ts`, private
  to kit-core, which public sites share. The router's own `onError` is kept (`route()` on the
  private app), and an outer middleware's body cache is shared with the inner request. The copy
  of Hono's `compose` (4.13.16) differs only in having no `onNotFound`. Hono is pinned to
  `4.13.16` in `apps/web` (dependency) and `kit-core` (peer and dev).
- `mounts` (`apps/web/src/api/index.ts`'s loop), `publicMounts` (`mountPublicRoutes`: the limiters
  and the unit stamp are registered before any router, and step 5's body cap runs before both, so
  neither guard waits on a load) and `publicSites.router` (`dispatcherFor` returns a getter: the
  dispatcher is built at once for a router, on the first cache miss or form post for a loader; a
  failed load reaches the outer `onError`, a 500, and is retried).
- The example-feature authed mount is a loader (app scaffold and the plugin package's copy); its
  public mount stays eager, so the scaffold shows both forms. In the built `dist/api` its routes
  are `assets/routes-*.js`, a dynamic entry whose only importer is `worker.js` by `import()`; the
  Worker report reads 55 of 59 chunks at startup and the plugin at 0.03 MB (0.04 before).
- `plugin check`'s mount table (`plugin-sort.mjs`, `mountTable`) follows a loader to the file its
  `import()` names, so a lazy route is sorted by its router's file.
- Tests: `packages/kit-core/tests/config/lazy-router.test.ts` (the six points against an eager
  mount, plus a router with no middleware, a body an outer middleware read, the router's own
  `onError`; the load: not before the first request, once for five concurrent ones, retried after
  a failure and after a synchronous throw; a public mount as a loader: rate-limited and body-capped
  before loading, its unit stamped), `packages/kit-sdk/tests/api/public-sites-lazy.test.ts` (an
  eager and a lazy site side by side through the real app: a stored page served without loading,
  one load on the first miss for concurrent requests, the same cache key and answers, the form cap
  before the router, a failed load answered 500, nothing stored, then retried),
  `apps/web/tests/api/lazy-mount.test.ts` (the app's table holds only the loader's handler) and a
  `plugin-check-sort` case. Mutation run: 16 mutations of `lazy-router.ts`, `load-once.ts`,
  `public-mounts.ts` and `public-sites.ts`, plus one of `mountTable`, each killed; two survived
  the first run (no fall-through without an inner middleware; the outer request restored before an
  SSE stream read its params) and gained the cases that kill them.
- **Workerd** (`pnpm dev` on :3117, a seeded per-checkout database, `FEATURES_ENABLED=example-feature`
  and the flag `on`, the seeded API key): list 200, `validation_failed` 400, create 201, ping 202
  with the job, unknown path 404 and wrong method 404 (the kit's envelope), HEAD 200, no key 401; no
  error in the log beyond the two answers logged.

**Behaviour.** Lazy routes save only what nothing else at startup imports. In both sites and
analytics, the engine (`api-unit.ts`: agents, jobs, tasks, hooks, tools) reaches every service. So
the behaviour slots also take loaders: `jobHandlers`, `agents`, `tools`, `agentTools`,
`emailHandlers`, `eventHandlers`, `hooks` and `scheduledTasks`.

What the kit must know without running a plugin's code stays eager:

- ids, prefixes, grants, tables, cron schedules, the tool names and their exposure;
- the plugin's job and agent keys, which the type derivations read.

Only the handlers load on first use. This is the change that moves a plugin's engine out of
startup, and an app domain's contracts with it (that copy's 30 ms).

**As built (behaviour, branch `kit/worker-startup-lazy-behaviour`).** The survey found that no
slot needs a new type: every behaviour slot already holds either an object whose metadata the
kit reads plus one async function (`jobHandlers` values; an agent's `meta`/`triggers` + `run`;
an event handler's `event`/`name` + `handle`; an email handler's `localPart`/`name` + `handle`;
a task's `name` + `run`; each hook; `onJobDropped`), or a builder the kit only ever calls, and
awaits (`tools`, `agentTools`, `knowledgeSources`: `buildUnitTools`, `installedToolUnits`, the
inventory). No reader reads a function's body without calling it; the only one reading a
function at all is the kit-only composition test, by `name`. `plugin check` reads tools
statically from every source file of the unit, so a tool in a lazily loaded file is still seen.

| Slot | Form | Eager (read without loading) |
|---|---|---|
| `jobHandlers` | `{ [TYPE]: lazyHandler(() => import('./jobs/x'), 'handleX') }` | the job type |
| `agents` | `{ meta, triggers, run: lazyHandler(…, 'run') }` | key, `meta`, `triggers`, `bindable` |
| `eventHandlers`, `emailHandlers` | `{ event, name, handle: lazyHandler(…) }` | `event`/`localPart`, `name` |
| `scheduledTasks` | `perTenantTask(name, lazyHandler(…))` / `run: lazyHandler(…)` | cron, `name`, tenancy |
| `hooks`, `onJobDropped` | `lazyHandler(…)` per hook | which hooks exist |
| `tools`, `agentTools`, `knowledgeSources` | `async ctx => (await import('./tools')).build(ctx)` | nothing is read without calling |

- `lazyHandler(load, exportName)`: kit-core `units/lazy-handler.ts` (public), re-exported by
  `@rocketflare/kit-sdk/units`. It returns a function typed as the export (only an export that
  returns a promise is accepted, a type error otherwise), named after it, passing `this`,
  arguments, result and error through; the load is kit-core's private `load-once.ts` (one per
  isolate, shared by concurrent first calls, forgotten after a rejection, a synchronous throw and
  a module without the export included). The export name is an argument, not read from a
  `.then(m => m.x)`, so the function has its name before it loads: the composition fixture
  (`units-dispatch-before.json`) reads handler names.
- Converted: the example-feature engine's ping job (`packages/plugin-example-feature/src/server.ts`;
  the scaffold's server assembly is unchanged and still identical to its package copy), the
  knowledge unit's `knowledge.extract` (the previous slice's hand wrapper, now the helper), and
  `example-sales`'s `tools` (`import()` inside the builder).
- **Built output** (`pnpm build`, bare kit, legacy registry): `ping.ts` and
  `example-sales/server/tools.ts` are each in a dynamic-entry chunk outside the startup graph
  (`dist/worker-build.json`); startup modules 761 → 759, startup bytes 3 347 790 → 3 346 356
  (with literals; −1.4 kB: the example code is small, the point is the mechanism). `leads.ts`
  stays, as `example-sales`'s eager routes import it.
- Tests: `packages/kit-core/tests/config/lazy-handler.test.ts` (no load before the first call,
  one load for many and for five concurrent calls, retried after a rejection, a synchronous throw
  and a missing export, name, `this`, arguments, result, the same error object; the type rule;
  a unit with every behaviour slot lazy read by `jobDispatchOf`, `scheduledTasksOf`,
  `resolveEmailHandler` and its event names without a load; a hook loaded on its call; the
  queue's own loop running, retrying after a failed load and after a handler's throw) and
  `apps/web/tests/kit-only/lazy-behaviour-composition.test.ts` (the app's `kit.units` composed
  and its tables read with `vi.mock` watching the three modules: none loaded; the ping handler
  and `example-sales`'s builder each load theirs on first call). Mutations (12): no memo, no
  shared load, a rejection kept, no name, `this` dropped, arguments dropped, no export check, the
  error wrapped, a load at creation, and each of the three conversions made eager again: each
  killed.
- **Workerd** (`pnpm dev` on :3127, own dev database, the flags on, the seeded key):
  `POST /api/example-feature/ping` → 202; the queue consumer logged `example-feature.ping: pong`
  then `jobs: done` for the job; `GET /api/agents/inventory` → 200 listing `example_sales_leads`
  (the builder loaded its module), no error in the log.
- Not done: no plugin's engine converted (analytics, sso, sites: §3); agents keep `meta` (and
  its zod schemas) eager by design.

### 2.4b The kit's own startup (built, branch `kit/worker-startup-kit-lazy`)

The bare kit's startup graph was 4.70 MB of code, 4.50 MB of it the kit's; a large real app adds
about 0.5 MB. The kit's heavy request-specific code now loads on first use, behind the same public
API (only kit-internal ledger rows changed):

| Moved off startup | Where | Loaded on | Code removed |
|---|---|---|---|
| `@anthropic-ai/sdk` (+ `@opentelemetry/api`, `standardwebhooks`…) | kit-ai `models/internal/client.ts` | a client's first Anthropic call, memoised per isolate, a failed import retried | 828 kB |
| `@modelcontextprotocol/server` and `core`, kit-mcp `server.ts` | kit-mcp `mcp-router.ts` (limits split to `limits.ts`, which `internal/tools.ts` reads) | the first `/mcp` call past the gate, Origin, method and caller | 511 kB |
| `@ag-ui/encoder`, `@ag-ui/proto`, `@bufbuild/protobuf` | kit-ai `chat/internal/agui.ts` | a stream's first event; `Content-Type` from `acceptsAguiProto`, the encoder's negotiation ported and held equal to it over 24 Accept headers | 168 kB |
| the agent run body (`agent-run-body.ts` and what only it reaches) | kit-platform-cloudflare `agent-run.ts` | the Workflow's first `run()`; the class stays exported from `worker.ts` | 64 kB |
| the fact extractor | kit-ai `knowledge/unit.ts`'s `knowledge.extract` handler | its first job | 43 kB |

- **Static graph** (legacy registry, `pnpm build`'s report): 4.70 → **3.08 MB** of code (5.14 →
  3.35 MB with literals), 1 011 → 760 modules; kit 4.50 → 2.87 MB, app 0.17 MB, example-feature
  0.03 MB, unchanged.
- **Local profile** (`pnpm startup`, 5 runs, legacy registry, mean total): 92.9 → **84.6 ms**
  (active 56.0 → 45.5 ms, GC 9.5 → 4.7 ms). zod is now the largest sampled share of active
  time (11–14 ms): schemas built at module scope in the contracts. Cloudflare figures:
  `pnpm startup --cloud`, run by the orchestrator, to be recorded here.
- **Test:** `apps/web/tests/kit-only/worker-startup-kit.test.ts` builds the bare kit with the four
  libraries on the never-at-startup list under `banMode: 'fail'` and runs the real check; each must
  also be in the build. Mutations killed: the original `client.ts`, `mcp-router.ts` and `agui.ts`
  restored, and `internal/tools.ts` importing `../server` again (each names the chain). The two
  kit source modules (run body, extractor) are not pinned: the ban list matches libraries.
- **Left at startup:** both database drivers (`@neondatabase/serverless` 161 kB, `postgres`
  130 kB: `openDatabase` is synchronous, so the unused one cannot load lazily without an async
  seam); kit-mcp's `authorization.ts` (35 kB, shared with the retention sweep); `openid-client`,
  `oauth4webapi`, `jose` (about 70 kB, across five identity modules); the knowledge document job
  handlers (shared with the routes); zod schemas at module scope.

### 2.5 Deploy reads the startup figure

`pnpm run deploy` (and `provision`) records each successful upload's "Worker Startup Time" in a
local history. It warns when the last few uploads show a maximum above 50% of the limit, and
names `pnpm startup --cloud`. A single figure cannot warn reliably, because one upload's figure
varies 2–4 times. On a 10021 failure the deploy says that a retry may pass, and that the margin is
the real problem.

**As built (`kit/worker-startup-deploy-warning`).** `packages/kit-tools/bin/wrangler-deploy.mjs`
replaces `wrangler deploy` in `apps/web/package.json`'s `deploy` and `deploy:staging` (so
`pnpm provision`'s deploy phase) and in both `deploy.yml` jobs' no-deployer step. It runs
`wrangler deploy <args>` from `apps/web` (the local `node_modules/.bin/wrangler`), stdin inherited
and stdout/stderr passed through as they come, SIGTERM forwarded, and leaves with wrangler's exit
code or signal. The work is `src/deploy/deploy-startup.mjs`, reusing the probe's parser:

- the figure is read only from a successful upload (ANSI stripped), a refusal only from a failed
  one (`isStartupFailure`); another failure, or a success with no figure, prints nothing;
- the history is `apps/web/.wrangler/startup-history.json` (gitignored by `**/.wrangler/`, outside
  `dist/`), `{ <worker name>: [{ at, ms }] }`, the Worker name from `--name` or the `-c` JSON (so
  staging and production apart), the last 20 kept; a write that fails is ignored;
- the warning: the maximum of the last 5 above 500 ms (50% of 1 s); a single figure says
  "one sample". `CI` set: no file, the one figure; `GITHUB_ACTIONS`: the warning and the refusal
  become `::warning` / `::error` annotations;
- it prints only figures and its own sentences, never wrangler's text, and never throws.

The deployer path (`deployer.mjs upload`/`activate`) is not covered: the deployer uploads, and
its protocol returns no startup figure. Tests: `packages/kit-tools/tests/config/deploy-startup.test.ts`
(stubbed runner, and the bin against a fake `wrangler` on PATH); the wiring:
`plugin-dev.test.ts` (scripts) and the kit-only `ci-workflows.test.ts` (workflow). Mutation table:
20 mutants, all killed (a redundant outer `try` was removed rather than left as an equivalent mutant).

### 2.6 Guidance

A rule in `.claude/rules/kit/` and in the plugin-authoring docs:

- No heavy or computed work at module scope. Build schemas, `Intl` formatters and parsed data in
  handlers or at build time, behind a memoised getter.
- A library that one route uses is loaded with `import()` inside that route.
- Large static data goes in static assets.
- A plugin's shared module (for example `xml-text.ts` or `preview-path.ts`) does not import the
  heavy module beside it.

CONCEPTS gains a "Worker startup" section, with its known gaps.

**As built (slice 1).** `.claude/rules/kit/worker-startup.md` (paths: the app's API and server
files, `worker.ts`, `kit.ts`, `vite.config.ts`, plugin and shared sources); a bullet in
`.claude/rules/kit/plugin-server.md` pointing at it; `docs/CONCEPTS.md` §10, "Worker startup",
with its gaps under §10's known gaps; a `pnpm startup` line in `KIT.md`. §2.1's test is
`apps/web/tests/config/module-registry.test.ts` (an app test: it reads the copy's own tomls).

## 3. The plugins

| Plugin | Change | Measured (S2) / expected |
|---|---|---|
| analytics | drizzle-cube 0.17.2 (fixture regenerated, docs updated); then the cube router and the tools loaded lazily (§2.4) | −3 ms measured; the 1.5 MB of compiler, adapter and tools still to move |
| sso | SAML libraries loaded with `import()` (the S2 changes); SAML routes loaded lazily | −9 ms measured |
| sites | public router loaded on first request; then its engine behind lazy behaviour slots (§2.4) | −4 ms measured; 625 KiB of plugin code still to move |

**A plugin's own subpath (built, branch `kit/worker-startup-plugin-subpaths`).** Sites' scaffold
server assembly imports `@rocketflare/plugin-sites/engine` (`sitesEngine`, `sitesGate`), not
`./server`, which re-exports every service and kept the engine at startup (0.80 MB against
0.23 MB). `plugin check` warned that `./engine` was a subpath the kit does not wire. The kit
wires nothing for it and needs nothing: every resolver (tsconfig, Vite, Vitest, the boundary
lint's `packageSpecifierTarget`) reads the package's `exports` or its `src/<subpath>` path. So
the rule is in `packageFindings` alone: a subpath outside `PLUGIN_PACKAGE_EXPORTS` is the
plugin's own when a file of the plugin (its package, or its scaffold roots in the app) imports it
by the package's name, parsed (`importSpecifiers`: static, dynamic, re-export, type-level), and
is then held to the `src/`, not-`internal/`, file-exists rules; one nothing of the plugin
imports still warns. It is no published entry (`pluginEntriesUnder` unchanged): another unit
importing it is a deep import. No `plugin.json` declaration: the import is the declaration.

The S2
code is in `~/work/rf-startup-probe` (scratch, uncommitted) and in `/tmp/s2p/`. Before reuse, its
route tests need a probe database with the plugins migrated.

## 4. Sites as a second Worker: later, and only as an option

Sites could run as a second Worker built from the same tree with Vite's `auxiliaryWorkers`.
`PublicSitesDeclaration` already makes the public router self-contained: the host only does the
cache lookup, the rate limit and the cache write.

What it costs the kit:

- a second pair of tomls;
- a second deploy step;
- routing the site hosts to that Worker;
- `DATABASE_URL` and the bindings, duplicated;
- loosening two rules: that a plugin ships no toml edit, and that the two tomls have one shape.

Once §2.4 is in place, sites costs the app Worker little at startup, so startup does not justify a
second Worker. Traffic isolation would: a public site's spikes would not share isolates with the
app, and each Worker could be placed on its own. **This plan does not include it.** We revisit it
if a sites customer needs traffic isolation.

## 4b. Background work (jobs, agents, cron, email) in a second Worker: measured, rejected for size

A request-only entry (`export default { fetch }`, with no queue, scheduled, email, Workflow or
Durable Object exports) cuts the full app's startup code from 7.20 MB to 7.08 MB (−1.6%). The
reason is that every entry imports the whole unit graph. `kit.units` carries each unit's
`jobHandlers`, `agents`, `tools` and `hooks`, and those reach the same services the routes use.
The chat panel's agent loop also runs on the request path, because it streams. So the AI stack
stays in the request Worker whichever Worker runs the jobs.

The size problem is fixed inside one Worker by the lazy behaviour slots (§2.4). After them, a
background Worker is worth considering only for isolation:

- its own CPU and wall-time limits;
- queue concurrency that does not compete with requests;
- a failure in a job that cannot take down the app.

It would cost a second deploy, and version skew between the two Workers during a deploy: a job
enqueued by new code could be consumed by old code. It would also need cross-script bindings for
the Workflow and the Durable Object, and duplicated secrets. **This plan does not include it.**

## 5. Spikes

| # | Question | State |
|---|---|---|
| S1 | Can a lazy mount dispatch inside the current Hono context, with no loss? | **proven**: Node tests (`spike/lazy-mount` 8853d21c1, kit `api` and `config` suites green) and real requests in workerd; **built** as §2.4 routes |
| S2 | What do the plugin changes save? | **done**. Locally: −13 ms under the new registry, nothing under the legacy one. On Cloudflare (S3): −58 ms of legacy median, not significant. The startup graph still holds the plugin engines; the slots that move them are built (§2.4 behaviour), the plugins adopt them in §3 |
| S3 | Does the new registry lower startup time on Cloudflare? | **done: not yet**. On today's builds it is slower (p ≤ 0.03 for each build), and one upload failed. The S2 changes' −58 ms under the legacy registry is not significant (p = 0.18). Method: a throwaway Worker on the owner's account, 7–9 interleaved uploads per cell, then deleted. Its 2–4× spread per build is why §2.5's deploy warns on the maximum of recent uploads |
| S4 | Can a static byte budget be trusted? | **done**: yes, as a guard against growth, if it reads `dist/api`, counts code bytes per unit with string literals removed, and keeps a list of libraries banned at startup. It is calibrated locally, and the S3 numbers are of the same order . Slice 1's check reproduces the prototype on the bare kit: 4.68 MB of code against S4's 4.67 MB |

## 6. Order

1. Kit:
   1. §2.2, §2.3 and §2.6 together, with the §2.1 date test. **Built** (slice 1); its bans
      report only, so it releases without waiting for the plugins. Byte ceilings removed
      (2026-12-11, §2.2 as built).
   2. §2.4 routes. **Built** (`kit/worker-startup-lazy-routes`).
   3. §2.4b the kit's own startup. **Built** (`kit/worker-startup-kit-lazy`): 4.70 → 3.08 MB.
   4. §2.4 behaviour. **Built** (`kit/worker-startup-lazy-behaviour`): `lazyHandler`, no slot type
      changed.
   5. §2.5. **Built** (`kit/worker-startup-deploy-warning`): the deploy scripts and `deploy.yml`
      upload through `wrangler-deploy.mjs`.
2. Plugins: analytics, sso and sites, each against the new kit.
3. Kit: `banMode` defaults to `'fail'`, once the plugins' fixes have shipped.
4. §2.1: measure both registries with `pnpm startup --cloud`, and move to the new one when it is no
   slower.
5. Re-measure the full app (§1 tables) and record the result here.
