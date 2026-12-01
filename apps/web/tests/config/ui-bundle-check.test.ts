/**
 * `scripts/check-ui-bundle.mjs` over fixture builds. The eager entry is the chunk `index.html`
 * loads, not "the chunk named `index-*`": Rollup names a shared chunk after its own entry module,
 * so a dependency whose entry file is `index.js` (react-markdown, imported by two lazy pages)
 * becomes a second `index-<hash>.js`. From the build's report beside `dist/ui`: one copy of each
 * shared library, and the start-up and view ceilings, with an installed plugin's share left out.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkUiBundle, measureUiBundle } from '../../scripts/check-ui-bundle.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface FixtureChunk {
  file: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  facade?: string
  imports?: string[]
  css?: string[]
  modules?: { id: string; size: number }[]
}

interface Report {
  budget?: {
    startUp: { files: number; gzipBytes: number } | null
    views?: Record<string, { modules: string[]; files: number; gzipBytes: number }>
  }
  chunks?: FixtureChunk[]
  modules?: Record<string, { importers?: string[]; dynamicImports?: string[] }>
}

const LIBERAL = { startUp: { files: 100, gzipBytes: 10_000_000 }, views: {} }

/**
 * A `dist/ui` whose `index.html` loads `entry` (and preloads `vendor-Ab12.js`), with `chunks`
 * (file → source) in `assets/`, and the build report beside it: by default one chunk per file,
 * one module each, the entry importing the vendor chunk, under a budget nothing exceeds. `report`
 * replaces any part of it; `null` writes none.
 */
function build(entry: string, chunks: Record<string, string>, report: Report | null = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'ui-bundle-'))
  made.push(root)
  const dist = path.join(root, 'ui')
  mkdirSync(path.join(dist, 'assets'), { recursive: true })
  writeFileSync(
    path.join(dist, 'index.html'),
    `<!doctype html><html><head>
    <script src="/assets/theme-init.js"></script>
    <script type="module" crossorigin src="/assets/${entry}"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-Ab12.js">
    </head><body><div id="root"></div></body></html>`
  )
  // `theme-init.js` is the classic (non-module) script the real `index.html` loads before the app.
  const files: Record<string, string> = {
    'RunPage-Zz99.js': 'run',
    'theme-init.js': 'theme',
    'vendor-Ab12.js': 'react',
    ...chunks,
  }
  for (const [file, source] of Object.entries(files)) {
    writeFileSync(path.join(dist, 'assets', file), source)
  }
  if (report === null) return dist
  const defaults: FixtureChunk[] = Object.entries(files)
    .filter(([f]) => f.endsWith('.js') && f !== 'theme-init.js')
    .map(([f, source]) => ({
      file: `assets/${f}`,
      isEntry: f === entry,
      imports: f === entry ? ['assets/vendor-Ab12.js'] : [],
      modules: [{ id: `apps/web/src/ui/${f.replace(/-\w+\.js$/, '.ts')}`, size: source.length }],
    }))
  const full = {
    webDir: 'apps/web',
    budget: report.budget ?? LIBERAL,
    chunks: (report.chunks ?? defaults).map(c => ({
      name: c.file,
      isEntry: false,
      isDynamicEntry: false,
      facade: null,
      imports: [],
      dynamicImports: [],
      css: [],
      modules: [],
      ...c,
    })),
    modules: report.modules ?? {},
  }
  writeFileSync(path.join(root, 'ui-build.json'), JSON.stringify(full))
  return dist
}

describe('check-ui-bundle: the eager entry chunk', () => {
  it('holds when a lazy shared chunk is also named index-*', () => {
    const dist = build('index-Entry1.js', {
      'index-Entry1.js': 'the shell',
      'index-Shared2.js': 'react-markdown lives here, lazily',
    })
    expect(checkUiBundle(dist)).toEqual([])
  })

  it('still finds a forbidden dependency in the real entry beside another index-* chunk', () => {
    const dist = build('index-Entry1.js', {
      'index-Entry1.js': 'the shell, with recharts',
      'index-Shared2.js': 'lazy',
    })
    expect(checkUiBundle(dist)).toEqual(['the eager entry chunk carries recharts'])
  })

  it('reads the entry index.html names, whatever it is called', () => {
    const dist = build('main-Entry1.js', { 'main-Entry1.js': 'shell with drizzle-cube' })
    expect(checkUiBundle(dist)).toEqual(['the eager entry chunk carries drizzle-cube'])
  })

  it('says so when index.html loads no script', () => {
    const dist = build('index-Entry1.js', { 'index-Entry1.js': 'shell' })
    writeFileSync(path.join(dist, 'index.html'), '<!doctype html><html></html>')
    expect(checkUiBundle(dist)).toEqual(['expected one eager entry chunk, found 0'])
  })
})

