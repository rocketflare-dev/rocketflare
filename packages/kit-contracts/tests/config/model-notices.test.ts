import { modelNotice, modelNoticeText, modelRetirement } from '@rocketflare/kit-contracts/ai/config'
import { describe, expect, it } from 'vitest'

const DAY = new Date('2026-12-19T12:00:00Z')

describe('model notices', () => {
  it('matches a retired model and its dated snapshots, never a longer name', () => {
    expect(modelRetirement('openai', 'gpt-4o')?.retires).toBe('2027-01-14')
    expect(modelRetirement('openai', 'gpt-4o-2024-08-06')?.retires).toBe('2027-01-14')
    expect(modelRetirement('anthropic', 'claude-opus-4-5-20251101')?.replacement).toBe(
      'claude-opus-5-5'
    )
    expect(modelRetirement('anthropic', 'claude-opus-4-6')).toBeNull()
    expect(modelRetirement('openai', 'gpt-4o-mini')?.replacement).toBe('gpt-6-luna')
    expect(modelRetirement('openai', 'gpt-6-luna')).toBeNull()
  })

  it('says retiring before the date, retired after, and names the replacement', () => {
    const retiring = modelNotice('openai', 'gpt-4.1', [], DAY)
    expect(retiring).toEqual({ kind: 'retiring', retires: '2027-01-14', replacement: 'gpt-6-luna' })
    if (!retiring) throw new Error('expected a notice')
    expect(modelNoticeText(retiring)).toBe(
      'The provider retires this model on 14 Jan 2027. Move to gpt-6-luna.'
    )
    expect(modelNotice('openai', 'gpt-4.1', [], new Date('2027-01-14T00:00:00Z'))?.kind).toBe(
      'retired'
    )
  })

  it('flags a model the picker no longer lists, and nothing for a listed one or an open endpoint', () => {
    const offered = ['gpt-6-luna', 'gpt-6.2-sol']
    expect(modelNotice('openai', 'gpt-5.6-luna', offered, DAY)).toEqual({ kind: 'not_offered' })
    expect(modelNotice('openai', 'gpt-6-luna', offered, DAY)).toBeNull()
    expect(modelNotice('openai_compatible', 'anything', [], DAY)).toBeNull()
  })
})
