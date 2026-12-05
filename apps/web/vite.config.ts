import { readFileSync } from 'node:fs'
import type http from 'node:http'
import path from 'node:path'
import { applyPageIdentity, pageIdentity } from '@rocketflare/kit-tools/design/page-identity'
import { uiBuildReport } from '@rocketflare/kit-tools/design/ui-build-report'
import { devAliases, readPluginDevs, viteDevProxy } from '@rocketflare/kit-tools/plugins/plugin-dev'
import { packageBoundaryPlugin } from '@rocketflare/kit-tools/repository/source-roots'
import { devAllowedHosts, devPorts } from '@rocketflare/kit-tools/setup/dev-ports'
import react from '@vitejs/plugin-react'
import type { HttpProxy, Plugin } from 'vite'
import { defineConfig } from 'vite'

/** Fills `index.html`'s `<title>` and description from `[vars]` in `wrangler.toml` (CONCEPTS §7). */
function pageIdentityPlugin(): Plugin {
  const toml = path.resolve(import.meta.dirname, 'wrangler.toml')
  return {
    name: 'page-identity',
    transformIndexHtml: html => applyPageIdentity(html, pageIdentity(readFileSync(toml, 'utf8'))),
  }
}

/**
 * What the dev server's watcher skips. The UI only depends on src/ui, src/shared, the plugins' UI
 * halves (src/plugins/<id>/ui, reached through the src/plugins/ui.ts barrel), the app's domains'
 * UI halves (src/<domain>/ui, reached through src/app-ui.ts and src/units/ui.ts) and those two
 * lists — allowlist exactly that so API/migration/doc edits don't churn the Vite watcher;
 * wrangler dev watches the API side. Vite adds a file outside its root (src/ui) to the watcher
 * when it first serves it, and this predicate decides whether it stays: a UI folder left out
 * never hot-reloads, the browser keeps the module it had. `src/<any>/ui` covers every domain,
 * including one added later, and never its `server/` or `db/`.
 * `tests/config/ui-sources.test.ts` holds this.
 */
export function uiWatchIgnored(filePath: string): boolean {
  const rel = path
    .relative(import.meta.dirname, filePath)
    .split(path.sep)
    .join('/')
  if (rel.startsWith('..')) return false
  if (rel === '' || rel === 'src') return false
  if (rel.startsWith('node_modules')) return false
  return !(
    rel === 'vite.config.ts' ||
    rel === 'postcss.config.js' ||
    rel === 'src/app-ui.ts' ||
    /^src\/(ui|shared|plugins|units)(\/|$)/.test(rel) ||
    /^src\/[^/]+\/ui(\/|$)/.test(rel)
  )
}

/** Prevent proxy errors from crashing Vite when the API (wrangler dev) is restarting */
function onProxyError(proxy: HttpProxy.ProxyServer) {
  proxy.on('error', (err: Error, _req: http.IncomingMessage, res: unknown) => {
    console.warn(`[proxy] ${err.message}`)
    const response = res as http.ServerResponse
    if (response?.writeHead && !response.headersSent) {
      response.writeHead(502, { 'Content-Type': 'text/plain' })
      response.end('API server unavailable — waiting for restart')
    }
  })
}

// When served through a Cloudflare tunnel (`pnpm dev:tunnel`), cfld injects the public HTTPS
// URL as PUBLIC_URL. Allow that host and point HMR at the tunnel's wss endpoint.
const tunnelHost = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).host : undefined

// The dev ports (default :3000 UI / :3001 API) and any extra hosts Vite must answer for (a
// sandbox preview hostname) — DEV_UI_PORT / DEV_API_PORT / DEV_ALLOWED_HOSTS, from the shell or
// apps/web/.dev.vars (packages/kit-tools/src/setup/dev-ports.mjs).
const ports = devPorts()
const allowedHosts = [...new Set([...devAllowedHosts(), ...(tunnelHost ? [tunnelHost] : [])])]

