import type { AppConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { FeatureDefinition } from '@rocketflare/kit-contracts/registry/features'
import { describe, expect, it, vi } from 'vitest'
import {
  deploymentFeatures,
  shipsCoreFeature,
  shipsFeature,
} from '../../src/features/internal/resolve'

vi.mock('@kit-app/plugins/server', () => ({
  serverPlugins: [
    {
      shared: { id: 'fixture-a' },
      deploymentFeatures: (cfg: AppConfig) => (cfg.APP_NAME === 'on' ? ['plugin-flag'] : []),
    },
    { shared: { id: 'fixture-b' } },
  ],
}))

const config = (APP_NAME: string, FEATURES_ENABLED: string[] = []) =>
  ({ APP_NAME, FEATURES_ENABLED }) as unknown as AppConfig

describe('deploymentFeatures', () => {
  it('adds what a plugin switches on from its own config', async () => {
    expect(deploymentFeatures(config('on', ['core-flag']), kit.units)).toEqual([
      'core-flag',
      'plugin-flag',
    ])
  })

  it('leaves FEATURES_ENABLED alone when the plugin switches nothing on', async () => {
    expect(deploymentFeatures(config('off', ['core-flag']), kit.units)).toEqual(['core-flag'])
  })
})

describe('shipsFeature', () => {
  const vars = (FEATURES_ENABLED: string[], FEATURES_DISABLED: string[] = []) =>
    ({ APP_NAME: 'off', FEATURES_ENABLED, FEATURES_DISABLED }) as unknown as AppConfig
  const flag = (environmentGated: boolean): FeatureDefinition => ({
    label: 'Fixture',
    description: 'Registered by deployment-features.test.ts',
    defaultState: 'on',
    defaultRolloutUnit: 'tenant',
    environmentGated,
  })
  const flags = { 'fixture-gated': flag(true), 'fixture-open': flag(false) }

  it('ships the MCP server and integrations with nothing listed, and not once they are disabled', () => {
    expect(shipsCoreFeature(vars([]), kit.units, 'mcp')).toBe(true)
    expect(shipsCoreFeature(vars([]), kit.units, 'integrations')).toBe(true)
    expect(shipsCoreFeature(vars([], ['mcp']), kit.units, 'mcp')).toBe(false)
    expect(shipsCoreFeature(vars([], ['mcp']), kit.units, 'integrations')).toBe(true)
  })

  it('ships a gated flag only where listed, and a disabled one nowhere, listed or not', () => {
    expect(shipsFeature(vars([]), flags, [], 'fixture-gated')).toBe(false)
    expect(shipsFeature(vars(['fixture-gated']), flags, [], 'fixture-gated')).toBe(true)
    expect(
      shipsFeature(vars(['fixture-gated'], ['fixture-gated']), flags, [], 'fixture-gated')
    ).toBe(false)
    expect(shipsFeature(vars([]), flags, [], 'fixture-open')).toBe(true)
    expect(shipsFeature(vars([], ['fixture-open']), flags, [], 'fixture-open')).toBe(false)
    expect(shipsFeature(vars([]), flags, [], 'not-registered')).toBe(false)
  })
})
