/**
 * The published `workflowCtx(step, env, config, logger)` — what a plugin's own Workflow class
 * calls from `run()` — takes its platform and its database from the app's own `kit.platform` and
 * `kit.database`, once per run for the platform and once per step for the database, and carries
 * the app's units. No database: the opener is a spy.
 */

import type { DatabaseHandle } from '@rocketflare/kit-core/db/client'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { workflowCtx } from '@/plugins/api'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('workflowCtx', () => {
  it('opens each step’s database through kit.database and builds the platform with kit.platform', async () => {
    const env = createTestEnv()
    const config = loadConfig(env)
    const platform = kit.platform(env, config)
    const platformSpy = vi.spyOn(kit, 'platform').mockReturnValue(platform)
    const closes: number[] = []
    const handle = (n: number) =>
      ({ db: { n }, close: async () => void closes.push(n) }) as unknown as DatabaseHandle
    let opened = 0
    const databaseSpy = vi.spyOn(kit, 'database').mockImplementation(() => handle(++opened))

    const { step } = createFakeWorkflowStep()
    const ctx = workflowCtx(step as never, env, config, loggerFor(config))
    expect(platformSpy).toHaveBeenCalledTimes(1)
    expect(platformSpy).toHaveBeenCalledWith(env, config)
    expect(ctx.platform).toBe(platform)
    expect(databaseSpy).not.toHaveBeenCalled()

    const seen: unknown[] = []
    await ctx.step('one', async s => {
      seen.push(s.db, s.units)
    })
    await ctx.step('two', async s => {
      seen.push(s.db)
    })
    expect(databaseSpy).toHaveBeenCalledTimes(2)
    expect(databaseSpy).toHaveBeenCalledWith(env, config)
    expect(seen[0]).toEqual({ n: 1 })
    expect([...(seen[1] as readonly unknown[])]).toEqual([...kit.units])
    expect(seen[2]).toEqual({ n: 2 })
    expect(closes).toEqual([1, 2])
  })
})
