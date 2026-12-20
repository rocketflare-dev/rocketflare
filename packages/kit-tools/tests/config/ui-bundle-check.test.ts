/**
 * `packages/kit-tools/bin/check-ui-bundle.mjs` over fixture builds. The eager entry is the chunk `index.html`
 * loads, not "the chunk named `index-*`": Rollup names a shared chunk after its own entry module,
 * so a dependency whose entry file is `index.js` (react-markdown, imported by two lazy pages)
 * becomes a second `index-<hash>.js`. From the build's report beside `dist/ui`: one copy of each
 * shared library, the start-up and view ceilings with an installed plugin's share left out, and
 * nothing misplaced at start (a lazy-only module, a plugin's module in the entry).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkUiBundle, measureUiBundle, runUiBundleCheck } from '../../bin/check-ui-bundle.mjs'
import { UI_BUILD_REPORT, uiBuildReport } from '../../src/design/ui-build-report.mjs'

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
    startUp: { files?: number; jsGzipBytes?: number } | null
    views?: Record<string, { modules: string[]; files?: number; jsGzipBytes?: number }>
  }
  chunks?: FixtureChunk[]
  modules?: Record<string, { importers?: string[]; imports?: string[]; dynamicImports?: string[] }>
  /** The theme names the build read (`uiBuildReport`); `null`, none found. */
  themes?: string[] | null
  /** The app's never-at-start libraries (`uiBuildReport({ eagerForbidden })`). */
  eagerForbidden?: string[]
}

const LIBERAL = { startUp: { files: 100, jsGzipBytes: 10_000_000 }, views: {} }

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
    ...(report.themes !== undefined && { themes: report.themes }),
    ...(report.eagerForbidden !== undefined && { eagerForbidden: report.eagerForbidden }),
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

  it('only warns of a heavy library in the entry in an app; protobuf anywhere still fails', () => {
    const dist = build('index-Entry1.js', {
      'index-Entry1.js': 'the shell, with recharts',
      'Chat-Lazy3.js': 'lazy chat with @ag-ui/proto',
    })
    const warnings: string[] = []
    expect(checkUiBundle(dist, { budget: 'warn', warnings })).toEqual([
      'Chat-Lazy3.js ships @ag-ui/proto',
    ])
    expect(warnings).toEqual(['the eager entry chunk carries recharts'])
  })

  it('finds a forbidden library in a preloaded vendor chunk, by name or by module id', () => {
    // `vite.config.ts` groups every start-up node_modules module into `vendor`: a static import
    // of a forbidden library lands there, not in the entry.
    const named = build('index-Entry1.js', {
      'index-Entry1.js': 'shell',
      'vendor-Ab12.js': 'react, recharts, react-markdown',
    })
    expect(checkUiBundle(named)).toEqual([
      'the start-up chunk vendor-Ab12.js carries recharts',
      'the start-up chunk vendor-Ab12.js carries react-markdown',
    ])
    const byId = build(
      'index-Entry1.js',
      { 'index-Entry1.js': 'shell' },
      {
        chunks: [
          { file: 'assets/index-Entry1.js', isEntry: true, imports: ['assets/vendor-Ab12.js'] },
          {
            file: 'assets/vendor-Ab12.js',
            modules: [
              { id: 'node_modules/.pnpm/drizzle-cube@1/node_modules/drizzle-cube/x.js', size: 9 },
            ],
          },
        ],
      }
    )
    expect(checkUiBundle(byId)).toEqual(['the start-up chunk vendor-Ab12.js carries drizzle-cube'])
    // A lazy chunk may carry it.
    const lazy = build('index-Entry1.js', {
      'index-Entry1.js': 'shell',
      'Charts-Lazy4.js': 'recharts',
    })
    expect(checkUiBundle(lazy)).toEqual([])
  })

  it('adds the app’s own libraries (eagerForbidden), warning in an app as the kit’s do', () => {
    const files = {
      'index-Entry1.js': 'shell',
      'vendor-Ab12.js': 'react',
      'Sign-Lazy5.js': 'lazy @noble/curves',
    }
    const chunks = (vendorLib: string): FixtureChunk[] => [
      { file: 'assets/index-Entry1.js', isEntry: true, imports: ['assets/vendor-Ab12.js'] },
      {
        file: 'assets/vendor-Ab12.js',
        modules: [{ id: `node_modules/.pnpm/x@1/node_modules/${vendorLib}/index.js`, size: 5 }],
      },
      {
        file: 'assets/Sign-Lazy5.js',
        isDynamicEntry: true,
        modules: [{ id: 'node_modules/.pnpm/y@1/node_modules/@noble/curves/ed.js', size: 5 }],
      },
    ]
    const eagerForbidden = ['@noble/curves', '@passwordless-id/webauthn']
    const atStart = build('index-Entry1.js', files, {
      chunks: chunks('@passwordless-id/webauthn'),
      eagerForbidden,
    })
    expect(checkUiBundle(atStart)).toEqual([
      'the start-up chunk vendor-Ab12.js carries @passwordless-id/webauthn',
    ])
    const warnings: string[] = []
    expect(checkUiBundle(atStart, { budget: 'warn', warnings })).toEqual([])
    expect(warnings).toEqual([
      'the start-up chunk vendor-Ab12.js carries @passwordless-id/webauthn',
    ])
    // Lazily loaded, it holds; without the app's list, nothing is said of it.
    expect(
      checkUiBundle(build('index-Entry1.js', files, { chunks: chunks('react'), eagerForbidden }))
    ).toEqual([])
    expect(
      checkUiBundle(
        build('index-Entry1.js', files, { chunks: chunks('@passwordless-id/webauthn') })
      )
    ).toEqual([])
  })

  it('fails on a missing entry or a stale report even in an app', () => {
    const dist = build('index-Entry1.js', { 'index-Entry1.js': 'shell' })
    writeFileSync(path.join(dist, 'index.html'), '<!doctype html><html></html>')
    expect(checkUiBundle(dist, { budget: 'warn', warnings: [] })).toEqual([
      'expected one eager entry chunk, found 0',
    ])
    const stale = build(
      'index-Entry1.js',
      { 'index-Entry1.js': 'shell' },
      { chunks: [{ file: 'assets/index-Old0.js', isEntry: true }] }
    )
    expect(checkUiBundle(stale, { budget: 'warn', warnings: [] })).toEqual([
      expect.stringMatching(/is not the report of this build/),
    ])
  })
})

