/**
 * The contrast floors `src/ui/theme.css` promises in its header, checked over the tokens the app
 * actually emits — `src/shared/theme-tokens.css`, then `src/ui/theme.css`, in the order
 * `src/ui/index.css` imports them (WCAG 2.x relative luminance): text ≥ 4.5:1 on every surface it sits on, each
 * DaisyUI colour ≥ 4.5:1 against its `-content`, each semantic colour readable as text on the
 * panel and on its own tone surface, `--border-control` and `--focus-ring` ≥ 3:1.
 *
 * The pairs and the arithmetic live in `packages/kit-tools/src/design/internal/contrast.mjs` (reached
 * through `@rocketflare/kit-testkit/fixtures/theme`), which
 * `node packages/kit-tools/bin/design-docs.mjs --contrast` also runs over a brand being tried in
 * `docs/design/brand.css`: one rule set, so a brand that passes there passes here.
 *
 * The shell's own pairs — the rail, the chart series, the selection, the flare — are part of
 * `contrastPairs()` (`SHELL_PAIRS`), so the brand step checks them as well. The kit's choice of
 * `--color-secondary` equal to `--text-secondary` (`EQUAL_TOKENS`) is the kit's look, pinned
 * kit-only (`tests/kit-only/kit-look-pins.test.ts`): an app may pick a secondary colour of its own.
 *
 * Reads the CSS files, so a recolour (the rename's `--colour`, brand.css, or by hand) that drops a
 * pair below its floor is printed here as a warning naming the pair, its ratio and its floor: the
 * palette is the app's, so the test passes; a token that is missing or no colour still fails. The
 * kit's own tokens are held to every floor strictly in `tests/kit-only/kit-look-pins.test.ts`. A token written as `var(--other)` is checked on the colour it
 * resolves to in that theme (`resolveToken`). Pure parsing — the jsdom project only because it lives in tests/ui.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  checkPair,
  contrastPairs,
  resolveToken,
  themeTokens,
} from '@rocketflare/kit-testkit/fixtures/theme'
import { readKitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'

const css = ['../../src/shared/theme-tokens.css', '../../src/ui/theme.css']
  .map(file => readFileSync(path.resolve(__dirname, file), 'utf8'))
  .join('\n')
const themes = themeTokens(css)

/** The warning for a pair below its floor: the pair, its ratio and its floor. */
function belowFloor(kind: string, r: ReturnType<typeof checkPair>): string {
  return `⚠ contrast (${kind}): ${r.fg} ${r.fgValue} on ${r.bg} ${r.bgValue} is ${r.ratio}:1, below its ${r.floor}:1 floor`
}

describe.each(['light', 'dark'] as const)('the %s theme meets its WCAG AA floors', kind => {
  const t = themes[kind].tokens
  const root = themes[kind].root

  it('is defined', () => {
    expect(themes[kind].name, `no theme named *-${kind}`).toBeTruthy()
  })

  // A token that is missing or no colour fails: the pieces must agree. A ratio below its floor is
  // the app's palette, so it only warns here; the kit's own tokens meet every floor strictly
  // (`tests/kit-only/kit-look-pins.test.ts`).
  it.each(contrastPairs())('%s on %s ≥ %s:1 (warns below it)', (fg, bg, floor) => {
    const r = checkPair(t, fg, bg, floor, root)
    expect(r.problem, r.problem).toBeUndefined()
    if (r.ratio !== null && r.ratio < floor) console.warn(belowFloor(kind, r))
  })
})

/**
 * A copy writes a token as an alias of its own (`--rail-surface: var(--brand-navy)`): the check
 * follows it, per theme, and judges the colour it lands on.
 */
