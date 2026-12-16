import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import { workerBuildReport } from '@rocketflare/kit-tools/deploy/worker-build-report'
import { applyPageIdentity, pageIdentity } from '@rocketflare/kit-tools/design/page-identity'
import { uiBuildReport } from '@rocketflare/kit-tools/design/ui-build-report'
import { devAliases, readPluginDevs } from '@rocketflare/kit-tools/plugins/plugin-dev'
import { packageBoundaryPlugin } from '@rocketflare/kit-tools/repository/source-roots'
import { devAllowedHosts, devHost, devPort } from '@rocketflare/kit-tools/setup/dev-ports'
import {
  buildIdentity,
  CLIENT_OUT_DIR,
  devWatchIgnored,
  serveHostPublic,
  servePluginBuilds,
  stripBuiltDevVars,
  WORKER_ENVIRONMENT,
  workerBuildOptions,
  workerPluginOptions,
} from '@rocketflare/kit-tools/setup/dev-worker'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vite'

/** Fills `index.html`'s `<title>` and description from `[vars]` in `wrangler.toml` (CONCEPTS §7). */
function pageIdentityPlugin(): Plugin {
  const toml = path.resolve(import.meta.dirname, 'wrangler.toml')
  return {
    name: 'page-identity',
    transformIndexHtml: html => applyPageIdentity(html, pageIdentity(readFileSync(toml, 'utf8'))),
  }
}

// When served through a Cloudflare tunnel (`pnpm dev:tunnel`), cfld injects the public HTTPS
// URL as PUBLIC_URL. Allow that host and point HMR at the tunnel's wss endpoint.
const tunnelHost = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).host : undefined

const webDir = import.meta.dirname

// The one dev port (default :3000) and any extra hosts Vite must answer for (a sandbox preview
// hostname) — DEV_PORT / DEV_ALLOWED_HOSTS, from the shell or apps/web/.dev.vars
// (packages/kit-tools/src/setup/dev-ports.mjs). `*.localhost` (a public site's host) Vite allows itself.
const { port } = devPort()
// Where it listens: 127.0.0.1 unless DEV_HOST opts in to the network (dev sign-in takes any email
// with no password, so a reachable dev server signs anyone in as anyone; SETUP.md §1.6).
const { host } = devHost()
const allowedHosts = [...new Set([...devAllowedHosts(), ...(tunnelHost ? [tunnelHost] : [])])]

// What each installed plugin's manifest declares in its `dev` block (packages/kit-tools/src/plugins/plugin-dev.mjs):
// a plugin never edits this file.
const plugins = readPluginDevs({ webDir })

