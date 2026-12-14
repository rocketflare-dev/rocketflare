/**
 * The config builder (`kit-config/build.ts`) and the app's composition (`src/config.ts`): the type
 * is each slice inferred alone and intersected, so no index signature and no widened member; the
 * slices' shapes merge into one schema with the units' after them; every slice's refinement runs, in
 * order, once every key parsed; and two slices declaring one key are refused. Over fixture slices,
 * and over the app's own: `AppConfig` is exactly what the app composes, and holds every package's
 * slice. It holds in any app: an app's own `appConfig` keys are in the composition too.
 */

import { type AppConfig, type ComposedConfig, ConfigError, loadConfig } from '@kit-app/config'
import type { AgentsConfig, AgentsSliceConfig } from '@rocketflare/kit-agents/config'
import type { AiConfig, AiSliceConfig } from '@rocketflare/kit-ai/config'
import type { McpConfig, McpSliceConfig } from '@rocketflare/kit-mcp/config'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import type { CoreConfig } from '../../src/config'
import {
  buildConfig,
  type ConfigOf,
  ConfigSliceCollisionError,
  configSlice,
} from '../../src/config/build'
import type { AppConfig as RegisteredAppConfig } from '../../src/config/registry'

const low = configSlice(
  { LOW_NAME: z.string().default('low'), LOW_ON: z.enum(['yes', 'no']).default('no') },
  (cfg, ctx) => {
    if (cfg.LOW_ON === 'yes' && cfg.LOW_NAME === 'low') {
      ctx.addIssue({ code: 'custom', path: ['LOW_NAME'], message: 'low first' })
    }
  }
)
const high = configSlice({ HIGH_COUNT: z.coerce.number().int().default(3) }, (cfg, ctx) => {
  if (cfg.HIGH_COUNT > 5) ctx.addIssue({ code: 'custom', path: ['HIGH_COUNT'], message: 'high' })
})
const empty = configSlice({})
const unit = { config: { UNIT_KEY: z.enum(['a', 'b']) } }

describe('buildConfig', () => {
  const built = buildConfig({ slices: [low, high, empty] as const, units: [unit] })

  it('types the config as each slice inferred alone, intersected: no index signature', () => {
    type C = ReturnType<typeof built.loadConfig>
    expectTypeOf<C>().toEqualTypeOf<{
      LOW_NAME: string
      LOW_ON: 'yes' | 'no'
      HIGH_COUNT: number
    }>()
    expectTypeOf<string>().not.toExtend<keyof C>()
    expectTypeOf<ConfigOf<[typeof empty]>>().toEqualTypeOf<object>()
  })

  it("validates a unit's key with everything else, but leaves it out of the type", () => {
    const cfg = built.loadConfig({ UNIT_KEY: 'a' })
    expect(cfg).toEqual({ LOW_NAME: 'low', LOW_ON: 'no', HIGH_COUNT: 3, UNIT_KEY: 'a' })
    // @ts-expect-error a unit's key is not on the composed type
    expect(cfg.UNIT_KEY).toBe('a')
    expect(() => built.loadConfig({ UNIT_KEY: 'c' })).toThrow(ConfigError)
    expect(() => built.loadConfig({})).toThrow(/UNIT_KEY/)
  })

  it('runs every slice’s refinement in order, and none while a key is invalid', () => {
    const issues = (env: object) => {
      try {
        built.loadConfig(env)
        return []
      } catch (e) {
        return (e as ConfigError).issues.map(i => i.message)
      }
    }
    expect(issues({ UNIT_KEY: 'a', LOW_ON: 'yes', HIGH_COUNT: '9' })).toEqual(['low first', 'high'])
    expect(issues({ UNIT_KEY: 'x', LOW_ON: 'yes', HIGH_COUNT: '9' })).toEqual([
      expect.stringMatching(/expected one of/),
    ])
  })

  it('refuses two slices that declare one key', () => {
    const again = configSlice({ HIGH_COUNT: z.string() })
    expect(() => buildConfig({ slices: [high, again], units: [] })).toThrow(
      ConfigSliceCollisionError
    )
  })

  it('lets a unit’s key replace a slice’s, as the single schema did', () => {
    const over = buildConfig({ slices: [high], units: [{ config: { HIGH_COUNT: z.string() } }] })
    expect(over.loadConfig({ HIGH_COUNT: 'many' })).toEqual({ HIGH_COUNT: 'many' })
  })

  it('memoises on the env object and caches no failure', () => {
    const env = { UNIT_KEY: 'b' }
    expect(built.loadConfig(env)).toBe(built.loadConfig(env))
    const bad: Record<string, string> = { UNIT_KEY: 'z' }
    expect(() => built.loadConfig(bad)).toThrow(ConfigError)
    bad.UNIT_KEY = 'a'
    expect(built.loadConfig(bad).HIGH_COUNT).toBe(3)
  })
})

describe('the app’s composition', () => {
  it('is the loader the app hands the kit: kit.config, and the test kit’s through it', async () => {
    const { kit } = await import('@kit-app/kit')
    expect(kit.config).toBe(loadConfig)
    const env = { APP_URL: 'http://localhost:3001' } as unknown as TestEnv
    expect(testHost.config(env)).toBe(loadConfig(env))
  })

  it('registers its type: kit code’s AppConfig is exactly what the app composes', () => {
    expectTypeOf<RegisteredAppConfig>().toEqualTypeOf<ComposedConfig>()
    expectTypeOf<AppConfig>().toEqualTypeOf<ComposedConfig>()
    expectTypeOf<ReturnType<typeof loadConfig>>().toEqualTypeOf<AppConfig>()
    // Every package's slice is in it, whatever the app adds of its own (its `appConfig`, a
    // slice more): which slices the kit itself composes is pinned in tests/kit-only.
    expectTypeOf<AppConfig>().toExtend<
      CoreConfig & AiSliceConfig & AgentsSliceConfig & McpSliceConfig
    >()
  })

  it('hands a package function its slice: the whole config fits, a lower one does not', () => {
    const aiOnly = (cfg: AiConfig) => cfg.AGENT_MAX_TURNS
    const agentsOnly = (cfg: AgentsConfig) => cfg.AGENT_INTERRUPT_TIMEOUT
    const mcpOnly = (cfg: McpConfig) => cfg.MCP_GRANT_IDLE_DAYS
    const cfg = loadConfig({ APP_URL: 'http://localhost:3001' })
    expect([aiOnly(cfg), agentsOnly(cfg), mcpOnly(cfg)]).toEqual([30, '168 hours', 30])
    const core = cfg as CoreConfig
    // @ts-expect-error a core-only config lacks the ai keys
    aiOnly(core)
    // @ts-expect-error an ai config lacks the agents keys
    agentsOnly(cfg as AiConfig)
    // @ts-expect-error a core-only config lacks the mcp keys
    mcpOnly(core)
  })
})