describe('check-ui-bundle: the build report', () => {
  it('is required, and must be this build’s', () => {
    const missing = build('index-Entry1.js', { 'index-Entry1.js': 'shell' }, null)
    expect(checkUiBundle(missing)).toEqual([
      expect.stringMatching(/ui-build\.json does not exist — add uiBuildReport\(\)/),
    ])
    const stale = build(
      'index-Entry1.js',
      { 'index-Entry1.js': 'shell' },
      { chunks: [{ file: 'assets/index-Old0.js', isEntry: true }] }
    )
    expect(checkUiBundle(stale)).toEqual([expect.stringMatching(/is not the report of this build/)])
  })
})

describe('check-ui-bundle: one copy of each shared library', () => {
  const store = (lib: string, version: string, file = 'index.js') =>
    `node_modules/.pnpm/${lib}@${version}/node_modules/${lib}/${file}`

  it('counts install folders among the module ids, wherever the modules landed', () => {
    const chunks = (react2: string): FixtureChunk[] => [
      {
        file: 'assets/index-Entry1.js',
        isEntry: true,
        modules: [
          { id: 'apps/web/src/ui/main.tsx', size: 10 },
          { id: store('react', '19.3.1'), size: 10 },
          { id: store('react-dom', '19.3.1'), size: 10 },
        ],
      },
      { file: 'assets/vendor-Ab12.js', modules: [{ id: react2, size: 10 }] },
    ]
    const one = build(
      'index-Entry1.js',
      { 'index-Entry1.js': 'shell' },
      {
        chunks: chunks(store('react', '19.3.1', 'cjs/react.production.js')),
      }
    )
    expect(checkUiBundle(one)).toEqual([])
    const two = build(
      'index-Entry1.js',
      { 'index-Entry1.js': 'shell' },
      {
        chunks: chunks(store('react', '18.3.1')),
      }
    )
    expect(checkUiBundle(two)).toEqual([
      '2 copies of react in the bundle: node_modules/.pnpm/react@18.3.1/node_modules/react, node_modules/.pnpm/react@19.3.1/node_modules/react',
    ])
  })
})

