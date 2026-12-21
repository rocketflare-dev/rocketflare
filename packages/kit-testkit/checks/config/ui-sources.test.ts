import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { kitFile, kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import {
  listPackages,
  PACKAGE_SCOPE,
  UI_PACKAGES,
} from '@rocketflare/kit-tools/repository/source-roots'
import { devWatchIgnored } from '@rocketflare/kit-tools/setup/dev-worker'
import { describe, expect, it } from 'vitest'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { scanTimeout } from '../../src/setup/latency'

/**
 * A UI folder outside `src/ui` must be both SCANNED by Tailwind (`@source` in `ui/index.css`, or
 * a class used only there is never generated and the page renders unstyled) and WATCHED by Vite
 * (`server.watch.ignored`, `devWatchIgnored`, or editing it never hot-reloads). Plugins keep their UI under
 * `src/plugins/<id>/ui/`, the app's domains under `src/<domain>/ui/` — any domain, including
 * one added after this test was written, with no edit to either file.
 *
 * The kit's own UI is scanned by the kit's stylesheet, not the app's: `ui/styles/kit.css` carries
 * `@source` lines relative to itself, so its classes are generated wherever it is imported from
 * (in place today, from a `packages/kit-ui` package once the kit's UI moves). Every file of the
 * kit's UI must be under one of the kit stylesheet's own globs; the app's globs do not reach a
 * package.
 *
 * A kit check (the always tier), and an opinion: a page unstyled or not hot-reloaded breaks no
 * user's data, so in an app every finding is a `⚠ [kit-check] ui-sources` line; the kit fails on it.
 */
const WEB = WEB_ROOT
/** In the kit, the findings (expected empty); in an app, none, each written as a warning. */
const opinion = (problems: string[]) => kitChoice('ui-sources', problems)
const SRC = path.join(WEB, 'src')

const isDir = (abs: string) => statSync(abs, { throwIfNoEntry: false })?.isDirectory() ?? false

function walk(abs: string): string[] {
  return readdirSync(abs, { withFileTypes: true }).flatMap(entry => {
    const child = path.join(abs, entry.name)
    return entry.isDirectory() ? walk(child) : [child]
  })
}

/**
 * Every `src/<x>/ui/` and `src/plugins/<id>/ui/` folder on disk, and every plugin package's
 * `packages/plugin-<id>/src/ui/` (its engine's UI half, published or the app's own), apps/web-relative.
 */
function uiFolders(): string[] {
  const top = readdirSync(SRC).filter(name => name !== 'ui' && isDir(path.join(SRC, name, 'ui')))
  const plugins = readdirSync(path.join(SRC, 'plugins')).filter(name =>
    isDir(path.join(SRC, 'plugins', name, 'ui'))
  )
  const REPO = path.resolve(WEB, '../..')
  const packages = listPackages(REPO, { kinds: ['plugin'] })
    .map(p => path.join(REPO, p.dir, 'src/ui'))
    .filter(isDir)
    .map(rel)
  return [...top.map(n => `src/${n}/ui`), ...plugins.map(n => `src/plugins/${n}/ui`), ...packages]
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
// A plugin package's UI half lives outside apps/web; the app's stylesheet scans it, because a
// plugin package ships no stylesheet of its own (a class used only there would be missing).
const NEW_PLUGIN_PACKAGE_UI = [
  '../../packages/plugin-brand-new/src/ui/index.ts',
  '../../packages/plugin-brand-new/src/ui/components/Board.tsx',
  '../../packages/plugin-brand-new/src/ui/pages/deep/Panel.tsx',
]
const SERVER_SIDE = [
  'src/brand-new-domain/index.ts',
  'src/brand-new-domain/server/routes.ts',
  'src/brand-new-domain/db/schema.ts',
  'src/api/routes/health.ts',
  'src/db/schema/index.ts',
  'src/worker.ts',
  'node_modules/daisyui/index.js',
  'src/plugins/example-feature/server/index.ts',
  '../../packages/plugin-brand-new/src/server.ts',
  '../../packages/plugin-brand-new/src/services/thing.ts',
  '../../packages/plugin-brand-new/scaffold/ui/pages/Copy.tsx',
  '../../packages/plugin-brand-new/node_modules/dep/index.js',
  '../../packages/plugin-brand-new/tests/ui/Board.test.tsx',
]

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(
  uiFiles().length + kitFiles('kit-ui', { match: /\.tsx?$/ }).length,
  process.env
)

describe('Tailwind scans every UI folder outside src/ui', () => {
  it("finds the UI folder of every unit the app's UI lists import", () => {
    // `import … from './<domain>/ui'` in app-ui.ts, `'./<id>/ui'` in plugins/ui.ts (import lines
    // only, never a comment): whatever the app has installed.
    const imported = (file: string) =>
      [
        ...readFileSync(path.join(SRC, file), 'utf8').matchAll(
          /^import .* from '\.\/([^/']+)\/ui'$/gm
        ),
      ].map(m => m[1])
    const listed = [
      ...imported('app-ui.ts').map(id => `src/${id}/ui`),
      ...imported('plugins/ui.ts').map(id => `src/plugins/${id}/ui`),
    ]
    const found = uiFolders()
    expect(opinion(listed.filter(f => !found.includes(f)).map(f => `${f}: not found`))).toEqual([])
  })

  it(
    'scans every .ts/.tsx file in a domain or plugin ui/ folder',
    () => {
      const missing = uiFiles().filter(f => !scanned(f))
      expect(
        opinion(missing.map(f => `${f}: no @source glob in src/ui/index.css scans it (unstyled)`))
      ).toEqual([])
    },
    SCAN
  )

  it('scans a domain added later, with no edit to index.css', () => {
    expect(opinion(NEW_DOMAIN_UI.filter(f => !scanned(f)).map(f => `${f}: not scanned`))).toEqual(
      []
    )
  })

  it("scans a plugin package's UI, installed or added later, with no edit to index.css", () => {
    expect(
      opinion(NEW_PLUGIN_PACKAGE_UI.filter(f => !scanned(f)).map(f => `${f}: not scanned`))
    ).toEqual([])
  })

  it('never scans server code, schema or node_modules', () => {
    expect(opinion(SERVER_SIDE.filter(scanned).map(f => `${f}: scanned by Tailwind`))).toEqual([])
  })
})