const API = `http://localhost:${ports.api}`
const proxyTo = (target = API, extra: Record<string, unknown> = {}) => ({
  target,
  changeOrigin: true,
  secure: false,
  configure: onProxyError,
  ...extra,
})

// What each installed plugin's manifest declares in its `dev` block (packages/kit-tools/src/plugins/plugin-dev.mjs):
// a plugin never edits this file.
const plugins = readPluginDevs({ webDir: import.meta.dirname })

export default defineConfig({
  // A file in a workspace package may not reach the app (`@/…`, or a relative path out of its
  // package): refused at resolution, as its own typecheck refuses it.
  plugins: [
    packageBoundaryPlugin(path.resolve(import.meta.dirname, '../..')),
    react(),
    pageIdentityPlugin(),
    // The build's report for `packages/kit-tools/bin/check-ui-bundle.mjs`, with this app's start-up budget: what a
    // first visit (the sign-in page, or Home) may load before anything lazy, in files and in gzip
    // bytes of the app's and the kit's JavaScript (an installed plugin's share and its own chunk
    // are left out, and so is the stylesheet, which every plugin's classes grow), and what Home's
    // lazy sections add. Raise a ceiling only with the reason in the commit; the check prints
    // today's numbers.
    uiBuildReport({
      webDir: import.meta.dirname,
      // Raised from 196 000 (seven plugins measured 196 825); 192 209 measured at the 1.0 freeze,
      // left here by the owner's decision (2026-12-05).
      startUp: { files: 5, jsGzipBytes: 197_500 },
      // 26 500 at the 1.0 freeze (2026-12-05): Home measured 25 769 against 25 800, so any change to
      // Home failed the build; 3 % of room. Earlier raised from 24 000, when kit-ui became a package
      // declaring `sideEffects` and the bundler moved the parts of its shared barrel only lazy pages
      // use out of the start-up set and into the views that use them, Home's among them.
      views: { home: { modules: ['src/ui/pages/home-sections.ts'], jsGzipBytes: 26_500 } },
    }),
  ],
  root: 'src/ui',
  build: {
    outDir: '../../dist/ui',
    emptyOutDir: true,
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
  server: {
    port: ports.ui,
    // Never silently move to another port: the next one is `wrangler dev`, and a Vite that lands there
    // serves the UI from the API's port while the proxy talks to itself. Fail loudly instead —
    // `pnpm dev` runs packages/kit-tools/bin/dev-server.mjs --preflight to clear or name the squatter first.
    strictPort: true,
    host: true,
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
    ...(tunnelHost ? { hmr: { protocol: 'wss', host: tunnelHost, clientPort: 443 } } : {}),
    watch: {
      ignored: uiWatchIgnored,
    },
    // Everything the Worker serves in production is proxied to `wrangler dev` here. An installed
    // plugin's prefixes (its `apiPrefixes` and `dev.proxy`) follow the kit's, and the `*.localhost`
    // site-host catch-all a `dev.siteHosts` plugin asks for comes last of all.
    proxy: {
      '/api': proxyTo(),
      '/auth': proxyTo(),
      '/ws': proxyTo(`ws://localhost:${ports.api}`, { ws: true }),
      // The MCP server, its authorization server and the OAuth discovery documents — so a client
      // pointed at the UI's port (a tunnel to it, say) reaches them. The consent PAGE is `/consent`,
      // a client route Vite serves itself.
      '/mcp': proxyTo(),
      '/oauth': proxyTo(),
      '^/\\.well-known/(oauth-|openid-configuration)': proxyTo(),
      ...viteDevProxy(plugins, { proxyTo, api: API }),
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      // An installed plugin's `dev.aliases`, each pointed at a file inside the plugin (the
      // analytics plugin's `@nivo/heatmap` stub: drizzle-cube's heat-map chunk names that OPTIONAL
      // peer, and Rolldown fails the build without the package).
      ...devAliases(plugins, { webDir: import.meta.dirname }),
    },
    dedupe: ['react', 'react-dom'],
  },
})
