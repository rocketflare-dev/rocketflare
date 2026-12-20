/**
 * A button grows to fit its label. DaisyUI fixes each size's height at `--size`, so a label that
 * wrapped in a narrow column spilled over the border. kit.css lets the height grow from `--size`,
 * leaves square and circle buttons at their fixed size, and does it where a height utility on a
 * button (`pointer-coarse:min-h-11`) still wins: unnested in `@layer utilities` (DaisyUI's rules
 * sit in layers nested inside it) at zero specificity. No cascade layers resolve here, so this
 * asserts where and how the rule is written.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../../src/styles/kit.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

interface Rule {
  /** The at-rules and selectors that enclose it, outermost first. */
  parents: string[]
  selector: string
  body: string
}

/** Every innermost rule with what encloses it. */
function leafRules(css: string): Rule[] {
  const out: Rule[] = []
  const stack: { head: string; open: number }[] = []
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      stack.push({ head: css.slice(start, i).trim().replace(/\s+/g, ' '), open: i })
      start = i + 1
    } else if (ch === '}') {
      const rule = stack.pop()
      const body = css.slice((rule?.open ?? 0) + 1, i)
      if (rule && !body.includes('{'))
        out.push({ parents: stack.map(s => s.head), selector: rule.head, body })
      start = i + 1
    } else if (ch === ';') {
      start = i + 1
    }
  }
  return out
}

const rules = leafRules(source)
const growing = rules.filter(
  r => /\.btn\b/.test(r.selector) && /(^|[;\s])height:\s*auto/.test(r.body)
)

describe('a button fits its label', () => {
  it('one rule lets every button size grow from its --size', () => {
    expect(growing, 'no `.btn` rule with `height: auto` in styles/kit.css').toHaveLength(1)
    expect(growing[0]?.body).toMatch(/min-height:\s*var\(--size\)/)
  })

  it('square and circle buttons keep their fixed size', () => {
    const selector = growing[0]?.selector ?? ''
    expect(selector).toMatch(/:not\(/)
    expect(selector).toContain('btn-square')
    expect(selector).toContain('btn-circle')
  })

  it('it sits unnested in the utilities layer at zero specificity, so a height utility wins', () => {
    expect(growing[0]?.parents).toEqual(['@layer utilities'])
    expect(growing[0]?.selector).toMatch(/^:where\(\.btn\):not\(:where\(/)
  })

  it('no unlayered button rule sets a height, which would beat every utility', () => {
    const unlayered = rules.filter(
      r =>
        r.parents.every(p => !p.startsWith('@layer')) &&
        /\.btn\b/.test(r.selector) &&
        /(^|[;\s])(min-|max-)?height\s*:/.test(r.body)
    )
    expect(unlayered.map(r => r.selector)).toEqual([])
  })
})
