/**
 * The kit's own look, pinned exactly here because the app's theme tests hold only that the app's
 * pieces agree (`config/theme-names`, `ui/kit-tokens`, `ui/contrast`): a copy may override a theme
 * in its own stylesheet, import a font, pick its own secondary colour or declare every token. What
 * the kit ships is held here:
 *
 * - the kit's themes: `ui/themes.ts` is exactly `KIT_THEMES` (`rocketflare-light`, the default,
 *   then `rocketflare-dark`), exactly four files name one, `index.html` and `theme-init.js` none
 *   (the build writes the list onto `<html>`), and no file names or selects a theme outside the
 *   list (`theme-names` holds an app only to its own list having its tokens and one first paint);
 * - `theme-tokens.css` defines exactly the two DaisyUI themes, light (`default`) then dark
 *   (`prefersdark`), and `theme.css` exactly one semantic-token block for each, in that order;
 * - `ui/index.css` imports exactly Tailwind, the tokens, `theme.css` and the kit's stylesheet;
 * - the kit's fallback tokens (`KIT_TOKENS`) meet every contrast floor and keep the five chart
 *   series apart under the kit's own brand, which `ui/kit-tokens` checks in an app only when its
 *   `theme.css` leaves a token to its fallback;
 * - the kit's tokens meet every WCAG contrast floor (`contrastPairs()`), which `ui/contrast` only
 *   warns about in an app;
 * - `--color-secondary` equals `--text-secondary` in both themes (`EQUAL_TOKENS`).
 *
 * Kit-only: in an app these files are the app's.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  checkPair,
  checkTheme,
  contrastPairs,
  EQUAL_TOKENS,
  KIT_TOKENS,
  parseColour,
  resolveToken,
  stripComments,
  themeTokens,
} from '@rocketflare/kit-testkit/fixtures/theme'
import { scanTimeout } from '@rocketflare/kit-testkit/setup/latency'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { listPackages } from '@rocketflare/kit-tools/repository/source-roots'
import { KIT_THEMES } from '@rocketflare/kit-ui/kit-ui'
import { describe, expect, it } from 'vitest'
import { themes } from '@/ui/themes'

const REPO = path.resolve(__dirname, '../../../..')
const SRC = path.join(REPO, 'apps/web/src')
const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')

const THEME_TOKENS = 'apps/web/src/shared/theme-tokens.css'
const THEME_CSS = 'apps/web/src/ui/theme.css'
const KIT_UI = kitFile('kit-ui/kit-ui.tsx')
const THEMES: string[] = KIT_THEMES.map(theme => theme.name)

/** `src/` minus installed plugins, and every shipped kit package's source: repo-relative. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) return abs === path.join(SRC, 'plugins') ? [] : sourceFiles(abs)
    return /\.(css|html|js|mjs|ts|tsx)$/.test(entry.name) ? [abs] : []
  })
}
const NOT_SHIPPED = new Set(['kit-tools', 'kit-testkit', 'kit-evals'])
const allSources = () =>
  [
    ...sourceFiles(SRC),
    ...listPackages(REPO, { kinds: ['kit'] })
      .filter(p => !NOT_SHIPPED.has(p.name))
      .flatMap(p => sourceFiles(path.join(REPO, p.dir, 'src'))),
  ].map(abs => path.relative(REPO, abs).split(path.sep).join('/'))

const unique = (xs: Iterable<string>) => [...new Set(xs)].sort()
const all = (text: string, re: RegExp) => unique([...text.matchAll(re)].map(m => m[1] as string))
const SCAN = scanTimeout(allSources().length, process.env)

describe("the kit's theme names", () => {
  it('are the scaffold list, exactly KIT_THEMES: a light default, then a dark', () => {
    expect(themes).toEqual(KIT_THEMES)
    expect(THEMES).toEqual(['rocketflare-light', 'rocketflare-dark'])
  })

  it(
    'are named by exactly four files: none by index.html or theme-init.js',
    () => {
      const name = new RegExp(`(?:${THEMES.join('|')})(?![\\w-])`)
      expect(allSources().filter(rel => name.test(read(rel)))).toEqual(
        [THEME_TOKENS, KIT_UI, 'apps/web/src/ui/themes.ts', THEME_CSS].sort()
      )
    },
    SCAN
  )

  it(
    'leave no theme-like name outside the list in src/ or a kit package',
    () => {
      const themeLike = /(?<![\w-])([a-z][a-z0-9]*(?:-[a-z0-9]+)*-(?:light|dark))(?![\w-])/g
      const stray = allSources().flatMap(rel =>
        all(read(rel), themeLike)
          .filter(n => n.startsWith('rocketflare-') && !THEMES.includes(n))
          .map(n => `${rel}: ${n}`)
      )
      expect(stray).toEqual([])
    },
    SCAN
  )

  it(
    'are the only themes src/ or a kit package selects or defines',
    () => {
      const named = allSources().flatMap(rel => {
        const text = read(rel)
        return [
          ...all(text, /data-theme=["']([^"'$<]+)["']/g),
          ...all(text, /@plugin\s+"daisyui\/theme"\s*\{[^}]*?\bname:\s*"([^"]+)"/g),
        ]
      })
      expect(unique(named)).toEqual(unique(THEMES))
    },
    SCAN
  )

  it('are exactly two DaisyUI themes, light the default, then dark preferring dark', () => {
    const blocks = [...read(THEME_TOKENS).matchAll(/@plugin\s+"daisyui\/theme"\s*\{([^}]*)\}/g)]
    expect(blocks.map(m => /\bname:\s*"([^"]+)"/.exec(m[1] as string)?.[1])).toEqual(THEMES)
    expect(blocks[0]?.[1]).toMatch(/\bdefault:\s*true;/)
    expect(blocks[1]?.[1]).toMatch(/\bprefersdark:\s*true;/)
  })

  it('each have exactly one semantic-token block in theme.css, in order', () => {
    expect([...read(THEME_CSS).matchAll(/\[data-theme="([^"]+)"\]\s*\{/g)].map(m => m[1])).toEqual(
      THEMES
    )
  })
})

describe("the kit's entry stylesheet", () => {
  it('imports exactly Tailwind, the tokens, theme.css and the kit', () => {
    const imports = [
      ...stripComments(read('apps/web/src/ui/index.css')).matchAll(/^@import\s+"([^"]+)"/gm),
    ].map(m => m[1] as string)
    expect(imports.slice(0, 3)).toEqual([
      'tailwindcss',
      '../shared/theme-tokens.css',
      './theme.css',
    ])
    expect(imports).toHaveLength(4)
    expect(importTarget('apps/web/src/ui/index.css', imports[3] as string)).toBe(
      kitFile('kit-ui/styles/kit.css')
    )
  })
})

describe.each(['light', 'dark'] as const)("the kit's %s theme", kind => {
  const brand = themeTokens(read(THEME_TOKENS))[kind]
  const all = themeTokens(`${read(THEME_TOKENS)}\n${read(THEME_CSS)}`)[kind]
  const root = { ...brand.root, ...KIT_TOKENS }

  it('meets every contrast floor on the fallbacks alone (a theme.css that declares none)', () => {
    const r = checkTheme(brand.tokens, root)
    const failing = r.pairs
      .filter(p => !p.ok)
      .map(p => `${p.fg} on ${p.bg}: ${p.problem ?? `${p.ratio}:1 < ${p.floor}:1`}`)
    expect(failing).toEqual([])
    expect(r.equal.filter(e => !e.ok)).toEqual([])
  })

  it('keeps the five fallback series apart as colours', () => {
    const rgb = [1, 2, 3, 4, 5].map(i => {
      const v = resolveToken(`--series-${i}`, brand.tokens, root).value
      return parseColour(v ?? '')?.join(',')
    })
    expect(new Set(rgb).size).toBe(5)
  })

  it.each(contrastPairs())('the kit’s own %s on %s ≥ %s:1', (fg, bg, floor) => {
    const r = checkPair(all.tokens, fg, bg, floor, all.root)
    expect(r.problem, r.problem).toBeUndefined()
    expect(
      r.ratio,
      `${fg} ${r.fgValue} on ${bg} ${r.bgValue} is ${r.ratio}:1`
    ).toBeGreaterThanOrEqual(floor)
  })

  it.each(EQUAL_TOKENS)('%s equals %s (DaisyUI `text-secondary` must mean the token)', (a, b) => {
    const value = (name: string) => resolveToken(name, all.tokens, all.root).value?.toLowerCase()
    expect(value(a)).toBe(value(b))
  })
})
