import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { uiWatchIgnored } from '../../vite.config'

/**
 * A UI folder outside `src/ui` must be both SCANNED by Tailwind (`@source` in `ui/index.css`, or
 * a class used only there is never generated and the page renders unstyled) and WATCHED by Vite
 * (`server.watch.ignored`, or editing it never hot-reloads). Plugins keep their UI under
 * `src/plugins/<id>/ui/`, the app's domains under `src/<domain>/ui/` — any domain, including
 * one added after this test was written, with no edit to either file.
 */
const WEB = path.resolve(__dirname, '../..')
const SRC = path.join(WEB, 'src')

const isDir = (abs: string) => statSync(abs, { throwIfNoEntry: false })?.isDirectory() ?? false

function walk(abs: string): string[] {
  return readdirSync(abs, { withFileTypes: true }).flatMap(entry => {
    const child = path.join(abs, entry.name)
    return entry.isDirectory() ? walk(child) : [child]
  })
}

/** Every `src/<x>/ui/` and `src/plugins/<id>/ui/` folder on disk, apps/web-relative. */
function uiFolders(): string[] {
  const top = readdirSync(SRC).filter(name => name !== 'ui' && isDir(path.join(SRC, name, 'ui')))
  const plugins = readdirSync(path.join(SRC, 'plugins')).filter(name =>
    isDir(path.join(SRC, 'plugins', name, 'ui'))
  )
  return [...top.map(n => `src/${n}/ui`), ...plugins.map(n => `src/plugins/${n}/ui`)]
}

const rel = (abs: string) => path.relative(WEB, abs).split(path.sep).join('/')
const uiFiles = () =>
  uiFolders()
    .flatMap(folder => walk(path.join(WEB, folder)))
    .filter(f => /\.tsx?$/.test(f))
    .map(rel)

/** The file `@source` globs, resolved against `src/ui/` to apps/web-relative paths. */
function sourceGlobs(): string[] {
  const css = readFileSync(path.join(SRC, 'ui/index.css'), 'utf8')
  return [...css.matchAll(/^@source\s+"([^"]+)"\s*;/gm)].map(m => path.posix.join('src/ui', m[1]))
}

const scanned = (file: string) => sourceGlobs().some(glob => path.matchesGlob(file, glob))

const NEW_DOMAIN_UI = [
  'src/brand-new-domain/ui/index.ts',
  'src/brand-new-domain/ui/pages/NewPage.tsx',
  'src/brand-new-domain/ui/components/deep/Card.tsx',
]
const SERVER_SIDE = [
  'src/brand-new-domain/index.ts',
  'src/brand-new-domain/server/routes.ts',
  'src/brand-new-domain/db/schema.ts',
  'src/example-hr/server/routes.ts',
  'src/api/routes/health.ts',
  'src/db/schema/index.ts',
  'src/worker.ts',
  'node_modules/daisyui/index.js',
  'src/plugins/example-feature/server/index.ts',
]

describe('Tailwind scans every UI folder outside src/ui', () => {
  it('finds the domain UI folders the kit ships', () => {
    expect(uiFolders()).toEqual(
      expect.arrayContaining(['src/example-hr/ui', 'src/example-sales/ui'])
    )
  })

  it('scans every .ts/.tsx file in a domain or plugin ui/ folder', () => {
    const missing = uiFiles().filter(f => !scanned(f))
    expect(missing).toEqual([])
  })

  it('scans a domain added later, with no edit to index.css', () => {
    for (const f of NEW_DOMAIN_UI) expect(scanned(f), f).toBe(true)
  })

  it('never scans server code, schema or node_modules', () => {
    for (const f of SERVER_SIDE) expect(scanned(f), f).toBe(false)
  })
})

describe('Vite watches every UI folder outside src/ui', () => {
  const watched = (file: string) => !uiWatchIgnored(path.join(WEB, file))

  it('watches every file in a domain or plugin ui/ folder, and Vite root', () => {
    // Vite adds a file outside its root (src/ui) to the watcher when it serves it, one file at a
    // time, and keeps it only if this predicate lets it through.
    expect(uiFiles().filter(f => !watched(f))).toEqual([])
    expect(watched('src/ui')).toBe(true)
  })

  it('watches a domain added later, and the lists that wire it in', () => {
    for (const f of ['src/brand-new-domain/ui', ...NEW_DOMAIN_UI]) {
      expect(watched(f), f).toBe(true)
    }
    for (const f of ['src/app-ui.ts', 'src/units/ui.ts', 'src/plugins/ui.ts']) {
      expect(watched(f), f).toBe(true)
    }
  })

  it('leaves the Worker side to wrangler dev', () => {
    // node_modules is Vite's own business; src/plugins/** is watched whole, as it was before.
    const serverSide = SERVER_SIDE.filter(f => !/^(node_modules|src\/plugins)/.test(f))
    for (const f of [
      ...serverSide,
      'src/app.ts',
      'src/api/routes',
      'migrations/0001_init.sql',
      'docs/x.md',
    ]) {
      expect(watched(f), f).toBe(false)
    }
  })
})