describe('Vite watches the UI and the Worker, and nothing neither reads', () => {
  const ignored = devWatchIgnored({ webDir: WEB })
  const watched = (file: string) => !ignored(path.join(WEB, file))

  it('watches every file in a domain or plugin ui/ folder, and Vite root', () => {
    const unwatched = [...uiFiles(), 'src/ui'].filter(f => !watched(f))
    expect(opinion(unwatched.map(f => `${f}: not watched by Vite`))).toEqual([])
  })

  it('watches a domain added later, and the lists that wire it in', () => {
    const files = [
      'src/brand-new-domain/ui',
      ...NEW_DOMAIN_UI,
      'src/app-ui.ts',
      'src/units/ui.ts',
      'src/plugins/ui.ts',
    ]
    expect(opinion(files.filter(f => !watched(f)).map(f => `${f}: not watched`))).toEqual([])
  })

  it("watches the Worker's sources too: it runs inside the same server", () => {
    const serverSide = SERVER_SIDE.filter(f => !f.startsWith('node_modules'))
    const files = [...serverSide, 'src/app.ts', 'src/api/routes', 'wrangler.toml']
    // A package's file is outside apps/web: never skipped.
    expect(
      opinion(
        [...files, '../../packages/kit-core/src/x.ts']
          .filter(f => !watched(f))
          .map(f => `${f}: not watched`)
      )
    ).toEqual([])
  })

  it('skips the build output, local state, migrations, tests and docs', () => {
    for (const f of [
      'dist/ui/index.html',
      'dist/api/worker.js',
      '.wrangler/state/v3/x',
      'migrations/0001_init.sql',
      'tests/api/x.test.ts',
      'docs/x.md',
    ]) {
      expect(opinion(watched(f) ? [`${f}: watched`] : [])).toEqual([])
    }
  })
})

/** `@source` file globs of one stylesheet, resolved against its folder (repo- or app-relative). */
function ownSourceGlobs(cssPath: string, css: string): string[] {
  const dir = path.posix.dirname(cssPath)
  return [...css.matchAll(/^@source\s+"([^"]+)"\s*;/gm)].map(m => path.posix.join(dir, m[1]))
}

/**
 * The files of a UI package that none of its own stylesheets scans. `files` are the package's
 * .ts/.tsx sources and `stylesheets` its .css files with their text, all in one path space.
 */
