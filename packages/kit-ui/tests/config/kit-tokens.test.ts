/**
 * The theme tokens kit-ui reads, held in step in two places of its own: `KIT_TOKENS`
 * (`src/styles/internal/tokens.ts`) and the zero-specificity `:where(:root)` block that opens its
 * stylesheet (`src/styles/kit.css`). A fallback that drifts from the list, a colour literal in a
 * fallback, or two chart series of one colour fails here. That every token the kit reads is
 * declared, over the app's stylesheets, is the test kit's `kit-tokens` check.
 */
import { readFileSync } from 'node:fs'
import { declarations, KIT_TOKENS, stripComments } from '@rocketflare/kit-testkit/fixtures/theme'
import { describe, expect, it } from 'vitest'

const KIT_CSS = stripComments(
  readFileSync(new URL('../../src/styles/kit.css', import.meta.url), 'utf8')
)

/** The body of the one `:where(:root) { … }` block of the kit's stylesheet. */
function fallbackBlock(css: string): string {
  const blocks = [...css.matchAll(/:where\(:root\)\s*\{([^}]*)\}/g)]
  expect(blocks, 'one `:where(:root)` block in kit.css').toHaveLength(1)
  return blocks[0][1]
}

describe('KIT_TOKENS', () => {
  it('is exactly the fallback block of the kit stylesheet, in order', () => {
    expect(Object.entries(declarations(fallbackBlock(KIT_CSS)))).toEqual(Object.entries(KIT_TOKENS))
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
