import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { KIT_THEMES, type KitTheme } from '@rocketflare/kit-ui/kit-ui'
import { describe, expect, it } from 'vitest'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { checkPair, contrastPairs, themeTokensByName } from '../../src/fixtures/theme'

/**
 * The contrast floors `src/ui/theme.css` promises in its header, checked over the tokens the app
 * actually emits — `src/shared/theme-tokens.css`, then `src/ui/theme.css`, in the order
 * `src/ui/index.css` imports them (WCAG 2.x relative luminance): text ≥ 4.5:1 on every surface it
 * sits on, each DaisyUI colour ≥ 4.5:1 against its `-content`, each semantic colour readable as
 * text on the panel and on its own tone surface, `--border-control` and `--focus-ring` ≥ 3:1, and
 * the shell's own pairs (the rail, the chart series, the selection, the flare).
 *
 * The pairs and the arithmetic live in `packages/kit-tools/src/design/internal/contrast.mjs`
 * (through the test kit's `fixtures/theme`), which `node packages/kit-tools/bin/design-docs.mjs
 * --contrast` also runs over a brand being tried in `docs/design/brand.css`: one rule set, so a
 * brand that passes there passes here.
 *
 * A kit check (the always tier). A token that is missing, no colour, or an alias that resolves to
 * nothing fails everywhere: the theme renders wrong. A pair below its floor is the app's palette,
 * a kit choice (`kitChoice`): a `⚠ [kit-check] contrast` line in an app, a failure in the kit. A
 * token written as `var(--other)` is checked on the colour it resolves to in that theme. The
 * themes are the app's (`ui/themes.ts`; an app with no such file ships the kit's).
 */
const SRC = path.join(WEB_ROOT, 'src')
const THEMES_FILE = path.join(SRC, 'ui/themes.ts')
const themes: readonly KitTheme[] = existsSync(THEMES_FILE)
  ? (
      (await import(/* @vite-ignore */ pathToFileURL(THEMES_FILE).href)) as {
        themes: readonly KitTheme[]
      }
    ).themes
  : KIT_THEMES
const css = ['shared/theme-tokens.css', 'ui/theme.css']
  .map(file => readFileSync(path.join(SRC, file), 'utf8'))
  .join('\n')
const NAMES = themes.map(theme => theme.name)
const byName = themeTokensByName(css, NAMES)

describe.each(NAMES)('the theme %s meets its WCAG AA floors', kind => {
  const theme = byName[kind] ?? { name: null, tokens: {}, root: {} }

  it('is defined', () => {
    expect(theme.name, `no theme named ${kind} in theme-tokens.css or theme.css`).toBeTruthy()
  })

  it('resolves every pair it is checked on', () => {
    const problems = contrastPairs()
      .map(([fg, bg, floor]) => checkPair(theme.tokens, fg, bg, floor, theme.root))
      .flatMap(r => (r.problem ? [`${r.fg} on ${r.bg}: ${r.problem}`] : []))
    expect(problems).toEqual([])
  })

  it('keeps every pair at its floor (a kit choice: warns in an app)', () => {
    const below = contrastPairs()
      .map(([fg, bg, floor]) => checkPair(theme.tokens, fg, bg, floor, theme.root))
      .filter(r => !r.problem && r.ratio !== null && r.ratio < r.floor)
      .map(
        r =>
          `${kind}: ${r.fg} ${r.fgValue} on ${r.bg} ${r.bgValue} is ${r.ratio}:1, below its ${r.floor}:1 floor`
      )
    expect(
      kitChoice(
        'contrast',
        below,
        'Adjust the colour in ui/theme.css or shared/theme-tokens.css (`node packages/kit-tools/bin/design-docs.mjs --contrast` tries a brand).'
      )
    ).toEqual([])
  })
})
