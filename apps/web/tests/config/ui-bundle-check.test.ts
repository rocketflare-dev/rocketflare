/**
 * `scripts/check-ui-bundle.mjs` over fixture builds. The eager entry is the chunk `index.html`
 * loads, not "the chunk named `index-*`": Rollup names a shared chunk after its own entry module,
 * so a dependency whose entry file is `index.js` (react-markdown, imported by two lazy pages)
 * becomes a second `index-<hash>.js`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkUiBundle } from '../../scripts/check-ui-bundle.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A `dist/ui` whose `index.html` loads `entry`, with `chunks` (file → source) in `assets/`. */
function build(entry: string, chunks: Record<string, string>): string {
  const dist = mkdtempSync(path.join(tmpdir(), 'ui-bundle-'))
  made.push(dist)
  mkdirSync(path.join(dist, 'assets'))
  writeFileSync(
    path.join(dist, 'index.html'),
    `<!doctype html><html><head>
    <script src="/assets/theme-init.js"></script>
    <script type="module" crossorigin src="/assets/${entry}"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-Ab12.js">
    </head><body><div id="root"></div></body></html>`
  )
  // `theme-init.js` is the classic (non-module) script the real `index.html` loads before the app.
  const files = { 'RunPage-Zz99.js': 'run', 'theme-init.js': 'theme', ...chunks }
  for (const [file, source] of Object.entries(files)) {
    writeFileSync(path.join(dist, 'assets', file), source)
  }
  return dist
}

describe('check-ui-bundle: the eager entry chunk', () => {
  it('holds when a lazy shared chunk is also named index-*', () => {
    const dist = build('index-Entry1.js', {
      'index-Entry1.js': 'the shell',
      'index-Shared2.js': 'react-markdown lives here, lazily',
      'vendor-Ab12.js': 'react',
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
