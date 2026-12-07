/**
 * `pnpm seed --feature <key>[=on|off][@<tenant-slug>]`: the parse, and the refusal of a key the
 * registry does not know. The writes are proven on Postgres in `tests/api/seed-features.test.ts`.
 * And the order the units' seed hooks run in: each after the units it requires or depends on.
 */
import { contracts } from '@rocketflare/shared/contracts'
import { describe, expect, it } from 'vitest'
import {
  featureKey,
  parseSeedFeatureArgs,
  runPluginSeedHooks,
  type SeedUnit,
  seedOrder,
} from '../../src/seed/seed-features'

describe('parseSeedFeatureArgs', () => {
  it('reads both spellings, the on/off suffix and a tenant slug, repeatably', () => {
    expect(
      parseSeedFeatureArgs([
        '--demo',
        '--feature',
        'hotel',
        '--feature=reports=off',
        '--feature',
        'hotel=on@sunshine-hotel',
      ])
    ).toEqual([
      { key: 'hotel', enabled: true },
      { key: 'reports', enabled: false },
      { key: 'hotel', enabled: true, tenantSlug: 'sunshine-hotel' },
    ])
  })

  it('is empty without --feature', () => {
    expect(parseSeedFeatureArgs(['--demo'])).toEqual([])
  })

  it('refuses a missing or malformed value by name', () => {
    expect(() => parseSeedFeatureArgs(['--feature'])).toThrow(/--feature needs a value/)
    expect(() => parseSeedFeatureArgs(['--feature', '--demo'])).toThrow(/needs a value/)
    expect(() => parseSeedFeatureArgs(['--feature=hotel=maybe'])).toThrow(
      /--feature hotel=maybe: expected/
    )
  })
})

describe('featureKey', () => {
  it('accepts a registered key and names the known ones for any other', () => {
    expect(featureKey(contracts, 'knowledge-facts')).toBe('knowledge-facts')
    expect(() => featureKey(contracts, 'no-such-flag')).toThrow(
      /unknown feature flag "no-such-flag" \(known: .*knowledge-facts/
    )
  })
})

describe('seedOrder', () => {
  const plugin = (id: string, ...requires: string[]): SeedUnit => ({
    shared: { id },
    requires: { plugins: requires },
  })
  const domain = (id: string, ...dependsOn: string[]): SeedUnit => ({ shared: { id }, dependsOn })
  const ids = (units: readonly SeedUnit[]) => units.map(u => u.shared.id)

  it('runs a unit after the units it requires or depends on, barrel order otherwise', () => {
    // Barrel order is alphabetical; productivity needs github, resourcing and crm.
    const units = [
      plugin('crm'),
      plugin('github'),
      plugin('hubspot', 'crm >=1.0.0'),
      plugin('productivity', 'github', 'resourcing', 'crm'),
      plugin('resourcing', 'crm >=1.0.0 <2.0.0'),
      plugin('slack', 'crm'),
      domain('billing', 'productivity'),
    ]
    expect(ids(seedOrder(units))).toEqual([
      'crm',
      'github',
      'hubspot',
      'resourcing',
      'productivity',
      'slack',
      'billing',
    ])
  })

  it('keeps barrel order with no edges, ignores a unit not installed and survives a cycle', () => {
    expect(ids(seedOrder([plugin('b'), plugin('a'), plugin('c')]))).toEqual(['b', 'a', 'c'])
    expect(ids(seedOrder([plugin('a', 'absent'), plugin('b')]))).toEqual(['a', 'b'])
    // A cycle runs once nothing else can, in barrel order.
    expect(ids(seedOrder([plugin('a', 'b'), plugin('b', 'a'), plugin('c')]))).toEqual([
      'c',
      'a',
      'b',
    ])
  })

  it('is the order runPluginSeedHooks runs the hooks in', async () => {
    const ran: string[] = []
    const hooked = (unit: SeedUnit): SeedUnit => ({
      ...unit,
      hooks: { seedDemo: async () => void ran.push(unit.shared.id) },
    })
    await runPluginSeedHooks(
      [hooked(plugin('a', 'b')), hooked(plugin('b'))],
      'seedDemo',
      {} as never,
      () => ({}) as never,
      () => {}
    )
    expect(ran).toEqual(['b', 'a'])
  })
})
