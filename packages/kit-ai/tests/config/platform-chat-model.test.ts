/**
 * `AI_PLATFORM_CHAT_MODEL`, the Anthropic model the platform tier answers with. A bad value
 * fails config loading, naming the key, so a typo never reaches the first chat; blank is unset, as
 * every kit var reads a `KEY=` line from `.dev.vars`.
 */
import { DEFAULT_MODELS } from '@rocketflare/kit-contracts/ai/config'
import { buildConfig, ConfigError } from '@rocketflare/kit-core/config/build'
import { describe, expect, it } from 'vitest'
import { aiConfig, platformChatModel } from '../../src/config'
import { platformChat } from '../../src/models/internal/resolve'

const { loadConfig } = buildConfig({ slices: [aiConfig] as const, units: [] })
const load = (AI_PLATFORM_CHAT_MODEL?: string) =>
  loadConfig(AI_PLATFORM_CHAT_MODEL === undefined ? {} : { AI_PLATFORM_CHAT_MODEL })

describe('AI_PLATFORM_CHAT_MODEL', () => {
  it('is the kit’s default when unset or blank', () => {
    for (const value of [undefined, '', '   ']) {
      expect(platformChatModel(load(value))).toBe(DEFAULT_MODELS.anthropic)
    }
  })

  it('names a priced Claude model, trimmed', () => {
    expect(platformChatModel(load('claude-sonnet-5-5'))).toBe('claude-sonnet-5-5')
    expect(platformChatModel(load(' claude-opus-5-5 '))).toBe('claude-opus-5-5')
  })

  it.each([
    ['a typo the price table does not know', 'claude-sonet-5-5'],
    ['another provider’s model', 'gpt-5'],
    ['an id with spaces', 'claude sonnet'],
    ['a bare family prefix', 'claude-'],
  ])('fails config loading on %s, naming the key', (_, value) => {
    let error: unknown
    try {
      load(value)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ConfigError)
    expect((error as ConfigError).message).toMatch(
      /AI_PLATFORM_CHAT_MODEL: must be a Claude model id/
    )
  })

  it('is the model platformChat answers with under the operator’s key', () => {
    const key = { ANTHROPIC_API_KEY: 'sk-ant-platform-0123456789' }
    const set = platformChat({ ...load('claude-sonnet-5-5'), ...key } as never, { ai: null })
    expect(set).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-5-5' })
    const unset = platformChat({ ...load(), ...key } as never, { ai: null })
    expect(unset).toMatchObject({ provider: 'anthropic', model: DEFAULT_MODELS.anthropic })
  })
})