function unscannedFiles(
  files: string[],
  stylesheets: Array<{ path: string; text: string }>
): string[] {
  const globs = stylesheets.flatMap(s => ownSourceGlobs(s.path, s.text))
  return files.filter(f => !globs.some(g => path.posix.matchesGlob(f, g)))
}

describe("the kit's UI is scanned by the kit's own stylesheet", () => {
  it(
    'every .ts/.tsx of kit-ui, outside the pages, is under a kit.css glob',
    () => {
      const REPO = path.resolve(WEB, '../..')
      // kit-ui's own files, in place or moved; never the app's pages, brand or stylesheets.
      const files = kitFiles('kit-ui', { match: /\.tsx?$/ })
      expect(files.length).toBeGreaterThan(150)
      const kitCss = kitFile('kit-ui/styles/kit.css')
      const text = readFileSync(path.join(REPO, kitCss), 'utf8')
      expect(opinion(unscannedFiles(files, [{ path: kitCss, text }]))).toEqual([])
    },
    SCAN
  )

  it(
    'as a package: every source file of each UI package present is under its own globs',
    () => {
      const REPO = path.resolve(WEB, '../..')
      for (const name of UI_PACKAGES) {
        const src = path.join(REPO, 'packages', name, 'src')
        if (!isDir(src)) continue
        const all = walk(src).map(f => path.relative(REPO, f).split(path.sep).join('/'))
        const stylesheets = all
          .filter(f => f.endsWith('.css'))
          .map(f => ({ path: f, text: readFileSync(path.join(REPO, f), 'utf8') }))
        expect(stylesheets.length, `${name} ships a stylesheet`).toBeGreaterThan(0)
        expect(
          opinion(
            unscannedFiles(
              all.filter(f => /\.tsx?$/.test(f)),
              stylesheets
            )
          ),
          name
        ).toEqual([])
      }
    },
    SCAN
  )

  it('lists every package that carries class names as a UI package, and the app imports each', () => {
    // Tailwind generates a class only from a file some stylesheet scans. A package with JSX or a
    // `className` that is not a UI package has no stylesheet of its own scanning it, and the app's
    // globs never reach a package: its classes would be missing from the CSS with no error.
    const REPO = path.resolve(WEB, '../..')
    const present = listPackages(REPO, { kinds: ['kit'] })
    expect(present.length).toBeGreaterThan(0)
    const styled = present
      // kit-tools ships no UI: its `className` is a Durable Object's class (a plugin's binding).
      .filter(p => p.name !== 'kit-tools')
      // kit-examples' UI reaches no app's bundle: an app copies an example, and its own globs
      // scan the copy (`src/<domain>/ui/`).
      .filter(p => p.name !== 'kit-examples')
      .filter(p => isDir(path.join(REPO, p.dir, 'src')))
      .filter(p =>
        walk(path.join(REPO, p.dir, 'src')).some(
          f =>
            f.endsWith('.tsx') || (/\.ts$/.test(f) && /\bclassName\b/.test(readFileSync(f, 'utf8')))
        )
      )
      .map(p => p.name)
    expect(styled.length).toBeGreaterThan(0)
    expect(styled.filter(name => !UI_PACKAGES.includes(name))).toEqual([])
    const css = readFileSync(path.join(SRC, 'ui/index.css'), 'utf8')
    const missing = styled.filter(
      name => !css.includes(`@import "${PACKAGE_SCOPE}${name}/styles.css";`)
    )
    expect(
      opinion(missing.map(name => `ui/index.css does not import ${name}'s stylesheet (unstyled)`))
    ).toEqual([])
  })

  it('finds a package folder its stylesheet does not scan (fixture)', () => {
    const stylesheets = [
      {
        path: 'packages/kit-ui/src/styles/kit.css',
        text: '@source "../components/**/*.{ts,tsx}";\n@source "../hooks/**/*.{ts,tsx}";\n',
      },
    ]
    const files = [
      'packages/kit-ui/src/components/shared/Panel.tsx',
      'packages/kit-ui/src/hooks/useThing.ts',
      'packages/kit-ui/src/blocks/NewBlock.tsx',
    ]
    expect(unscannedFiles(files, stylesheets)).toEqual(['packages/kit-ui/src/blocks/NewBlock.tsx'])
    // The app's globs do not stand in for the package's own.
    expect(
      unscannedFiles(files, [
        { path: 'apps/web/src/ui/index.css', text: '@source "./**/*.{ts,tsx}";' },
      ])
    ).toEqual(files)
  })
})
