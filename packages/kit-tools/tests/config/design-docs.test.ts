/**
 * `packages/kit-tools/bin/design-docs.mjs` — `docs/design/*.md` rendered into `docs/design/html/` in the app's
 * tokens with `docs/design/brand.css` layered on, its `--check`, `--contrast` and `--apply-brand`.
 *
 * The CLI runs as a child process against a throwaway checkout in the OS temp directory holding
 * copies of this checkout's token files and logo, so a copy's own palette is what is exercised. The
 * renderer and the sanitiser are also called directly for the untrusted-input cases. No network.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyBrand } from '../../src/design/brand.mjs'
import { orderPages } from '../../src/design/design-docs-lib.mjs'
import { themeTokens } from '../../src/design/internal/contrast.mjs'
import { renderMarkdown } from '../../src/design/markdown-lite.mjs'
import { sanitizeSvg } from '../../src/design/svg-sanitize.mjs'
import { readKitFile } from '../../src/repository/kit-files.mjs'
import { readKitLook } from './fixtures/kit-look'

const REPO = path.resolve(__dirname, '../../../..')
const SCRIPT = path.join(REPO, 'packages/kit-tools/bin/design-docs.mjs')
const COPIED = [
  'apps/web/src/shared/theme-tokens.css',
  'apps/web/src/ui/theme.css',
  'apps/web/src/ui/index.html',
  'apps/web/src/ui/public/logo.svg',
]

/** This checkout's own token values, per theme: what the copied files start from. */
const ownTokens = () =>
  themeTokens(
    COPIED.slice(0, 2)
      .map(rel => readFileSync(path.join(REPO, rel), 'utf8'))
      .join('\n')
  )
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

let root: string
const design = (rel: string) => path.join(root, 'docs/design', rel)
const html = (rel: string) => path.join(root, 'docs/design/html', rel)
const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(design(rel)), { recursive: true })
  writeFileSync(design(rel), text)
}
const run = (...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--root', root, ...args], { encoding: 'utf8' })

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'design-docs-'))
  for (const rel of COPIED) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    copyFileSync(path.join(REPO, rel), path.join(root, rel))
  }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('pages', () => {
  it('orders by numeric prefix, unprefixed files last and alphabetical; the first is index.html', () => {
    expect(orderPages(['notes.md', '10-ten.md', '02-two.md', 'appendix.md', '01-one.md'])).toEqual([
      '01-one.md',
      '02-two.md',
      '10-ten.md',
      'appendix.md',
      'notes.md',
    ])
    write('02-shape.md', '# The shape\n\nBody.\n')
    write('01-destination.md', '# Destination\n\nStart here.\n')
    write('notes.md', 'No heading here.\n')
    const r = run()
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout.trim()).toBe(html('index.html'))
    const index = readFileSync(html('index.html'), 'utf8')
    expect(index).toContain('<h1>Destination</h1>')
    const rail = [...index.matchAll(/<li><a href="([^"]+)"/g)].map(m => m[1])
    expect(rail).toEqual(['index.html', '02-shape.html', 'notes.html'])
    expect(readFileSync(html('notes.html'), 'utf8')).toContain('<h1>Notes</h1>')
    expect(existsSync(html('styles.css'))).toBe(true)
    expect(readFileSync(html('logo.svg'), 'utf8')).toBe(
      readFileSync(path.join(REPO, 'apps/web/src/ui/public/logo.svg'), 'utf8')
    )
  })

  it('rewrites a link to another design file to its page, keeping the fragment', () => {
    write('01-a.md', '# A\n\nSee [the shape](./02-shape.md#risks) and [home](01-a.md).\n')
    write('02-shape.md', '# Shape\n\n## Risks\n\nBack [to A](./01-a.md).\n')
    expect(run().status).toBe(0)
    const a = readFileSync(html('index.html'), 'utf8')
    expect(a).toContain('<a href="02-shape.html#risks">the shape</a>')
    expect(a).toContain('<a href="index.html">home</a>')
    const shape = readFileSync(html('02-shape.html'), 'utf8')
    expect(shape).toContain('<a href="index.html">to A</a>')
    expect(shape).toContain('<h2 id="risks">Risks</h2>')
  })

  it('renders the subset: lists (nested), tables, code, quotes, rules, emphasis', () => {
    const { blocks } = renderMarkdown(
      [
        '- one',
        '  - nested *em*',
        '- **two** `x<y`',
        '',
        '1. first',
        '2. second',
        '',
        '| a | b |',
        '|---|--:|',
        '| 1 | 2 |',
        '',
        '> quoted',
        '',
        '---',
        '',
        '```js',
        'if (a < b) {}',
        '```',
      ].join('\n')
    )
    const html = blocks.map(String).join('\n')
    expect(html).toContain('<ul>\n<li>one\n<ul>\n<li>nested <em>em</em></li>\n</ul></li>')
    expect(html).toContain('<li><strong>two</strong> <code>x&lt;y</code></li>')
    expect(html).toContain('<ol>\n<li>first</li>\n<li>second</li>\n</ol>')
    expect(html).toContain('<td style="text-align: end">2</td>')
    expect(html).toContain('<blockquote>\n<p>quoted</p>\n</blockquote>')
    expect(html).toContain('<hr>')
    expect(html).toContain('<pre><code class="language-js">if (a &lt; b) {}\n</code></pre>')
  })
})

