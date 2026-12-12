import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { listPackages } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'

/**
 * The two theme names are fixed: `THEMES` (`ui/components/ThemeToggle.tsx`) is the one list, the
 * same in the kit and in every app made from it, and the rename leaves them alone. The files that
 * name a theme cannot import the list — a classic script, an HTML page and stylesheets — so this
 * test holds them to it: each says what it must, and no file names a theme outside `THEMES`. An
 * app's own stylesheet (an override in `ui/index.css`) may name one; a kit package file other
 * than `ThemeToggle.tsx` may not. Which five files name a theme in the kit is pinned kit-only
 * (`tests/kit-only/kit-look-pins.test.ts`).
 */
const REPO = path.resolve(__dirname, '../../../..')
const SRC = path.join(REPO, 'apps/web/src')
/** A repo-relative file's text. */
const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')

/** The files allowed to name a theme, repo-relative, and what each must say. */
const THEME_TOKENS = 'apps/web/src/shared/theme-tokens.css'
const THEME_TOGGLE = kitFile('kit-ui/components/shell/ThemeToggle.tsx')
/**
 * `THEMES` as `ThemeToggle.tsx` declares it, read from its text: the module is kit-ui's own
 * (`internal/`), so an app's test reads the declaration rather than importing it.
 */
const THEMES = (() => {
  const list = /export const THEMES = \[([^\]]*)\]/.exec(read(THEME_TOGGLE))?.[1]
  if (!list) throw new Error(`${THEME_TOGGLE} declares no THEMES list`)
  return [...list.matchAll(/'([^']+)'/g)].map(m => m[1] as string)
})()
const [LIGHT = '', DARK = ''] = THEMES

const INDEX_HTML = 'apps/web/src/ui/index.html'
const THEME_INIT = 'apps/web/src/ui/public/assets/theme-init.js'
const THEME_CSS = 'apps/web/src/ui/theme.css'
/** The kit-package files allowed to name a theme (the app's own `src/` may name one anywhere). */
const KIT_NAMING_FILES = [THEME_TOGGLE].filter(f => f.startsWith('packages/'))

const unique = (xs: Iterable<string>) => [...new Set(xs)].sort()
const all = (text: string, re: RegExp) => unique([...text.matchAll(re)].map(m => m[1] as string))

/**
 * The kit packages that ship no UI and only read or rename theme files: the tooling (the rename's
 * fixed names, the brand and contrast tools parse `[data-theme]` blocks), the test and eval kits.
 */
const NOT_SHIPPED = new Set(['kit-tools', 'kit-testkit', 'kit-evals'])

/**
 * `src/` minus installed plugins (whose own files are theirs to keep in step), and the source of
 * every kit package that has its own folder, the tooling ones aside (`NOT_SHIPPED`): absolute paths.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) return abs === path.join(SRC, 'plugins') ? [] : sourceFiles(abs)
    return /\.(css|html|js|mjs|ts|tsx)$/.test(entry.name) ? [abs] : []
  })
}
const allSources = () => [
  ...sourceFiles(SRC),
  ...listPackages(REPO, { kinds: ['kit'] })
    .filter(p => !NOT_SHIPPED.has(p.name))
    .flatMap(p => sourceFiles(path.join(REPO, p.dir, 'src'))),
]

describe('theme names', () => {
  it('are two, a light and a dark, in that order', () => {
    expect(THEMES).toHaveLength(2)
    expect(LIGHT).toMatch(/^[a-z][a-z0-9-]*-light$/)
    expect(DARK).toMatch(/^[a-z][a-z0-9-]*-dark$/)
    expect(LIGHT.replace(/-light$/, '')).toBe(DARK.replace(/-dark$/, ''))
  })

  it('theme-tokens.css defines each name in THEMES as a DaisyUI theme, light the default', () => {
    const css = read(THEME_TOKENS)
    const blocks = [...css.matchAll(/@plugin\s+"daisyui\/theme"\s*\{([^}]*)\}/g)].map(m => m[1])
    const block = (name: string) =>
      blocks.find(b => /\bname:\s*"([^"]+)"/.exec(b as string)?.[1] === name)
    expect(block(LIGHT), `no DaisyUI theme named ${LIGHT}`).toMatch(/\bdefault:\s*true;/)
    expect(block(DARK), `no DaisyUI theme named ${DARK}`).toMatch(/\bprefersdark:\s*true;/)
  })

  it('theme.css has a semantic-token block for each name in THEMES', () => {
    const css = read(THEME_CSS)
    const named = [...css.matchAll(/\[data-theme="([^"]+)"\]\s*\{/g)].map(m => m[1])
    for (const name of THEMES) expect(named, name).toContain(name)
  })

  it('index.html starts on the light theme, before any script runs', () => {
    expect(all(read(INDEX_HTML), /data-theme="([^"]*)"/g)).toEqual([LIGHT])
  })

  it('theme-init.js accepts exactly the names in THEMES', () => {
    const js = read(THEME_INIT)
    expect(all(js, /'([a-z][a-z0-9-]*-(?:light|dark))'/g)).toEqual(unique(THEMES))
  })

  it('ThemeToggle.tsx names no theme outside THEMES', () => {
    const tsx = read(THEME_TOGGLE)
    expect(all(tsx, /'([a-z][a-z0-9-]*-(?:light|dark))'/g)).toEqual(unique(THEMES))
  })

  it('no kit package file but ThemeToggle.tsx names a theme (the app may, in its own src/)', () => {
    const name = new RegExp(`(?:${THEMES.join('|')})(?![\\w-])`)
    const naming = allSources()
      .filter(abs => name.test(readFileSync(abs, 'utf8')))
      .map(abs => path.relative(REPO, abs).split(path.sep).join('/'))
      .filter(rel => rel.startsWith('packages/'))
      .sort()
    expect(naming).toEqual(KIT_NAMING_FILES)
  })

  it('no file in src/ or a kit package names a theme-like name outside THEMES', () => {
    const themeLike = /(?<![\w-])([a-z][a-z0-9]*(?:-[a-z0-9]+)*-(?:light|dark))(?![\w-])/g
    const stray = allSources().flatMap(abs => {
      const rel = path.relative(REPO, abs).split(path.sep).join('/')
      const text = readFileSync(abs, 'utf8')
      return all(text, themeLike)
        .filter(n => n.startsWith(`${LIGHT.replace(/-light$/, '')}-`) && !THEMES.includes(n))
        .map(n => `${rel}: ${n}`)
    })
    expect(stray).toEqual([])
  })

  it('no file in src/ or a kit package selects or defines a theme THEMES does not name', () => {
    const named = allSources().flatMap(abs => {
      const text = readFileSync(abs, 'utf8')
      return [
        ...all(text, /data-theme=["']([^"'$]+)["']/g),
        ...all(text, /@plugin\s+"daisyui\/theme"\s*\{[^}]*?\bname:\s*"([^"]+)"/g),
      ]
    })
    expect(unique(named)).toEqual(unique(THEMES))
  })
})