describe('uiBuildReport: the app’s never-at-start libraries', () => {
  it('carries eagerForbidden into the report, and refuses anything but package names', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'ui-report-'))
    made.push(webDir)
    const plugin = uiBuildReport({ webDir, eagerForbidden: ['@noble/curves', '@noble/curves'] })
    const generate = plugin.generateBundle as unknown as (
      this: unknown,
      options: unknown,
      bundle: Record<string, unknown>
    ) => Promise<void>
    await generate.call({ getModuleIds: () => [], getModuleInfo: () => null }, {}, {})
    const report = JSON.parse(readFileSync(path.join(webDir, UI_BUILD_REPORT), 'utf8'))
    expect(report.eagerForbidden).toEqual(['@noble/curves'])
    expect(() => uiBuildReport({ webDir, eagerForbidden: [''] })).toThrow(/eagerForbidden/)
  })
})

describe('check-ui-bundle: the run workspace', () => {
  it('is its own chunk, unless the app has no run page', () => {
    const dist = build('index-Entry1.js', { 'index-Entry1.js': 'shell' })
    rmSync(path.join(dist, 'assets', 'RunPage-Zz99.js'))
    expect(checkUiBundle(dist)).toEqual([
      'the run workspace is not its own lazy chunk (RunPage-*.js)',
    ])
    expect(checkUiBundle(dist, { runPage: false })).toEqual([])
  })

  it('only warns when it is not its own chunk in an app (budget: warn)', () => {
    const dist = build('index-Entry1.js', { 'index-Entry1.js': 'shell' })
    rmSync(path.join(dist, 'assets', 'RunPage-Zz99.js'))
    const warnings: string[] = []
    expect(checkUiBundle(dist, { budget: 'warn', warnings })).toEqual([])
    expect(warnings).toEqual(['the run workspace is not its own lazy chunk (RunPage-*.js)'])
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

describe('check-ui-bundle: the theme list on the built index.html', () => {
  /** A build whose report read `themes`, its page's `<html>` carrying `attributes`. */
  const themed = (themes: string[] | null, attributes: string) => {
    const dist = build('index-Entry1.js', { 'index-Entry1.js': 'shell' }, { themes })
    const file = path.join(dist, 'index.html')
    writeFileSync(file, readFileSync(file, 'utf8').replace('<html>', `<html${attributes}>`))
    return dist
  }
  const LIST =
    ' data-theme="acme-day" data-themes="acme-day acme-night" data-theme-dark="acme-night"'

  it('holds when the page carries the list the build read', () => {
    expect(checkUiBundle(themed(['acme-day', 'acme-night'], LIST))).toEqual([])
  })

  it('fails in the kit when the page carries none, or another list', () => {
    expect(checkUiBundle(themed(['acme-day', 'acme-night'], ''))).toEqual([
      expect.stringMatching(/^the built index\.html carries no theme list/),
    ])
    expect(checkUiBundle(themed(['acme-day', 'acme-night', 'acme-contrast'], LIST))).toEqual([
      expect.stringMatching(/carries the themes acme-day acme-night, not/),
    ])
  })

  it('only warns in an app (budget: warn), and when the build found no list', () => {
    const warnings: string[] = []
    expect(checkUiBundle(themed(['acme-day'], ''), { budget: 'warn', warnings })).toEqual([])
    expect(checkUiBundle(themed(null, ''), { budget: 'warn', warnings })).toEqual([])
    expect(warnings).toEqual([
      expect.stringMatching(/^the built index\.html carries no theme list/),
      expect.stringMatching(/^the build found no theme list \(src\/ui\/themes\.ts\)/),
    ])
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
    const copies = [
      '2 copies of react in the bundle: node_modules/.pnpm/react@18.3.1/node_modules/react, node_modules/.pnpm/react@19.3.1/node_modules/react',
    ]
    expect(checkUiBundle(two)).toEqual(copies)
    // A second copy fails in an app too: it is a broken build, not a budget.
    expect(checkUiBundle(two, { budget: 'warn', warnings: [] })).toEqual(copies)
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
        budget: { startUp: { files: 2, jsGzipBytes: 10_000 } },
      }
    )
    const warnings: string[] = []
    expect(checkUiBundle(tight, { warnings })).toEqual([])
    expect(warnings).toEqual([
      expect.stringMatching(
        /^the start-up set \(what index.html loads\) loads 3 files, above its ceiling of 2: it loads assets\/theme-init\.js \(\d+ B gzip\), assets\/index-Entry1\.js \(\d+ B gzip\), assets\/vendor-Ab12\.js \(\d+ B gzip\)$/
      ),
    ])
  })

  it('only warns above a ceiling, in the kit (budget: fail) as in an app (budget: warn)', () => {
    const tight = build(
      entry,
      { [entry]: 'shell' },
      { budget: { startUp: { files: 2, jsGzipBytes: 10_000 } } }
    )
    for (const budget of ['fail', 'warn'] as const) {
      const warnings: string[] = []
      expect(checkUiBundle(tight, { budget, warnings })).toEqual([])
      expect(warnings).toEqual([
        expect.stringMatching(
          /^the start-up set \(what index.html loads\) loads 3 files, above its ceiling of 2: it loads /
        ),
      ])
    }
  })

  it('exits 0 over a ceiling, printing a ⚠ line with the measure, the ceiling and the files', () => {
    const over = build(
      entry,
      { [entry]: 'shell' },
      { budget: { startUp: { files: 2, jsGzipBytes: 1 } } }
    )
    const out: string[] = []
    const err: string[] = []
    const code = runUiBundleCheck(over, {
      runPage: false,
      budget: 'fail',
      log: l => out.push(l),
      error: l => err.push(l),
    })
    expect(code).toBe(0)
    expect(err).toEqual([])
    const warned = out.filter(l => l.trimStart().startsWith('⚠'))
    expect(warned).toHaveLength(2)
    expect(warned[0]).toMatch(/loads 3 files, above its ceiling of 2: it loads .*index-Entry1\.js/)
    expect(warned[1]).toMatch(
      /loads \d+ gzip bytes of JavaScript, above its ceiling of 1: it loads .*A warning, never a failure/
    )
  })

  it('warns above the gzip ceiling, and leaves an installed plugin’s share out of it', () => {
    const app = noise(4000, 1)
    const plugin = noise(4000, 2)
    // The plugin's eager entry in a chunk of its own beside the app's kit code, as the `plugins`
    // group cuts it: neither its bytes nor the file count against the app.
    const chunks = (pluginId: string): FixtureChunk[] => [
      {
        file: `assets/${entry}`,
        isEntry: true,
        facade: 'apps/web/src/ui/App.tsx',
        modules: [{ id: 'apps/web/src/ui/App.tsx', size: app.length }],
      },
      {
        file: 'assets/vendor-Ab12.js',
        modules: [
          { id: pluginId, size: plugin.length },
          // An icon only the plugin's nav entry imports: the plugin's too.
          { id: 'node_modules/.pnpm/icons@1/node_modules/icons/Star.js', size: 5 },
        ],
      },
    ]
    const modules = (pluginId: string) => ({
      'apps/web/src/ui/App.tsx': { imports: [pluginId] },
      [pluginId]: { imports: ['node_modules/.pnpm/icons@1/node_modules/icons/Star.js'] },
      'node_modules/.pnpm/icons@1/node_modules/icons/Star.js': { importers: [pluginId] },
    })
    const budget = { startUp: { files: 3, jsGzipBytes: 4000 } }
    const withPlugin = build(
      entry,
      { [entry]: app, 'vendor-Ab12.js': plugin },
      {
        budget: { startUp: { files: 2, jsGzipBytes: 4000 } },
        chunks: chunks('apps/web/src/plugins/orders/ui.ts'),
        modules: modules('apps/web/src/plugins/orders/ui.ts'),
      }
    )
    const m = measureUiBundle(withPlugin)
    if ('problem' in m) throw new Error(m.problem)
    expect(m.startUp.gzipBytes).toBeGreaterThan(4000)
    expect(m.startUp.kitGzipBytes).toBeLessThan(4000)
    // theme-init and the entry; the plugins' chunk is theirs.
    expect(m.startUp.files).toBe(2)
    expect(checkUiBundle(withPlugin)).toEqual([])
    // The same bytes as the app's own code fail: the plugin API folder is the kit's, not a plugin.
    const asApp = build(
      entry,
      { [entry]: app, 'vendor-Ab12.js': plugin },
      {
        budget,
        chunks: chunks('apps/web/src/plugins/api/ui.ts'),
        modules: modules('apps/web/src/plugins/api/ui.ts'),
      }
    )
    const warnings: string[] = []
    expect(checkUiBundle(asApp, { warnings })).toEqual([])
    expect(warnings).toEqual([
      expect.stringMatching(
        /^the start-up set \(what index.html loads\) loads \d+ gzip bytes of JavaScript, above its ceiling of 4000: it loads /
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
        facade: sections,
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
              jsGzipBytes: 9999,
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
    const warnings: string[] = []
    expect(checkUiBundle(view(4), { warnings })).toEqual([])
    expect(warnings).toEqual([])
    expect(checkUiBundle(view(3), { warnings })).toEqual([])
    expect(warnings).toEqual([
      expect.stringMatching(
        /^the home view, beyond the start-up set, loads 4 files, above its ceiling of 3: it loads assets\/HomeRuns-A1\.js /
      ),
    ])
  })

  it('leaves the stylesheet out of the gzip ceiling, which every plugin’s classes grow', () => {
    const css = noise(6000, 3)
    const dist = build(
      entry,
      { [entry]: 'shell', 'index-Css1.css': css },
      { budget: { startUp: { jsGzipBytes: 1000 } } }
    )
    writeFileSync(
      path.join(dist, 'index.html'),
      `<script type="module" src="/assets/${entry}"></script><link rel="stylesheet" href="/assets/index-Css1.css">`
    )
    const m = measureUiBundle(dist)
    if ('problem' in m) throw new Error(m.problem)
    expect(m.startUp.cssGzipBytes).toBeGreaterThan(1000)
    expect(checkUiBundle(dist)).toEqual([])
  })

  it('only warns of a view naming a missing module, in the kit as in an app', () => {
    const dist = build(
      entry,
      { [entry]: 'shell' },
      {
        budget: {
          startUp: null,
          views: { home: { modules: ['src/ui/pages/gone.ts'], jsGzipBytes: 1 } },
        },
      }
    )
    for (const budget of ['fail', 'warn'] as const) {
      const warnings: string[] = []
      expect(checkUiBundle(dist, { budget, warnings })).toEqual([])
      expect(warnings).toEqual([
        'view home names apps/web/src/ui/pages/gone.ts, which the build does not contain',
      ])
    }
    // The success message says the view was not measured, never `undefined files, NaN kB`.
    const out: string[] = []
    expect(runUiBundleCheck(dist, { runPage: false, log: l => out.push(l) })).toBe(0)
    const home = out.find(l => l.trimStart().startsWith('home '))
    expect(home).toBe(
      '  home (beyond start-up): not measured (view home names apps/web/src/ui/pages/gone.ts, which the build does not contain)'
    )
    expect(out.join('\n')).not.toMatch(/undefined|NaN/)
  })
})

describe('check-ui-bundle: nothing misplaced at start', () => {
  const entry = 'index-Entry1.js'
  const html = 'apps/web/src/ui/index.html'
  const main = 'apps/web/src/ui/main.tsx'
  const editor = 'apps/web/src/plugins/pages/ui/Editor.tsx'
  const pluginUi = 'apps/web/src/plugins/pages/ui/index.ts'
  const contracts = 'packages/shared/src/plugins/pages/index.ts'
  const shell = (extra: { id: string; size: number }[]): FixtureChunk[] => [
    {
      file: `assets/${entry}`,
      isEntry: true,
      facade: html,
      imports: ['assets/vendor-Ab12.js'],
      modules: [{ id: main, size: 10 }, ...extra],
    },
    { file: 'assets/vendor-Ab12.js', modules: [{ id: pluginUi, size: 10 }] },
  ]
  // main → the plugin's eager entry, which imports its contracts and loads its editor lazily.
  const graph = {
    [html]: { imports: [main] },
    [main]: { imports: [pluginUi] },
    [pluginUi]: { imports: [contracts], dynamicImports: [editor] },
    [editor]: { imports: [contracts] },
  }

  it('holds when the entry is the app’s and every start-up module is reached statically', () => {
    const dist = build(entry, { [entry]: 'shell' }, { chunks: shell([]), modules: graph })
    expect(checkUiBundle(dist)).toEqual([])
  })

  it('only warns of a lazy-only module or a plugin module at start in an app (budget: warn)', () => {
    const lazy = build(
      entry,
      { [entry]: 'shell' },
      { chunks: shell([{ id: editor, size: 10 }]), modules: graph }
    )
    const warnings: string[] = []
    expect(checkUiBundle(lazy, { budget: 'warn', warnings })).toEqual([])
    expect(warnings).toEqual([
      `the start-up set carries 1 module(s) only a lazy import reaches: ${editor}`,
      `the entry chunk carries 1 module(s) of installed plugins (keep the \`plugins\` group in vite.config.ts): ${editor}`,
    ])
  })

  it('fails on a module only a lazy import reaches, and on a plugin module in the entry', () => {
    const lazy = build(
      entry,
      { [entry]: 'shell' },
      { chunks: shell([{ id: editor, size: 10 }]), modules: graph }
    )
    expect(checkUiBundle(lazy)).toEqual([
      `the start-up set carries 1 module(s) only a lazy import reaches: ${editor}`,
      `the entry chunk carries 1 module(s) of installed plugins (keep the \`plugins\` group in vite.config.ts): ${editor}`,
    ])
    // The plugin's contracts are eager (its nav entry reads them), but not the entry's to carry.
    const contractsInEntry = build(
      entry,
      { [entry]: 'shell' },
      { chunks: shell([{ id: contracts, size: 10 }]), modules: graph }
    )
    expect(checkUiBundle(contractsInEntry)).toEqual([
      `the entry chunk carries 1 module(s) of installed plugins (keep the \`plugins\` group in vite.config.ts): ${contracts}`,
    ])
  })
})
