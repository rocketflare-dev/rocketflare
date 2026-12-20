import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  importTarget,
  kitFile,
  kitFiles,
  readKitFile,
} from '@rocketflare/kit-tools/repository/kit-files'
import { KIT_THEMES, type KitTheme } from '@rocketflare/kit-ui/kit-ui'
import { describe, expect, it } from 'vitest'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import {
  checkTheme,
  KIT_TOKENS,
  parseColour,
  resolveToken,
  stripComments,
  themeTokensByName,
} from '../../src/fixtures/theme'
import { scanTimeout } from '../../src/setup/latency'

/**
 * The theme tokens the kit's UI reads, over the app's stylesheets. kit-ui keeps `KIT_TOKENS` and the
 * `:where(:root)` fallback block of its stylesheet in step itself (kit-ui's
 * `tests/config/kit-tokens.test.ts`); this holds the app's side.
 *
 * A kit check (the always tier). Fails everywhere: a token the kit's stylesheet or components read
 * that neither the kit nor the app's `shared/theme-tokens.css` declares (it renders as nothing),
 * and an entry stylesheet that imports the four sheets out of order (the build refuses an `@import`
 * after a rule, and the kit's rules must follow the tokens). A kit choice (`kitChoice`: a `⚠
 * [kit-check]` line in an app, a failure in the kit): a theme of the app's that leaves a kit token
 * undeclared (the kit's fallback renders), and, where it does, a fallback below its contrast floor
 * or two chart series of one colour.
 */
const REPO = path.resolve(WEB_ROOT, '../..')
const SRC = path.join(WEB_ROOT, 'src')
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8')
const KIT_CSS = stripComments(readKitFile('kit-ui/styles/kit.css'))
const THEME_CSS = read('ui/theme.css')
const BRAND_CSS = read('shared/theme-tokens.css')
const NAMES = Object.keys(KIT_TOKENS)

const THEMES_FILE = path.join(SRC, 'ui/themes.ts')
const themes: readonly KitTheme[] = existsSync(THEMES_FILE)
  ? (
      (await import(/* @vite-ignore */ pathToFileURL(THEMES_FILE).href)) as {
        themes: readonly KitTheme[]
      }
    ).themes
  : KIT_THEMES

/** The kit's UI source: the folders the kit's stylesheet scans (`kit-ui`), every .ts/.tsx. */
function kitUiSources(): string[] {
  return kitFiles('kit-ui', { match: /\.tsx?$/ })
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

// DaisyUI's and Tailwind's own variables: the component knobs the kit's fixes set or read
// (`--size` is a DaisyUI control's height at its size).
const FRAMEWORK = /^--(color-|radius-|btn-|font-size-min$|fontsize$|size$|tw-)/

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(kitUiSources().length, process.env)

describe('the tokens the kit reads', () => {
  it(
    'are each declared: by the kit (KIT_TOKENS, kit.css) or by shared/theme-tokens.css',
    () => {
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
      expect(
        Object.fromEntries(unknown),
        'declare each in shared/theme-tokens.css (or, in the kit, add it to KIT_TOKENS, kit.css and theme.css)'
      ).toEqual({})
    },
    SCAN
  )
})

describe("the app's entry stylesheet", () => {
  it('imports Tailwind, then the theme tokens, then theme.css, then the kit', () => {
    // The tokens must come before the kit's rules: with the kit's stylesheet first, shared rules
    // are emitted in another order, and an `@import` after a rule is refused outright. The app may
    // import more (a font): only the order of these four is held.
    const imports = [...stripComments(read('ui/index.css')).matchAll(/^@import\s+"([^"]+)"/gm)].map(
      m => m[1] as string
    )
    // The kit's stylesheet wherever kit-ui is: by a relative path in place, by the package's
    // `styles.css` export once it has moved.
    const kit = imports.findIndex(
      target =>
        importTarget('apps/web/src/ui/index.css', target) === kitFile('kit-ui/styles/kit.css')
    )
    const order = [
      imports.indexOf('tailwindcss'),
      imports.indexOf('../shared/theme-tokens.css'),
      imports.indexOf('./theme.css'),
      kit,
    ]
    expect(order, `imports: ${imports.join(', ')}`).not.toContain(-1)
    expect(order, `imports: ${imports.join(', ')}`).toEqual([...order].sort((a, b) => a - b))
  })
})

const THEME_NAMES = themes.map(theme => theme.name)
const EMPTY = { name: null, tokens: {}, root: {} }

describe.each(THEME_NAMES)('the theme %s', kind => {
  const theme = themeTokensByName(`${BRAND_CSS}\n${THEME_CSS}`, THEME_NAMES)[kind] ?? EMPTY
  /**
   * The kit's fallbacks render only for a token theme.css leaves undeclared: with every one
   * declared, the floors are theme.css's (the `contrast` check).
   */
  const allDeclared = NAMES.every(n => n in theme.tokens)
  const fallbacks = allDeclared
    ? 'skipped: theme.css declares every kit token, so no fallback renders'
    : 'under the brand (a fallback renders)'

  it('declares every kit token in theme.css (a kit choice: warns in an app)', () => {
    const missing = NAMES.filter(n => !(n in theme.tokens)).map(
      n => `${kind}: ${n} is not declared in ui/theme.css, so the kit's fallback renders`
    )
    expect(kitChoice('kit-tokens', missing)).toEqual([])
  })

  it.skipIf(allDeclared)(`resolves every fallback pair, ${fallbacks}`, () => {
    const daisy = themeTokensByName(BRAND_CSS, THEME_NAMES)[kind] ?? EMPTY
    const r = checkTheme(daisy.tokens, { ...daisy.root, ...KIT_TOKENS })
    expect(r.pairs.filter(p => p.problem).map(p => `${p.fg} on ${p.bg}: ${p.problem}`)).toEqual([])
  })

  it.skipIf(allDeclared)(
    `meets every contrast floor on the fallbacks (a kit choice), ${fallbacks}`,
    () => {
      const daisy = themeTokensByName(BRAND_CSS, THEME_NAMES)[kind] ?? EMPTY
      const r = checkTheme(daisy.tokens, { ...daisy.root, ...KIT_TOKENS })
      const below = r.pairs
        .filter(p => !p.ok && !p.problem)
        .map(
          p =>
            `${kind}, fallbacks: ${p.fg} ${p.fgValue} on ${p.bg} ${p.bgValue} is ${p.ratio}:1, below its ${p.floor}:1 floor`
        )
      expect(kitChoice('kit-tokens', below)).toEqual([])
    }
  )

  it.skipIf(allDeclared)(`keeps the five fallback series apart as colours, ${fallbacks}`, () => {
    const daisy = themeTokensByName(BRAND_CSS, THEME_NAMES)[kind] ?? EMPTY
    const rgb = [1, 2, 3, 4, 5].map(i => {
      const v = resolveToken(`--series-${i}`, daisy.tokens, { ...daisy.root, ...KIT_TOKENS }).value
      return parseColour(v ?? '')?.join(',')
    })
    const same =
      new Set(rgb).size === 5 ? [] : [`${kind}: two fallback chart series share a colour`]
    expect(kitChoice('kit-tokens', same)).toEqual([])
  })
})
