/**
 * The UI build's report: a Vite plugin that writes, beside `dist/ui` (never into it, so it is not
 * served), what `packages/kit-tools/bin/check-ui-bundle.mjs` needs and cannot read from the emitted
 * files alone — every chunk with its modules and their rendered sizes, the static and dynamic
 * imports between chunks, each chunk's stylesheets, which module imports which (statically and
 * lazily), and the app's start-up budget and its own never-at-start libraries, handed in from
 * `vite.config.ts`, the app's own file. The check then measures what a first visit loads (what `index.html` names), the copies of each shared library among the
 * module ids, and the signed-in views the budget names.
 *
 * It also writes the app's theme list onto `index.html`, in dev and in the build (`./theme-list.mjs`),
 * and records the list it read in the report, where the check compares the built page with it: the
 * plugin is the one call every app's config has made since 1.0, so no line an app may edit or drop
 * carries the list.
 *
 * For the same reason it carries the database drivers (`./driver-dedupe.mjs`): their `resolve.dedupe`
 * entries, beside the app's own list, and at build a check of the Worker's bundle that each driver
 * is the copy the app's `package.json` resolves (kit-core takes them as peers: the app's pin wins).
 * And pino's browser build for the Worker (`workerPino` below).
 *
 * Module ids are repo-relative (`apps/web/src/ui/main.tsx`,
 * `node_modules/.pnpm/react@19.3.1/node_modules/react/index.js`); a virtual module keeps its id.
 */
import fs from 'node:fs'
import path from 'node:path'
import { driverDedupe, driverPinProblems } from './driver-dedupe.mjs'
import { applyThemeList, loadAppThemes } from './theme-list.mjs'

/** Where the report is written, relative to the app's folder (`apps/web`). */
export const UI_BUILD_REPORT = 'dist/ui-build.json'

/**
 * @param {{
 *   webDir: string,
 *   startUp?: { files?: number, jsGzipBytes?: number },
 *   views?: Record<string, { modules: string[], files?: number, jsGzipBytes?: number }>,
 *   eagerForbidden?: string[],
 * }} options `startUp`: the ceilings on what `index.html` loads, which only warn (files, gzip
 *   bytes of the app's and the kit's JavaScript — an installed plugin's share and its own chunk are not counted, nor
 *   the stylesheet); `views`: the same for a signed-in view, beyond the start-up set — `modules`
 *   are app-relative module paths whose lazy imports the view loads
 *   (`src/ui/pages/home-sections.ts`); `eagerForbidden`: libraries (package names) the app bans
 *   from every file `index.html` loads, beside the kit's own list (`recharts`, `drizzle-cube`,
 *   `react-markdown`): chunk discipline, so a warning in an app and a failure in the kit.
 */
export function uiBuildReport({ webDir, startUp, views = {}, eagerForbidden = [] }) {
  if (!Array.isArray(eagerForbidden) || eagerForbidden.some(n => typeof n !== 'string' || !n)) {
    throw new Error('uiBuildReport: eagerForbidden is a list of package names')
  }
  const repoRoot = path.resolve(webDir, '../..')
  const rel = id =>
    id.startsWith('\0') ? id : path.relative(repoRoot, id).split(path.sep).join('/')
  return {
    name: 'ui-build-report',
    // Every environment's: the drivers deduped, added to the app's own `resolve.dedupe`.
    config: () => driverDedupe(),
    // The client's bundle: the same build also writes the Worker (`@cloudflare/vite-plugin`), which
    // gets the driver check and its build of pino. In dev as in the build: the theme list reaches the page served
    // by `pnpm dev` too.
    applyToEnvironment: environment =>
      environment.name === 'client' ? true : [workerDriverCheck({ webDir }), workerPino()],
    transformIndexHtml: {
      order: 'pre',
      async handler(html) {
        const themes = await loadAppThemes(webDir)
        return themes ? applyThemeList(html, themes) : html
      },
    },
    async generateBundle(_options, bundle) {
      const chunks = []
      const seen = new Set()
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue
        const ids = out.moduleIds ?? Object.keys(out.modules)
        for (const id of ids) seen.add(id)
        chunks.push({
          file: out.fileName,
          name: out.name,
          isEntry: out.isEntry,
          isDynamicEntry: out.isDynamicEntry,
          facade: out.facadeModuleId ? rel(out.facadeModuleId) : null,
          imports: out.imports,
          dynamicImports: out.dynamicImports,
          css: [...(out.viteMetadata?.importedCss ?? [])],
          modules: ids.map(id => ({ id: rel(id), size: out.modules[id]?.renderedLength ?? 0 })),
        })
      }
      // Every module of the graph, not only those a chunk renders: a barrel the bundler dropped
      // (`zod/index.js`) still carries the static edge through it.
      const modules = {}
      for (const id of new Set([...seen, ...this.getModuleIds()])) {
        const info = this.getModuleInfo(id)
        if (!info) continue
        const entry = {}
        if (info.importers.length > 0) entry.importers = info.importers.map(rel)
        if (info.importedIds.length > 0) entry.imports = info.importedIds.map(rel)
        if (info.dynamicallyImportedIds.length > 0) {
          entry.dynamicImports = info.dynamicallyImportedIds.map(rel)
        }
        if (Object.keys(entry).length > 0) modules[rel(id)] = entry
      }
      const themes = await loadAppThemes(webDir)
      const report = {
        webDir: rel(path.resolve(webDir)),
        budget: { startUp: startUp ?? null, views },
        // The app's never-at-start libraries; `check-ui-bundle` adds the kit's own.
        eagerForbidden: [...new Set(eagerForbidden)],
        // The list the page must carry (`check-ui-bundle` reads the built `index.html` back); null
        // when the app has none.
        themes: themes ? themes.map(theme => theme.name) : null,
        chunks,
        modules,
      }
      const file = path.join(webDir, UI_BUILD_REPORT)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, `${JSON.stringify(report)}\n`)
    },
  }
}

/**
 * The Worker environment's half: the drivers its bundle holds are the copies the app resolves, or
 * the build fails (paths in the message repo-relative).
 */
function workerDriverCheck({ webDir }) {
  const repoRoot = `${path.resolve(webDir, '../..')}${path.sep}`
  return {
    name: 'ui-build-report:drivers',
    generateBundle(_options, bundle) {
      const ids = new Set(this.getModuleIds())
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue
        for (const id of out.moduleIds ?? Object.keys(out.modules)) ids.add(id)
      }
      const problems = driverPinProblems(ids, webDir)
      if (problems.length > 0) this.error(problems.join('\n').replaceAll(repoRoot, ''))
    },
  }
}

/**
 * pino's browser build in the Worker: `@cloudflare/vite-plugin` ignores a package's `browser` field,
 * so the Worker got the Node build, which never calls `browser.transmit`
 * (`platform.telemetry.logTransmit`) and carries a file writer and a worker-thread transport the
 * Worker cannot use. kit-core's `observability/logger.ts` is written for the browser one.
 *
 * `order: 'pre'` puts it before Vite's own resolver, which it then asks, so dev pre-bundles the file
 * as it does any dependency.
 */
function workerPino() {
  return {
    name: 'ui-build-report:pino',
    resolveId: {
      order: 'pre',
      filter: { id: /^pino$/ },
      handler(_source, importer, options) {
        return this.resolve('pino/browser.js', importer, { ...options, skipSelf: true })
      },
    },
  }
}