describe('a token written as a var() alias', () => {
  const palette = themeTokens(`
    :root { --brand-navy: #10233f; --brand-paper: #fafafa; }
    [data-theme="z-light"] {
      --ink: var(--brand-navy);
      --rail-surface: var(--brand-navy);
      --rail-text: var(--brand-paper);
      --rail-text-muted: var(--undeclared, #9ca3af);
      --pale: var(--brand-paper);
      --loop-a: var(--loop-b);
      --loop-b: var(--loop-a);
      --dangling: var(--nowhere);
    }
    [data-theme="z-dark"] {
      --brand-navy: #f5f5f5;
      --rail-surface: var(--brand-navy);
      --rail-text: var(--brand-paper);
    }
  `)
  const check = (kind: 'light' | 'dark', fg: string, bg: string) =>
    checkPair(palette[kind].tokens, fg, bg, 4.5, palette[kind].root)

  it('passes on the resolved colours', () => {
    const r = check('light', '--rail-text', '--rail-surface')
    expect(r.problem).toBeUndefined()
    expect(r).toMatchObject({ fgValue: '#fafafa', bgValue: '#10233f', ok: true })
  })

  it('fails on the resolved colours', () => {
    const r = check('light', '--pale', '--rail-text')
    expect(r.problem).toBeUndefined()
    expect(r.ok).toBe(false)
    expect(r.ratio).toBe(1)
  })

  it('resolves per theme: a theme that redeclares the target sees its own value', () => {
    const r = check('dark', '--rail-text', '--rail-surface')
    expect(r.bgValue).toBe('#f5f5f5')
    expect(r.ok).toBe(false)
  })

  it('uses a var() fallback when the target is undeclared', () => {
    expect(check('light', '--rail-text-muted', '--rail-surface').fgValue).toBe('#9ca3af')
  })

  it('names a cycle and an undefined target', () => {
    expect(check('light', '--loop-a', '--ink').problem).toBe(
      '--loop-a → --loop-b → --loop-a is a cycle'
    )
    expect(check('light', '--dangling', '--ink').problem).toBe(
      '--dangling refers to --nowhere, which is not defined'
    )
  })

  it('follows an alias inside color-mix()', () => {
    const t = { '--a': 'color-mix(in srgb, var(--b) 50%, #ffffff)', '--b': '#000000' }
    expect(resolveToken('--a', t)).toEqual({ value: 'color-mix(in srgb, #000000 50%, #ffffff)' })
  })
})

/**
 * DaisyUI ships its components in layers inside `utilities`, so an override in
 * `@layer components` loses to it whatever its specificity — the field label sat at 3.88:1 and an
 * inactive tab at 2.85:1 behind such a rule. jsdom resolves no cascade layers, so this asserts
 * where the rule is written: outside every `@layer` block, where it wins.
 */
describe('the text-ramp overrides of DaisyUI sit outside every layer', () => {
  const source = readKitFile('kit-ui/styles/kit.css').replace(/\/\*[\s\S]*?\*\//g, '')

  /** Each top-level rule whose selector list is exactly `selector`, with its body. */
  function unlayeredRules(selector: string): string[] {
    const out: string[] = []
    let depth = 0
    let start = 0
    for (let i = 0; i < source.length; i++) {
      const ch = source[i]
      if (ch === '{') {
        if (depth === 0) {
          const head = source.slice(start, i).trim().replace(/\s+/g, ' ')
          const end = source.indexOf('}', i)
          if (head === selector) out.push(source.slice(i + 1, end))
        }
        depth++
      } else if (ch === '}') {
        depth--
        if (depth === 0) start = i + 1
      } else if (ch === ';' && depth === 0) {
        start = i + 1
      }
    }
    return out
  }

  it.each([
    ['.label', '--text-secondary'],
    ['.tab', '--text-secondary'],
  ])('%s is coloured %s', (selector, token) => {
    const bodies = unlayeredRules(selector)
    expect(bodies.join('\n'), `no unlayered \`${selector}\` rule in styles/kit.css`).toMatch(
      new RegExp(`(^|[;\\s])color:\\s*var\\(${token}\\)`)
    )
  })

  it('an active or hovered tab is the ink', () => {
    const active = source.match(/\n\.tab:is\(([^)]*(?:\([^)]*\)[^)]*)*)\)\s*\{([^}]*)\}/)
    expect(active, 'no unlayered `.tab:is(…)` rule').toBeTruthy()
    for (const state of [':hover', '.tab-active', '[aria-selected="true"]'])
      expect(active?.[1]).toContain(state)
    expect(active?.[2]).toMatch(/color:\s*var\(--text-primary\)/)
  })

  it('the xs sizes render at the 12px floor', () => {
    expect(unlayeredRules('.btn-xs').join('')).toMatch(/--fontsize:\s*0\.75rem/)
    expect(unlayeredRules('.badge-xs, .kbd-xs, .file-input-xs').join('')).toMatch(
      /font-size:\s*0\.75rem/
    )
  })
})