export default defineConfig(({ command }) => ({
  // A file in a workspace package may not reach the app (`@/…`, or a relative path out of its
  // package): refused at resolution, as its own typecheck refuses it.
  plugins: [
    packageBoundaryPlugin(path.resolve(webDir, '../..')),
    react(),
    // The Worker runs in workerd inside this server (@cloudflare/vite-plugin v1): one port for the
    // UI, the API, /ws and every plugin route, and `vite build` writes the deployable Worker and its
    // config to dist/api (packages/kit-tools/src/setup/dev-worker.mjs).
    cloudflare(workerPluginOptions({ webDir, command })),
    stripBuiltDevVars(),
    // apps/web/public/ (a plugin's host files, public/<id>/): served in dev, emitted into dist/ui.
    // Before servePluginBuilds, so dev never answers from a stale dist/ui copy.
    serveHostPublic({ webDir }),
    // What an installed plugin's own build wrote under dist/ui (a `dev.processes` watcher).
    servePluginBuilds({ webDir }),
    pageIdentityPlugin(),
    // One id per build, in the Worker (the `X-App-Build` header, `/api/health`'s `build`) and in
    // `index.html`: a tab left open across a deploy sees the new build and reloads into it rather
    // than failing on a chunk the deploy removed (CONCEPTS §7, "Deploy skew"). `dev` under `vite`.
    buildIdentity({ webDir }),
    // The build's report for `packages/kit-tools/bin/check-ui-bundle.mjs`, with this app's start-up budget: what a
    // first visit (the sign-in page, or Home) may load before anything lazy, in files and in gzip
    // bytes of the app's and the kit's JavaScript (an installed plugin's share and its own chunk
    // are left out, and so is the stylesheet, which every plugin's classes grow), and what Home's
    // lazy sections add. Raise a ceiling only with the reason in the commit; the check prints
    // today's numbers. It also writes the app's theme list (`src/ui/themes.ts`) onto
    // `index.html`'s `<html>`, in dev and in the build, where the no-flash script reads it.
    uiBuildReport({
      webDir,
      // The ceilings only warn (`check-ui-bundle.mjs`): over one, the build prints a ⚠ line with
      // the measure, the ceiling and each file that loads, and passes.
      // Raised from 201 500 for 1.6's start-up seams (the theme list and its checks in createKitUi,
      // the shell's sideNav switch, nav badge labels, chat Markdown's app links: 201 846 measured
      // with the CI plugins, 201.1 kB without). Earlier from 200 500 for the OpenRouter provider preset (PROVIDER_PRESETS is start-up code
      // through the AI config hook: 200 523 measured with the CI plugins). Earlier from 197 500 for
      // nested and drill nav children (the side nav is start-up code:
      // 195 000 before, 197 712 with them). Earlier from 196 000 (seven plugins measured
      // 196 825); 192 209 measured at the 1.0 freeze, left here by the owner's decision (2026-12-05).
      startUp: { files: 5, jsGzipBytes: 202_500 },
      // 26 500 at the 1.0 freeze (2026-12-05): Home measured 25 769 against 25 800, so any change to
      // Home failed the build; 3 % of room. Earlier raised from 24 000, when kit-ui became a package
      // declaring `sideEffects` and the bundler moved the parts of its shared barrel only lazy pages
      // use out of the start-up set and into the views that use them, Home's among them.
      views: { home: { modules: ['src/ui/pages/home-sections.ts'], jsGzipBytes: 26_500 } },
    }),
    // The Worker build's report for `packages/kit-tools/bin/check-worker-bundle.mjs` (CONCEPTS §10,
    // "Worker startup"): the code bytes (string and template literals left out) of the chunks
    // `worker.js` imports statically, by owner and largest unit. The figures are information, not a
    // limit: the limit that counts is Cloudflare's on the whole Worker's startup, whoever owns the
    // code, watched at deploy and by `pnpm startup --cloud`. `banMode: 'report'` prints a library
    // on the never-at-startup list found at startup with the chain of imports that brought it in;
    // 'fail' fails the build on it. Add the app's own bans with `neverAtStartup`.
    workerBuildReport({ webDir, banMode: 'report' }),
  ],
  root: 'src/ui',
  environments: {
    client: {
      build: {
        outDir: path.resolve(webDir, CLIENT_OUT_DIR),
        emptyOutDir: true,
        // The client build's chunking (the Worker's bundle keeps the defaults).
        rolldownOptions: {
          output: {
            // The start-up set in three files whatever the import graph: the libraries the first page
            // needs (`vendor`: stable across deploys, so cached), the app's and the kit's eager code
            // (the entry), and the bundler's runtime; a fourth, `plugins`, holds the eager part of
            // the installed plugins (their `ui/index.ts`, the contracts it reads), so the entry stays
            // the app's and a plugin's code is cached apart from it. `$initial` is what the entry
            // imports statically, so no lazy page's code can join any group. Without the rule the
            // bundler cuts that set into a common chunk per group of pages sharing a part of it, and
            // the count moves with every import (7 files, then 21, then 11). CSS is left out of
            // `vendor`: the stylesheet stays one. `check-ui-bundle` holds all of it.
            codeSplitting: {
              groups: [
                {
                  name: 'plugins',
                  test: /^(?!.*[\\/]node_modules[\\/]).*[\\/](?:src[\\/]plugins[\\/](?!api[\\/])[^\\/]+|packages[\\/]plugin-[^\\/]+)[\\/].*\.[cm]?[jt]sx?$/,
                  tags: ['$initial'],
                  priority: 2,
                },
                {
                  name: 'vendor',
                  test: /[\\/]node_modules[\\/].*\.[cm]?[jt]sx?$/,
                  tags: ['$initial'],
                  priority: 3,
                },
                { name: 'index', tags: ['$initial'], priority: 1 },
              ],
            },
          },
        },
      },
    },
    // The Worker and the deployable `wrangler.json` beside it: `wrangler deploy -c dist/api/wrangler.json`.
    [WORKER_ENVIRONMENT]: { build: workerBuildOptions({ webDir }) },
  },
  server: {
    port,
    // Never silently move to another port: APP_URL in .dev.vars names this one, and the Worker builds
    // its redirects and CORS/CSRF allow-list from it. Fail loudly instead — `pnpm dev` runs
    // packages/kit-tools/bin/dev-server.mjs, whose preflight clears or names the squatter first.
    strictPort: true,
    host,
    // Files the dev server never serves, `/@fs/` included: Vite's own defaults, written out because
    // a list here replaces them, and the kit's local secrets files beside them. The Cloudflare
    // plugin appends its own (`.wrangler/`, the toml); packages/kit-testkit/checks/config/dev-server-files.test.ts holds it.
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        '.dev.vars',
        '.dev.vars.*',
        '.provision.env',
        '.provision.env.*',
      ],
    },
    // Vite's own CORS would answer every preflight before the Worker sees it (the MCP server's
    // any-origin CORS, the app's credentialed one): the Worker's middleware decides, as deployed.
    cors: false,
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
    ...(tunnelHost ? { hmr: { protocol: 'wss', host: tunnelHost, clientPort: 443 } } : {}),
    // Only what neither the UI nor the Worker reads (build output, local state, tests, docs).
    watch: {
      ignored: devWatchIgnored({ webDir }),
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(webDir, './src'),
      // An installed plugin's `dev.aliases`, each pointed at a file inside the plugin (the
      // analytics plugin's `@nivo/heatmap` stub: drizzle-cube's heat-map chunk names that OPTIONAL
      // peer, and Rolldown fails the build without the package).
      ...devAliases(plugins, { webDir }),
    },
    // The database drivers (kit-core's peers) are deduped by `uiBuildReport`, beside this list.
    dedupe: ['react', 'react-dom'],
  },
}))
