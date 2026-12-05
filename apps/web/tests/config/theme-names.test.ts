import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { THEMES } from '@/ui/components/ThemeToggle'

/**
 * The two theme names are fixed: `THEMES` (`ui/components/ThemeToggle.tsx`) is the one list, the
 * same in the kit and in every app made from it, and the rename leaves them alone. Five files
 * name a theme, and none of them can import the list — a classic script, an HTML page and two
 * stylesheets — so this test holds each to it, and fails on a sixth file that starts naming one.
 */
const WEB = path.resolve(__dirname, '../..')
const SRC = path.join(WEB, 'src')
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8')

const [LIGHT, DARK] = THEMES

/** The files allowed to name a theme, and what each must say. */
const NAMING_FILES = [
  'shared/theme-tokens.css',
  'ui/components/ThemeToggle.tsx',
  'ui/index.html',
  'ui/public/assets/theme-init.js',
  'ui/theme.css',
] as const

const unique = (xs: Iterable<string>) => [...new Set(xs)].sort()
const all = (text: string, re: RegExp) => unique([...text.matchAll(re)].map(m => m[1] as string))

/** `src/` minus installed plugins (whose own files are theirs to keep in step). */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) return abs === path.join(SRC, 'plugins') ? [] : sourceFiles(abs)
    return /\.(css|html|js|mjs|ts|tsx)$/.test(entry.name) ? [abs] : []
  })
}

describe('theme names', () => {
  it('are two, a light and a dark, in that order', () => {
    expect(THEMES).toHaveLength(2)
    expect(LIGHT).toMatch(/^[a-z][a-z0-9-]*-light$/)
    expect(DARK).toMatch(/^[a-z][a-z0-9-]*-dark$/)
    expect(LIGHT.replace(/-light$/, '')).toBe(DARK.replace(/-dark$/, ''))
  })

  it('theme-tokens.css defines exactly THEMES as DaisyUI themes, light the default', () => {
    const css = read('shared/theme-tokens.css')
    const blocks = [...css.matchAll(/@plugin\s+"daisyui\/theme"\s*\{([^}]*)\}/g)].map(m => m[1])
    const names = blocks.map(b => /\bname:\s*"([^"]+)"/.exec(b as string)?.[1])
    expect(names).toEqual([LIGHT, DARK])
    expect(blocks[0]).toMatch(/\bdefault:\s*true;/)
    expect(blocks[1]).toMatch(/\bprefersdark:\s*true;/)
  })

  it('theme.css has one semantic-token block per name in THEMES', () => {
    const css = read('ui/theme.css')
    expect([...css.matchAll(/\[data-theme="([^"]+)"\]\s*\{/g)].map(m => m[1])).toEqual([
      LIGHT,
      DARK,
    ])
  })

  it('index.html starts on the light theme, before any script runs', () => {
    expect(all(read('ui/index.html'), /data-theme="([^"]*)"/g)).toEqual([LIGHT])
  })

  it('theme-init.js accepts exactly the names in THEMES', () => {
    const js = read('ui/public/assets/theme-init.js')
    expect(all(js, /'([a-z][a-z0-9-]*-(?:light|dark))'/g)).toEqual(unique(THEMES))
  })

  it('ThemeToggle.tsx names no theme outside THEMES', () => {
    const tsx = read('ui/components/ThemeToggle.tsx')
    expect(all(tsx, /'([a-z][a-z0-9-]*-(?:light|dark))'/g)).toEqual(unique(THEMES))
  })

  it('no other file in src/ names a theme', () => {
    const name = new RegExp(`(?:${THEMES.join('|')})(?![\\w-])`)
    const naming = sourceFiles(SRC)
      .filter(abs => name.test(readFileSync(abs, 'utf8')))
      .map(abs => path.relative(SRC, abs).split(path.sep).join('/'))
      .sort()
    expect(naming).toEqual([...NAMING_FILES])
  })

  it('no file in src/ selects or defines a theme THEMES does not name', () => {
    const named = sourceFiles(SRC).flatMap(abs => {
      const text = readFileSync(abs, 'utf8')
      return [
        ...all(text, /data-theme=["']([^"'$]+)["']/g),
        ...all(text, /@plugin\s+"daisyui\/theme"\s*\{[^}]*?\bname:\s*"([^"]+)"/g),
      ]
    })
    expect(unique(named)).toEqual(unique(THEMES))
  })
})
