/**
 * A copy writes a token as an alias of its own (`--rail-surface: var(--brand-navy)`): the contrast
 * rules (`fixtures/theme`, over kit-tools' design check) follow it, per theme, and judge the colour
 * it lands on. The `contrast` kit check relies on it.
 */
import { describe, expect, it } from 'vitest'
import { checkPair, resolveToken, themeTokens } from '../../src/fixtures/theme'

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
