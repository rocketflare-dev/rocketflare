---
breaking: true
migrations: []
areas: [config, ui, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./setup/dev-ports#DEFAULT_UI_PORT
    change: removed
  - row: kit-tools/./setup/dev-ports#DEFAULT_API_PORT
    change: removed
  - row: kit-tools/./setup/dev-ports#resolveDevPorts
    change: removed
  - row: kit-tools/./setup/dev-ports#devPorts
    change: removed
  - row: kit-tools/./setup/dev-ports#DevPorts
    change: removed
  - row: kit-tools/./plugins/plugin-dev#KIT_DEV_PATHS
    change: removed
  - row: kit-tools/./plugins/plugin-dev#shadowsKitPath
    change: removed
  - row: kit-tools/./plugins/plugin-dev#devProxyPrefixes
    change: removed
  - row: kit-tools/./plugins/plugin-dev#devSiteHosts
    change: removed
  - row: kit-tools/./plugins/plugin-dev#isSiteHost
    change: removed
  - row: kit-tools/./plugins/plugin-dev#siteHostBypass
    change: removed
  - row: kit-tools/./plugins/plugin-dev#viteDevProxy
    change: removed
  - row: kit-tools/./plugins/plugin-dev#PluginDevBlock
    change: breaking
  - row: kit-cli/./config#DEFAULT_SERVER_URL
    change: breaking
---

## What changed

`apps/web` develops and builds as one process on `@cloudflare/vite-plugin`: the Worker runs in workerd inside Vite on one port (`DEV_PORT`, default 3000), and `vite build` writes the client and the deployable Worker config that every deploy names.

- `pnpm dev` supervises one server (Vite, with the Worker inside it) plus each installed plugin's `dev.processes`, and prints one URL. The UI with HMR, the API, `/ws` on the `NotificationsHub` DO, the queue consumer, `AGENT_RUN_WORKFLOW`, cron and remote Workers AI all answer on that port. Magic links are logged by `pnpm dev`. `pnpm web dev:vite` runs Vite unfiltered.
- Gone: the Vite proxy to `wrangler dev` :3001, `pnpm web dev:api`, `pnpm web dev:ui`, `packages/kit-tools/bin/wrangler-dev.mjs`, `build:ui`, `build:api` and the generated `apps/web/.wrangler.offline.toml`.
- Ports: `DEV_PORT` (shell, then `apps/web/.dev.vars`). `DEV_UI_PORT` is read as an alias for one release, with a note; `DEV_API_PORT` is retired (ignored, with a note). `APP_URL` in `.dev.vars` names the same port. kit-core's `DEV_ORIGINS` is `http://localhost:3000` and `http://127.0.0.1:3000` only; kit-cli's default server is `http://localhost:3000`.
- Cron and email locally: `curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=<expression>"`, `POST /cdn-cgi/handler/email`.
- `DEV_WORKERS_AI=off` drops `[ai]` and the remote-bindings session from the dev Worker through the plugin's config customizer (`packages/kit-tools/src/setup/dev-ai.mjs`).
- `pnpm dev:tunnel` writes `apps/web/.dev.vars.tunnel` (`.dev.vars` with `APP_URL` = the tunnel origin; git-ignored, removed on exit) and runs the same supervisor with `CLOUDFLARE_ENV=tunnel`.
- Build: `pnpm build` = `vite build` (client → `apps/web/dist/ui`; Worker + deployable config → `apps/web/dist/api/wrangler.json`) → `check-ui-bundle.mjs` → `plugin-builds.mjs` → `wrangler deploy --dry-run -c dist/api/wrangler.json`. `pnpm web build:staging` is the same from `wrangler.staging.toml`. `pnpm run deploy[:staging]` and `deploy.yml` deploy with `-c dist/api/wrangler.json`; the deployer's `dist/deploy` bundle protocol is unchanged.
- In development the Worker's `script-src` adds `'unsafe-inline'` on the app's HTML only (`DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY`), for Vite's inline React Refresh preamble on a Worker-first path. Staging and production are unchanged.
- Plugin format: `plugin.json`'s `dev.proxy` and `dev.siteHosts` are retired. A manifest carrying them is read without them, `pnpm plugin check` and the add/upgrade plans warn (never fail), `pnpm plugin export`/`convert` drop them. A plugin's routes are its `apiPrefixes`; `*.localhost` site hosts are answered by Vite. `sites` and `analytics` drop the fields in their next release.
- New public entry `@rocketflare/kit-tools/setup/dev-worker` (`workerPluginOptions`, `workerBuildOptions`, `devWatchIgnored`, `servePluginBuilds`, `stripBuiltDevVars`, `CLIENT_OUT_DIR`, `WORKER_ENVIRONMENT`, …); `setup/dev-ports` gains `DEFAULT_DEV_PORT`, `resolveDevPort`, `devPort`, `DevPort`; `plugins/plugin-dev` gains `RETIRED_DEV_FIELDS`, `pluginDevWarnings`, `withoutRetiredDevFields`; kit-core's `security-headers` gains `DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY`.

## How to apply

- Take the kit's `apps/web/vite.config.ts`. By hand: import `cloudflare` from `@cloudflare/vite-plugin`, `CLIENT_OUT_DIR, devWatchIgnored, servePluginBuilds, stripBuiltDevVars, WORKER_ENVIRONMENT, workerBuildOptions, workerPluginOptions` from `@rocketflare/kit-tools/setup/dev-worker` and `devPort` from `@rocketflare/kit-tools/setup/dev-ports`; make the config `defineConfig(({ command }) => …)`; drop the proxy table, `onProxyError` and `uiWatchIgnored`; set `server.cors: false`; put the client's build (`outDir` `dist/ui`, the chunking) under `environments.client.build` and set `environments.worker.build = workerBuildOptions({ webDir })`.
- `apps/web/package.json`: add the devDependency `"@cloudflare/vite-plugin": "^1.72.1"` and raise `wrangler` to `^4.171.0`. Remove the scripts `dev:api`, `dev:ui`, `build:ui` and `build:api`, and set:
  - `"dev:vite": "vite"`
  - `"build": "vite build && node ../../packages/kit-tools/bin/check-ui-bundle.mjs && node ../../packages/kit-tools/bin/plugin-builds.mjs && wrangler deploy --dry-run -c dist/api/wrangler.json"`
  - `"build:staging": "CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH=wrangler.staging.toml pnpm build"`
  - `"deploy": "pnpm build && wrangler deploy -c dist/api/wrangler.json --var DEPLOYMENT_ID:$(date -u +%Y%m%d%H%M%S)"`
  - `"deploy:staging": "pnpm build:staging && wrangler deploy -c dist/api/wrangler.json --var DEPLOYMENT_ID:$(date -u +%Y%m%d%H%M%S)"`
- `apps/web/.dev.vars`: `APP_URL=http://localhost:<DEV_PORT>` (`http://localhost:3000` by default); rename `DEV_UI_PORT` to `DEV_PORT`; delete `DEV_API_PORT`. Delete a leftover `apps/web/.wrangler.offline.toml`.
- Take the kit's `.github/workflows/deploy.yml`. An own deploy workflow or script builds with `pnpm --filter @rocketflare/web build` (or `build:staging`) and deploys with `wrangler deploy -c dist/api/wrangler.json`.
- An app's own plugin manifests: drop `dev.proxy` and `dev.siteHosts` (`pnpm plugin export <id> --in-place` writes the manifest without them); a route the proxy carried must be in the plugin's `apiPrefixes`.
- Run `pnpm web types` after the wrangler bump and commit `worker-configuration.d.ts`.
- Update the app's own tests, scripts and docs that name `:3001`, `dev:api`, `dev:ui`, `build:ui`, `build:api`, `wrangler-dev.mjs`, `DEV_API_PORT` or `/cdn-cgi/local/scheduled`, and a CLI config whose `serverUrl` is `http://localhost:3001` (`pnpm cli login --server http://localhost:3000`).

## Conflicts to expect

- `apps/web/vite.config.ts` the app changed → the kit replaced the proxy with the Vite plugin → take the kit's file and carry the app's own aliases or plugins over.
- `apps/web/package.json` scripts the app changed → keep the app's own scripts and take the kit's `dev:vite`, `build`, `build:staging`, `deploy` and `deploy:staging`.

## Verify

- `pnpm dev` prints one URL, and `curl -s http://localhost:3000/api/health` answers `{"status":"ok",…}`.
- `pnpm build` writes `apps/web/dist/ui/` and `apps/web/dist/api/wrangler.json`.
- `pnpm plugin check` reports no error for an installed plugin.
- `pnpm gate` passes.
