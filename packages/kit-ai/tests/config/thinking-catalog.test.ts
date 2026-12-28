/**
 * Reasoning, for every chat model the kit offers (each provider's picker, its default and its
 * presets' defaults, and the Gemini ids a tenant reaches through `openai_compatible`): every level
 * the form offers can be saved and the server takes it, a budget never passes the model's ceiling,
 * and a model with no control offers nothing. `thinkingIssue` is the one rule both sides apply.
 */
import {
  defaultModelFor,
  modelRetirement,
  presetsFor,
  THINKING_MAX_BUDGET,
  THINKING_MIN_BUDGET,
} from '@rocketflare/kit-contracts/ai/config'
import { reasoningControl, thinkingIssue } from '@rocketflare/kit-contracts/ai/internal/models'
import { describe, expect, it } from 'vitest'
import { PROVIDERS } from '../../src/models/providers'

/** The Gemini ids the live smoke proves (`scripts/models-smoke.ts`, kit repository). */
const GEMINI = ['gemini-helium', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.8-flash']

const compatible = PROVIDERS.find(p => p.id === 'openai_compatible')

const offered = [
  ...PROVIDERS.filter(p => p.scopes.includes('chat')).flatMap(p => {
    const models = new Set([
      ...p.suggestedModels.chat,
      defaultModelFor(p.id, 'chat'),
      ...presetsFor(p.id, 'chat').map(preset => preset.defaultModel),
    ])
    return [...models].filter(Boolean).map(model => ({ provider: p, model }))
  }),
  ...(compatible ? GEMINI.map(model => ({ provider: compatible, model })) : []),
]

describe('reasoning on every offered chat model', () => {
  it('offers some, the Gemini ids among them', () => {
    expect(offered.length).toBeGreaterThan(10)
    expect(compatible).toBeDefined()
  })

  it.each(offered.map(o => [`${o.provider.id} ${o.model}`, o] as const))('%s', (_, o) => {
    const provider = o.provider.id
    const supports = o.provider.supportsThinking
    const control = reasoningControl(provider, o.model)
    if (!supports || control.kind === 'none') {
      expect(thinkingIssue(provider, o.model, supports, { enabled: true })).toBe('unsupported')
      return
    }
    expect(control.levels.map(l => l.level)).toEqual(
      expect.arrayContaining(['light', 'standard', 'deep'])
    )
    for (const option of control.levels) {
      // What the form sends for the level: the level, and its budget where the model takes one.
      const setting = {
        enabled: true,
        level: option.level,
        ...(typeof option.value === 'number' && { budgetTokens: option.value }),
      }
      expect(thinkingIssue(provider, o.model, true, setting), option.level).toBeNull()
      if (typeof option.value === 'number') {
        expect(option.value).toBeGreaterThanOrEqual(THINKING_MIN_BUDGET)
        expect(option.value).toBeLessThanOrEqual(control.maxBudget ?? THINKING_MAX_BUDGET)
      }
    }
    expect(thinkingIssue(provider, o.model, true, { enabled: false })).toBeNull()
  })
})

it('offers no model its vendor has withdrawn or is about to', () => {
  const withdrawn = PROVIDERS.flatMap(p =>
    Object.values(p.suggestedModels)
      .flat()
      .filter(model => modelRetirement(p.id, model))
  )
  expect(withdrawn).toEqual([])
})
