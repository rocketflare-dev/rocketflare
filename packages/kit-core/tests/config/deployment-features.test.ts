import type { AppConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { describe, expect, it, vi } from 'vitest'
import { deploymentFeatures } from '../../src/features/internal/resolve'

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
