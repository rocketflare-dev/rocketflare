/**
 * DaisyUI ships its components in layers inside `utilities`, so an override in
 * `@layer components` loses to it whatever its specificity — the field label sat at 3.88:1 and an
 * inactive tab at 2.85:1 behind such a rule. No cascade layers resolve here, so this asserts where
 * the rule is written in kit-ui's stylesheet: outside every `@layer` block, where it wins.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../../src/styles/kit.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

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

describe('the text-ramp overrides of DaisyUI sit outside every layer', () => {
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