describe('check-ui-bundle: the start-up budget', () => {
  const entry = 'index-Entry1.js'
  // Incompressible bytes, so a ceiling in gzip bytes is easy to place in a fixture.
  const noise = (n: number, seed: number) => {
    let x = seed
    return Array.from({ length: n }, () => {
      x = (x * 1103515245 + 12345) % 2147483648
      return String.fromCharCode(33 + (x % 90))
    }).join('')
  }

  it('counts every file index.html loads: entry, preloads, stylesheets and classic scripts', () => {
    const dist = build(entry, { [entry]: 'shell' })
    const m = measureUiBundle(dist)
    if ('problem' in m) throw new Error(m.problem)
    expect(m.startUp.files).toBe(3)
    const tight = build(
      entry,
      { [entry]: 'shell' },
      {
        budget: { startUp: { files: 2, gzipBytes: 10_000 } },
      }
    )
    expect(checkUiBundle(tight)).toEqual([
      'the start-up set (what index.html loads) loads 3 files, above its ceiling of 2',
    ])
  })

  it('fails above the gzip ceiling, and leaves an installed plugin’s share out of it', () => {
    const app = noise(4000, 1)
    const plugin = noise(4000, 2)
    const chunks = (pluginId: string): FixtureChunk[] => [
      {
        file: `assets/${entry}`,
        isEntry: true,
        modules: [
          { id: 'apps/web/src/ui/App.tsx', size: app.length },
          { id: pluginId, size: plugin.length },
        ],
      },
      // An icon only the plugin's nav entry imports: the plugin's too.
      {
        file: 'assets/vendor-Ab12.js',
        modules: [{ id: 'node_modules/.pnpm/icons@1/node_modules/icons/Star.js', size: 5 }],
      },
    ]
    const modules = (pluginId: string) => ({
      'node_modules/.pnpm/icons@1/node_modules/icons/Star.js': { importers: [pluginId] },
    })
    const budget = { startUp: { files: 3, gzipBytes: 4000 } }
    const withPlugin = build(
      entry,
      { [entry]: app + plugin },
      {
        budget,
        chunks: chunks('apps/web/src/plugins/orders/ui.ts'),
        modules: modules('apps/web/src/plugins/orders/ui.ts'),
      }
    )
    const m = measureUiBundle(withPlugin)
    if ('problem' in m) throw new Error(m.problem)
    expect(m.startUp.gzipBytes).toBeGreaterThan(4000)
    expect(m.startUp.kitGzipBytes).toBeLessThan(4000)
    expect(checkUiBundle(withPlugin)).toEqual([])
    // The same bytes as the app's own code fail: the plugin API folder is the kit's, not a plugin.
    const asApp = build(
      entry,
      { [entry]: app + plugin },
      {
        budget,
        chunks: chunks('apps/web/src/plugins/api/ui.ts'),
        modules: modules('apps/web/src/plugins/api/ui.ts'),
      }
    )
    expect(checkUiBundle(asApp)).toEqual([
      expect.stringMatching(
        /^the start-up set \(what index.html loads\) loads \d+ gzip bytes, above its ceiling of 4000$/
      ),
    ])
  })

  it('measures a view beyond the start-up set: its lazy chunks, their imports and their CSS', () => {
    const files = {
      [entry]: 'shell',
      'HomeRuns-A1.js': 'runs',
      'HomeDocs-B2.js': 'docs',
      'shared-C3.js': 'shared by both',
      'OrdersCard-D4.js': 'a plugin’s home card',
      'HomeDocs-B2.css': '.docs{}',
    }
    const sections = 'apps/web/src/ui/pages/home-sections.ts'
    const chunks: FixtureChunk[] = [
      {
        file: `assets/${entry}`,
        isEntry: true,
        imports: ['assets/vendor-Ab12.js'],
        modules: [{ id: sections, size: 5 }],
      },
      { file: 'assets/vendor-Ab12.js' },
      {
        file: 'assets/HomeRuns-A1.js',
        isDynamicEntry: true,
        facade: 'apps/web/src/ui/pages/agents/HomeRuns.tsx',
        imports: ['assets/shared-C3.js', `assets/${entry}`],
      },
      {
        file: 'assets/HomeDocs-B2.js',
        isDynamicEntry: true,
        facade: 'apps/web/src/ui/pages/documents/HomeDocs.tsx',
        imports: ['assets/shared-C3.js'],
        css: ['assets/HomeDocs-B2.css'],
      },
      { file: 'assets/shared-C3.js' },
      {
        file: 'assets/OrdersCard-D4.js',
        isDynamicEntry: true,
        facade: 'apps/web/src/plugins/orders/ui/OrdersCard.tsx',
      },
    ]
    const modules = {
      [sections]: {
        dynamicImports: [
          'apps/web/src/ui/pages/agents/HomeRuns.tsx',
          'apps/web/src/ui/pages/documents/HomeDocs.tsx',
          'apps/web/src/plugins/orders/ui/OrdersCard.tsx',
        ],
      },
    }
    const view = (filesCeiling: number) =>
      build(entry, files, {
        budget: {
          startUp: null,
          views: {
            home: {
              modules: ['src/ui/pages/home-sections.ts'],
              files: filesCeiling,
              gzipBytes: 9999,
            },
          },
        },
        chunks,
        modules,
      })
    const m = measureUiBundle(view(4))
    if ('problem' in m) throw new Error(m.problem)
    // Two sections, the chunk they share, one stylesheet: not the entry, not the plugin's card.
    expect(m.views.home).toMatchObject({ files: 4 })
    expect(checkUiBundle(view(4))).toEqual([])
    expect(checkUiBundle(view(3))).toEqual([
      'the home view, beyond the start-up set, loads 4 files, above its ceiling of 3',
    ])
  })

  it('says so when a view names a module the build does not contain', () => {
    const dist = build(
      entry,
      { [entry]: 'shell' },
      {
        budget: {
          startUp: null,
          views: { home: { modules: ['src/ui/pages/gone.ts'], files: 1, gzipBytes: 1 } },
        },
      }
    )
    expect(checkUiBundle(dist)).toEqual([
      'view home names apps/web/src/ui/pages/gone.ts, which the build does not contain',
    ])
  })
})
