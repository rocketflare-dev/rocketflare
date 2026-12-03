/**
 * The theme tokens the kit's UI reads, held in step in three places: `KIT_TOKENS`
 * (`src/ui/lib/tokens.ts`), the zero-specificity `:where(:root)` block that opens the kit's
 * stylesheet (`src/ui/styles/kit.css`), and the app's `src/ui/theme.css`, which declares each one
 * per theme. A token the kit starts reading without a fallback, a fallback that drifts from the
 * list, or a theme that leaves one out fails here by name.
 *
 * Pure parsing — the jsdom project only because it lives beside `contrast.test.ts`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { KIT_TOKENS } from '@/ui/lib/tokens'
import {
  checkTheme,
  declarations,
  parseColour,
  resolveToken,
  stripComments,
  themeTokens,
} from '../../../../scripts/lib/contrast.mjs'
import { importTarget, kitFile, kitFiles, readKitFile } from '../../../../scripts/lib/kit-files.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const SRC = path.resolve(__dirname, '../../src')
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8')
const KIT_CSS = stripComments(readKitFile('kit-ui/styles/kit.css'))
const THEME_CSS = read('ui/theme.css')
const BRAND_CSS = read('shared/theme-tokens.css')
const NAMES = Object.keys(KIT_TOKENS)

/** The body of the one `:where(:root) { … }` block of the kit's stylesheet. */
function fallbackBlock(css: string): string {
  const blocks = [...css.matchAll(/:where\(:root\)\s*\{([^}]*)\}/g)]
  expect(blocks, 'one `:where(:root)` block in kit.css').toHaveLength(1)
  return blocks[0][1]
}

/** The kit's UI source: the folders the kit's stylesheet scans (`kit-ui`), every .ts/.tsx. */
function kitUiSources(): string[] {
  return kitFiles(['kit-ui/components', 'kit-ui/hooks', 'kit-ui/lib', 'kit-ui/stores'], {
    match: /\.tsx?$/,
  })
}

/** Every custom property `text` reads: `var(--x)`, Tailwind's `(--x)`, and a quoted `'--x'`. */
function tokensRead(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(
    /var\(\s*(--[a-z][\w-]*)|\((--[a-z][\w-]*)\)|['"`](--[a-z][\w-]*)['"`]/g
  ))
    out.add(m[1] ?? m[2] ?? m[3])
  return out
}

/** Custom properties declared anywhere in `css` (outside the fallback block too). */
function declaredIn(css: string): Set<string> {
  return new Set([...stripComments(css).matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]))
}

// DaisyUI's and Tailwind's own variables: the component knobs the kit's fixes set or read.
const FRAMEWORK = /^--(color-|radius-|btn-|font-size-min$|fontsize$|tw-)/

describe('KIT_TOKENS', () => {
  it('is exactly the fallback block of the kit stylesheet, in order', () => {
    const block = fallbackBlock(KIT_CSS)
    expect(Object.entries(declarations(block))).toEqual(Object.entries(KIT_TOKENS))
  })

  it('covers every token the kit stylesheet and the kit components read', () => {
    const own = declaredIn(KIT_CSS.replace(/:where\(:root\)\s*\{[^}]*\}/, ''))
    const brand = declaredIn(BRAND_CSS)
    const unknown = new Map<string, string>()
    const sources = [
      { file: 'styles/kit.css', text: KIT_CSS },
      ...kitUiSources().map(f => ({ file: f, text: readFileSync(path.join(REPO, f), 'utf8') })),
    ]
    for (const { file, text } of sources) {
      for (const token of tokensRead(text)) {
        if (token in KIT_TOKENS || own.has(token) || brand.has(token) || FRAMEWORK.test(token))
          continue
        unknown.set(token, file)
      }
    }
    expect(Object.fromEntries(unknown), 'add each to KIT_TOKENS, kit.css and theme.css').toEqual({})
  })

  it('reads no colour literal: every fallback is built from DaisyUI variables', () => {
    for (const [name, value] of Object.entries(KIT_TOKENS))
      expect(value, name).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:oklch|rgba?|hsla?|lab)\(/i)
  })

  it('gives the five chart series five different colours', () => {
    const series = [1, 2, 3, 4, 5].map(i => KIT_TOKENS[`--series-${i}`])
    expect(new Set(series).size).toBe(5)
  })
})

describe("the app's entry stylesheet", () => {
  it('imports the brand, then the theme tokens, then the kit', () => {
    // The tokens must come before the kit's rules: with the kit's stylesheet first, shared rules
    // are emitted in another order, and an `@import` after a rule is refused outright.
    const imports = [...stripComments(read('ui/index.css')).matchAll(/^@import\s+"([^"]+)"/gm)]
    expect(imports.map(m => m[1]).slice(0, 3)).toEqual([
      'tailwindcss',
      '../shared/theme-tokens.css',
      './theme.css',
    ])
    // The kit's stylesheet last, wherever kit-ui is: by a relative path in place, by the
    // package's `styles.css` export once it has moved.
    expect(imports).toHaveLength(4)
    expect(importTarget('apps/web/src/ui/index.css', imports[3][1])).toBe(
      kitFile('kit-ui/styles/kit.css')
    )
  })
})

describe.each(['light', 'dark'] as const)('the %s theme', kind => {
  const theme = themeTokens(`${BRAND_CSS}\n${THEME_CSS}`)[kind]

  it('declares every token in theme.css, so the kit never shows a fallback', () => {
    expect(NAMES.filter(n => !(n in theme.tokens))).toEqual([])
  })

  it('meets every contrast floor on the fallbacks alone (a theme.css that declares none)', () => {
    const daisy = themeTokens(BRAND_CSS)[kind]
    const r = checkTheme(daisy.tokens, { ...daisy.root, ...KIT_TOKENS })
    const failing = r.pairs
      .filter(p => !p.ok)
      .map(p => `${p.fg} on ${p.bg}: ${p.problem ?? `${p.ratio}:1 < ${p.floor}:1`}`)
    expect(failing).toEqual([])
    expect(r.equal.filter(e => !e.ok)).toEqual([])
  })

  it('keeps the five fallback series apart as colours', () => {
    const daisy = themeTokens(BRAND_CSS)[kind]
    const rgb = [1, 2, 3, 4, 5].map(i => {
      const v = resolveToken(`--series-${i}`, daisy.tokens, { ...daisy.root, ...KIT_TOKENS }).value
      return parseColour(v ?? '')?.join(',')
    })
    expect(new Set(rgb).size).toBe(5)
  })
})
