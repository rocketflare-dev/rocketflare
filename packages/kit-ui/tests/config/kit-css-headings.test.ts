/**
 * A heading takes its surface's text colour. A base rule that coloured h1–h4 left a heading dark
 * inside a filled surface (an `alert-success`, a filled badge or panel) while the text beside it
 * was light. This reads every rule in kit-ui's stylesheet, at any depth, and fails on one whose
 * selector list names a bare heading element and sets `color`.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../../src/styles/kit.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

/** Every innermost rule: its selector list and its declarations. */
function leafRules(css: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = []
  const heads: { head: string; open: number }[] = []
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      heads.push({ head: css.slice(start, i).trim().replace(/\s+/g, ' '), open: i })
      start = i + 1
    } else if (ch === '}') {
      const rule = heads.pop()
      const body = css.slice((rule?.open ?? 0) + 1, i)
      if (rule && !body.includes('{')) out.push({ selector: rule.head, body })
      start = i + 1
    } else if (ch === ';') {
      start = i + 1
    }
  }
  return out
}

const HEADING = /^h[1-4]$/

describe('headings in kit.css inherit their colour', () => {
  const rules = leafRules(source)

  it('finds the heading rule it checks', () => {
    expect(rules.some(r => r.selector.split(',').some(s => HEADING.test(s.trim())))).toBe(true)
  })

  it('no rule on h1–h4 sets a text colour', () => {
    const offenders = rules.filter(
      r =>
        r.selector.split(',').some(s => HEADING.test(s.trim())) && /(^|[;\s])color\s*:/.test(r.body)
    )
    expect(offenders.map(r => r.selector)).toEqual([])
  })
})