describe('untrusted input', () => {
  it('escapes raw HTML and refuses unsafe link schemes', () => {
    const { blocks } = renderMarkdown(
      '<script>alert(1)</script> <img src=x onerror=alert(2)>\n\n[x](javascript:alert(3)) [y](JaVa\tScRiPt:alert(4)) ![z](data:image/svg+xml,<svg>)',
      { link: d => (/^https?:/.test(d) ? d : null), image: () => null }
    )
    const html = blocks.map(String).join('\n')
    // Every tag is the renderer's own: the input's tags are text, and no unsafe URL became a link.
    expect(html).not.toMatch(/<(script|img|a)\b/i)
    expect(html).toContain('<p>x [y](JaVa')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('sanitises an SVG: no script, style, foreignObject, on* handlers or javascript: URLs', () => {
    const svg = sanitizeSvg(
      `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)">
  <script>alert(2)</script><style>body{display:none}</style>
  <foreignObject><div>html</div></foreignObject>
  <defs><marker id="arrow"><path d="M0 0"/></marker></defs>
  <a href="javascript:alert(3)"><text class="t-muted" onclick="alert(4)">label &amp; more</text></a>
  <use href="https://evil.example/x.svg#a"/><use xlink:href="#arrow"/>
  <path marker-end="url(#arrow)" fill="url(https://evil.example/p)" style="fill: var(--color-primary)"/>
  <rect fill="&#106;avascript:alert(5)"/>
</svg>`,
      { idPrefix: 'flow-1-', label: 'A <flow>' }
    )
    expect(svg).not.toBeNull()
    expect(svg).not.toMatch(/<script|<style|foreignObject|<div|\son\w+=|javascript|evil\.example/i)
    expect(svg).toContain('role="img" aria-label="A &lt;flow&gt;"')
    expect(svg).toContain('<marker id="flow-1-arrow">')
    expect(svg).toContain('xlink:href="#flow-1-arrow"')
    expect(svg).toContain('marker-end="url(#flow-1-arrow)"')
    expect(svg).toContain('<text class="t-muted">label &amp; more</text>')
    expect(svg).toContain('style="fill: var(--color-primary)"')
  })

  it('inlines a diagram into the page as a figure, sanitised', () => {
    write('01-a.md', '# A\n\n![The flow](diagrams/flow.svg "How it flows")\n')
    write(
      'diagrams/flow.svg',
      '<svg viewBox="0 0 4 4" onload="alert(1)"><script>alert(2)</script><rect class="box"/></svg>'
    )
    expect(run().status).toBe(0)
    const page = readFileSync(html('index.html'), 'utf8')
    expect(page).toContain('<figure class="diagram">')
    expect(page).toContain('<rect class="box"/>')
    expect(page).toContain('<figcaption>How it flows</figcaption>')
    expect(page).not.toMatch(/onload|<script/)
  })
})

describe('brand.css', () => {
  it('layers over the tokens in the stylesheet of the pages', () => {
    write('01-a.md', '# A\n')
    expect(run().status).toBe(0)
    const before = readFileSync(html('styles.css'), 'utf8')
    write(
      'brand.css',
      '@plugin "daisyui/theme" {\n  name: "anything-light";\n  --color-accent: #000000;\n}\n'
    )
    expect(run().status).toBe(0)
    const after = readFileSync(html('styles.css'), 'utf8')
    const accent = (css: string) => /\n {2}--color-accent: ([^;]+);/.exec(css)?.[1]
    expect(accent(after)).toMatch(/^light-dark\(oklch\(0% 0 0\), /)
    expect(accent(after)).not.toBe(accent(before))
    // dark is untouched: the brand set only light
    expect(accent(after)?.split(', oklch')[1]).toBe(accent(before)?.split(', oklch')[1])
  })

  it('applies each property to the file that defines it, updates theme-color, and warns about derived tones', () => {
    const files = {
      tokensCss: readFileSync(path.join(root, COPIED[0]), 'utf8'),
      themeCss: readFileSync(path.join(root, COPIED[1]), 'utf8'),
      indexHtml: readFileSync(path.join(root, COPIED[2]), 'utf8'),
    }
    const brand = `@theme { --font-sans: "Inter", ui-sans-serif, sans-serif; }
@plugin "daisyui/theme" { name: "x-light"; --color-primary: #7c3aed; }
[data-theme="x-light"] { --focus-ring: #7c3aed; --surface-app: #fafaf9; --not-a-token: #fff; }`
    const r = applyBrand(files, brand)
    expect(r.tokensCss).toMatch(/--color-primary: #7c3aed;/)
    expect(r.tokensCss).toContain('--font-sans: "Inter", ui-sans-serif, sans-serif;')
    expect(r.themeCss).toMatch(/--focus-ring: #7c3aed;/)
    expect(r.themeCss).toMatch(/--surface-app: #fafaf9;/)
    expect(r.indexHtml).toContain('<meta name="theme-color" content="#7c3aed"')
    expect(r.unknown).toEqual(['light --not-a-token'])
    expect(r.warnings.join('\n')).toMatch(/light --surface-active is still the kit's/)
    expect(r.warnings.join('\n')).toMatch(/light --tone-primary-surface/)
    expect(r.warnings.join('\n')).not.toMatch(/--focus-ring/)
    // Applying the same brand again changes nothing.
    expect(applyBrand({ ...files, ...r }, brand).tokensCss).toBe(r.tokensCss)
  })

  it('sets a heading face alone through --font-heading, leaving the body face', () => {
    // The kit's look (`fixtures/kit-look/`), never this checkout's: an app sets its own heading face.
    const files = {
      tokensCss: readKitLook('apps/web/src/shared/theme-tokens.css'),
      themeCss: readKitLook('apps/web/src/ui/theme.css'),
    }
    expect(files.tokensCss).toContain('--font-heading: var(--font-sans);')
    // The kit's stylesheet sets the heading face from the token; the brand sets only the token.
    expect(readKitFile('kit-ui/styles/kit.css')).toMatch(
      /h1, h2, h3 \{\s*font-family: var\(--font-heading\);/
    )
    const r = applyBrand(files, '@theme { --font-heading: "Fraunces Variable", Georgia, serif; }')
    expect(r.unknown).toEqual([])
    expect(r.applied.map(a => a.prop)).toEqual(['--font-heading'])
    expect(r.tokensCss).toContain('--font-heading: "Fraunces Variable", Georgia, serif;')
    // The body face is the look's own, untouched.
    const body = /--font-sans:[^;]*;/.exec(files.tokensCss)?.[0]
    expect(body).toBeDefined()
    expect(r.tokensCss).toContain(body)
  })

  it('--apply-brand writes the merge into the app files in place', () => {
    write('brand.css', '@plugin "daisyui/theme" { name: "y-dark"; --color-accent: #2dd4bf; }\n')
    const r = run('--apply-brand')
    expect(r.status, r.stderr).toBe(0)
    const tokens = readFileSync(path.join(root, COPIED[0]), 'utf8')
    expect(tokens).toContain('--color-accent: #2dd4bf;')
    // The light theme's, untouched.
    expect(tokens).toContain(`--color-accent: ${ownTokens().light.tokens['--color-accent']};`)
  })
})

describe('--contrast', () => {
  /** Make the copied root the kit repository (`.rocketflare.json` `app: null`): strict there. */
  const asKit = () => writeFileSync(path.join(root, '.rocketflare.json'), '{ "app": null }\n')
  /** Make it an app (`app` set): a pair below its floor only warns. */
  const asApp = () =>
    writeFileSync(path.join(root, '.rocketflare.json'), '{ "app": { "slug": "acme" } }\n')
  const BAD_BRAND =
    '[data-theme="z-dark"] {\n  --text-muted: #3f3f46;\n}\n@plugin "daisyui/theme" { name: "z-light"; --color-primary: #93c5fd; }\n'

  it('in an app, warns of a pair below its floor and exits 0', () => {
    asApp()
    write('brand.css', BAD_BRAND)
    const r = run('--contrast')
    expect(r.status, r.stdout).toBe(0)
    expect(r.stdout).toMatch(
      /light \(\S+\): \d+ below its floor \(warnings: the palette is the app's\)/
    )
    expect(r.stdout).toMatch(
      /--color-primary #93c5fd on --surface-panel .+: \d\.\d\d:1, minimum 4\.5:1/
    )
  })

  it("passes on the app's own tokens", () => {
    const r = run('--contrast')
    expect(r.status, r.stdout).toBe(0)
    expect(r.stdout).toMatch(/light \(\S+-light\): all \d+ pairs pass/)
    expect(r.stdout).toMatch(/dark \(\S+-dark\): all \d+ pairs pass/)
  })

  it("follows a token written as a var() alias of the copy's own token, per theme", () => {
    asKit()
    const own = ownTokens()
    const theme = path.join(root, 'apps/web/src/ui/theme.css')
    const alias = (navy: string) =>
      writeFileSync(
        theme,
        `${readFileSync(path.join(REPO, 'apps/web/src/ui/theme.css'), 'utf8')}
:root { --my-navy: ${navy}; }
[data-theme="${own.light.name}"] { --rail-surface: var(--my-navy); }
`
      )
    alias(own.light.tokens['--rail-surface'])
    const ok = run('--contrast')
    expect(ok.stdout).not.toMatch(/not a colour/)
    expect(ok.status, ok.stdout).toBe(0)
    alias(own.light.tokens['--rail-text'])
    const bad = run('--contrast')
    expect(bad.status).toBe(1)
    expect(bad.stdout).toMatch(/light \(\S+\): \d+ failing/)
    expect(bad.stdout).toMatch(/--rail-text \S.* on --rail-surface /)
    expect(bad.stdout).toMatch(/dark \(\S+\): all \d+ pairs pass/)
  })

  it('fails on a bad brand in the kit repository, naming the pair, its ratio and the minimum, per theme', () => {
    asKit()
    write('brand.css', BAD_BRAND)
    const r = run('--contrast')
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/light \(\S+\): \d+ failing/)
    const own = ownTokens()
    expect(r.stdout).toMatch(
      new RegExp(
        `--color-primary #93c5fd on --surface-panel ${reEscape(own.light.tokens['--surface-panel'])}: \\d\\.\\d\\d:1, minimum 4\\.5:1`
      )
    )
    expect(r.stdout).toMatch(/dark \(\S+\): \d+ failing/)
    expect(r.stdout).toMatch(
      new RegExp(
        `--text-muted #3f3f46 on --surface-app ${reEscape(own.dark.tokens['--surface-app'])}: \\d\\.\\d\\d:1, minimum 4\\.5:1`
      )
    )
    expect(r.stderr).toMatch(/--focus-ring is still the kit's/)
  })
})

describe('output', () => {
  it('is deterministic, removes only its own stale pages, and --check reports drift', () => {
    write('01-a.md', '# A\n')
    write('02-b.md', '# B\n')
    expect(run().status).toBe(0)
    writeFileSync(html('mine.html'), '<p>not generated</p>')
    writeFileSync(html('notes.txt'), 'keep me')
    const first = readFileSync(html('02-b.html'), 'utf8')
    expect(run('--check').status).toBe(0)
    expect(run().status).toBe(0)
    expect(readFileSync(html('02-b.html'), 'utf8')).toBe(first)

    rmSync(design('02-b.md'))
    const check = run('--check')
    expect(check.status).toBe(1)
    expect(check.stderr).toContain('stale page: docs/design/html/02-b.html')
    expect(existsSync(html('02-b.html'))).toBe(true) // --check builds nothing

    expect(run().status).toBe(0)
    expect(existsSync(html('02-b.html'))).toBe(false)
    expect(existsSync(html('mine.html'))).toBe(true)
    expect(existsSync(html('notes.txt'))).toBe(true)
    expect(run('--check').status).toBe(0)

    write('01-a.md', '# A, edited\n')
    expect(run('--check').stderr).toContain('out of date: docs/design/html/index.html')
  })

  it('names a missing design folder', () => {
    const r = run()
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/no docs\/design\/\*\.md/)
  })

  it('resolves from the workspace root as `pnpm design:docs`', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'))
    expect(pkg.scripts['design:docs']).toBe('node packages/kit-tools/bin/design-docs.mjs')
    expect(execFileSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' })).toMatch(
      /--contrast/
    )
  })
})
