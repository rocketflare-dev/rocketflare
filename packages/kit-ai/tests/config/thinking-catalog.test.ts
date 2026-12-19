/**
 * Thinking, for every chat model the kit offers (each provider's picker, its default and its
 * presets' defaults): where the settings form shows the switch, switching it on can be saved —
 * with no budget, or with one where the model takes a budget — and where it does not, the server
 * refuses it. `thinkingIssue` is the one rule both sides apply.
 */
import { defaultModelFor, presetsFor } from '@rocketflare/kit-contracts/ai/config'
import { modelTraits, thinkingIssue } from '@rocketflare/kit-contracts/ai/internal/models'
import { describe, expect, it } from 'vitest'
import { PROVIDERS } from '../../src/models/providers'

const offered = PROVIDERS.filter(p => p.scopes.includes('chat')).flatMap(p => {
  const models = new Set([
    ...p.suggestedModels.chat,
    defaultModelFor(p.id, 'chat'),
    ...presetsFor(p.id, 'chat').map(preset => preset.defaultModel),
  ])
  return [...models].filter(Boolean).map(model => ({ provider: p, model }))
})

describe('thinking on every offered chat model', () => {
  it('offers some', () => {
    expect(offered.length).toBeGreaterThan(10)
  })

  it.each(offered.map(o => [`${o.provider.id} ${o.model}`, o] as const))('%s', (_, o) => {
    const traits = modelTraits(o.provider.id, o.model)
    // What the form shows: the switch where the provider and the model both have a control.
    const showsSwitch = o.provider.supportsThinking && traits.thinking !== 'none'
    const on = thinkingIssue(traits, o.provider.supportsThinking, { enabled: true })
    if (!showsSwitch) {
      expect(on).toBe('unsupported')
      return
    }
    // The form asks for a budget exactly where it shows the field.
    expect(on).toBe(traits.thinking === 'extended' ? 'budget_required' : null)
    expect(
      thinkingIssue(traits, true, { enabled: true, budgetTokens: 2048 }),
      'with a budget it saves'
    ).toBeNull()
    expect(thinkingIssue(traits, true, { enabled: false })).toBeNull()
  })
})
