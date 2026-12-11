/**
 * The Worker build's report: a Vite plugin applied to the Worker environment that writes, beside
 * `dist/api` (never into it, so it is not uploaded), what `packages/kit-tools/bin/check-worker-bundle.mjs`
 * needs and cannot read from the emitted files alone — every chunk with a hash of its code, its
 * modules with their rendered bytes and the bytes of string and template literals in them, which module
 * imports which (statically and lazily), the app's startup budget, handed in from
 * `vite.config.ts`, the app's own file, and the plugins `.rocketflare.json` records as the app's
 * own (`appOwned`), whose startup code counts as the app's. The check then follows the static import graph from the
 * Worker's entry, attributes its code to units for the report, and holds the ban list
 * (CONCEPTS §10, "Worker startup").
 *
 * Module ids are repo-relative (`apps/web/src/worker.ts`,
 * `node_modules/.pnpm/hono@4.9.0/node_modules/hono/dist/index.js`); a virtual module keeps its id.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readKitManifest } from '../upgrade/release-manifest.mjs'
import { literalBytes } from './code-bytes.mjs'

/** Where the report is written, relative to the app's folder (`apps/web`): beside `dist/api`. */
export const WORKER_BUILD_REPORT = 'dist/worker-build.json'

/**
 * Libraries that may never be loaded at Worker startup: each is large, and each serves one route
 * or one job, so it is loaded with `import()` where it is used. A name is a package
 * (`react-dom/server` is the subpath export of `react-dom`; a package name alone bans all of it).
 * An app adds its own with `neverAtStartup`.
 */
export const NEVER_AT_STARTUP = Object.freeze([
  'react-dom/server',
  'pdf-lib',
  '@xmldom/xmldom',
  'xml-crypto',
  'xpath',
  'drizzle-cube/mcp-app-html',
])

/**
 * The plugins the checkout at `repoRoot` records as its own (a `plugin` surface with
 * `appOwned: true` in `.rocketflare.json`), sorted; none when there is no `.rocketflare.json`.
 */
export function appOwnedPluginIds(repoRoot) {
  const surfaces = readKitManifest(repoRoot)?.surfaces ?? []
  return surfaces
    .filter(s => s?.kind === 'plugin' && s.appOwned === true && typeof s.id === 'string')
    .map(s => s.id)
    .sort()
}

/**
 * Whether a library on the never-at-startup list at startup fails the build (`fail`) or is only
 * reported (`report`): `banMode`.
 */
const MODES = Object.freeze(['report', 'fail'])

/**
 * @param {{
 *   webDir: string,
 *   banMode?: 'report' | 'fail',
 *   neverAtStartup?: string[],
 * }} options `banMode`: `report` (the default this release, while published plugins still load a
 *   banned library at startup) prints a banned library found at startup, `fail` fails the build;
 *   `neverAtStartup`: libraries the app bans beside the kit's list. No byte figure is a limit: the
 *   limit that counts is Cloudflare's startup limit, watched at deploy and by `pnpm startup --cloud`.
 */
export function workerBuildReport({ webDir, banMode = 'report', neverAtStartup = [] }) {
  if (!MODES.includes(banMode))
    throw new Error(`workerBuildReport: banMode is ${MODES.join(' or ')}`)
  const repoRoot = path.resolve(webDir, '../..')
  const rel = id =>
    id.startsWith('\0') ? id : path.relative(repoRoot, id).split(path.sep).join('/')
  return {
    name: 'worker-build-report',
    apply: 'build',
    // The Worker's bundle only: the client's has its own report (`ui-build-report.mjs`).
    applyToEnvironment: environment => environment.name !== 'client',
    // After every other plugin has had the bundle: the hashes are of the code written to disk.
    writeBundle(options, bundle) {
      const chunks = []
      const seen = new Set()
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue
        const ids = out.moduleIds ?? Object.keys(out.modules)
        for (const id of ids) seen.add(id)
        chunks.push({
          file: out.fileName,
          isEntry: out.isEntry,
          isDynamicEntry: out.isDynamicEntry,
          facade: out.facadeModuleId ? rel(out.facadeModuleId) : null,
          sha256: createHash('sha256').update(out.code).digest('hex'),
          imports: out.imports,
          dynamicImports: out.dynamicImports,
          modules: ids.map(id => {
            const code = out.modules[id]?.code ?? ''
            return {
              id: rel(id),
              size: Buffer.byteLength(code),
              literals: literalBytes(code),
            }
          }),
        })
      }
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
      const report = {
        webDir: rel(path.resolve(webDir)),
        outDir: rel(path.resolve(options.dir ?? path.dirname(options.file ?? '.'))),
        budget: {
          banMode,
          neverAtStartup: [...new Set([...NEVER_AT_STARTUP, ...neverAtStartup])],
        },
        appOwnedPlugins: appOwnedPluginIds(repoRoot),
        chunks,
        modules,
      }
      // Beside the Worker's output (`dist/api` → `dist/worker-build.json`), where the check reads it.
      const file = options.dir
        ? path.join(path.dirname(path.resolve(options.dir)), path.basename(WORKER_BUILD_REPORT))
        : path.join(webDir, WORKER_BUILD_REPORT)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, `${JSON.stringify(report)}\n`)
    },
  }
}
