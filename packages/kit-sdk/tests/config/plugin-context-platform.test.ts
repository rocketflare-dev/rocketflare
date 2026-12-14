/**
 * A plugin's contexts carry the platform their entry point holds, and every capability they hand
 * out comes from it — never from `env`. Each case builds a context over a platform whose members
 * are recorders while `env` holds working bindings of its own, so a context that reached for the
 * binding again would put the message, the nudge or the store in the wrong place.
 *
 * Also the import rule this rests on: kit-sdk's files (everything a plugin's contexts are built
 * from, its plugin types included) import nothing from `platform/cloudflare/` and nothing from
 * `cloudflare:workers`. The app's plugin barrels, which choose a runtime, are not the package's.
 */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '@kit-app/config'
import { contracts } from '@kit-app/shared/contracts'
import type { Database } from '@rocketflare/kit-core/db/client'
import { createLogger } from '@rocketflare/kit-core/observability/logger'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { EMPTY_PLATFORM, type Platform } from '@rocketflare/kit-core/platform/types'
import { RecordingRealtimeHub } from '@rocketflare/kit-core/testing/internal/realtime-hub'
import { MemoryStorage } from '@rocketflare/kit-core/testing/internal/storage'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { describe, expect, it } from 'vitest'
import { emailCtx } from '../../src/email'
import { eventCtx } from '../../src/emit'
import { cronCtx, jobCtx } from '../../src/jobs'

const ping = {
  type: 'email.send' as const,
  payload: { emailId: '00000000-0000-4000-8000-000000000001' },
}

function parts() {
  const env = createTestEnv()
  const jobs = new RecordingJobsQueue()
  const realtime = new RecordingRealtimeHub()
  const storage = new MemoryStorage()
  const platform: Platform = { ...EMPTY_PLATFORM, jobs, realtime, storage }
  const base = {
    db: {} as Database,
    env,
    config: loadConfig(env),
    logger: createLogger({ level: 'silent' }),
    platform,
    units: [],
    contracts,
    actor: systemActor(KIT_UNIT_IDS.core),
  }
  return { env, jobs, realtime, storage, platform, base }
}

describe('a background context is built from its platform', () => {
  const builders = {
    jobCtx: (b: ReturnType<typeof parts>['base']) => jobCtx(b),
    cronCtx: (b: ReturnType<typeof parts>['base']) => cronCtx({ ...b, waitUntil: () => {} }),
    emailCtx: (b: ReturnType<typeof parts>['base']) => emailCtx({ ...b, waitUntil: () => {} }),
  }

  it.each(Object.keys(builders) as (keyof typeof builders)[])('%s', async name => {
    const { env, jobs, realtime, storage, platform, base } = parts()
    const ctx = builders[name](base)

    expect(ctx.platform).toBe(platform)
    expect(ctx.storage()).toBe(storage)

    await ctx.enqueue(ping)
    expect(jobs.jobs.map(j => j.type)).toEqual(['email.send'])
    expect(stubs(env).queue.messages).toEqual([])

    await ctx.nudge('t1', 'example-note', 'n1')
    expect(realtime.sends).toHaveLength(1)
    expect(stubs(env).hub.broadcasts).toEqual([])
  })

  it('a context without a store answers 503 rather than reaching for the FILES binding', () => {
    const { base } = parts()
    const ctx = jobCtx({ ...base, platform: { ...base.platform, storage: null } })
    expect(() => ctx.storage()).toThrow(/File storage is not configured/)
  })
})

describe('an event context is built from its platform', () => {
  it('carries it, and nudges and enqueues through it', async () => {
    const { env, jobs, realtime, platform, base } = parts()
    const ctx = eventCtx({
      ...base,
      event: {
        id: 'e1',
        type: 'example.thing',
        tenantId: 't1',
        actorUserId: null,
        occurredAt: new Date().toISOString(),
        payload: {},
      } as never,
    })
    expect(ctx.platform).toBe(platform)
    await ctx.enqueue(ping)
    await ctx.nudge('example-note', 'n1')
    expect(jobs.jobs).toHaveLength(1)
    expect(realtime.sends).toHaveLength(1)
    expect(stubs(env).queue.messages).toEqual([])
  })
})

describe('the plugin SDK names no runtime', () => {
  const pkg = fileURLToPath(new URL('../../', import.meta.url))
  // Every source file of kit-sdk, its plugin types included.
  const SDK = readdirSync(path.join(pkg, 'src'), { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && /\.tsx?$/.test(e.name))
    .map(e => path.relative(pkg, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort()

  it('finds the files it guards', () => {
    expect(SDK).toContain('src/http.ts')
    expect(SDK).toContain('src/jobs.ts')
    expect(SDK).toContain('src/plugin-types.ts')
    expect(SDK.length).toBeGreaterThan(20)
  })

  it.each(SDK)('%s', file => {
    const text = readFileSync(path.join(pkg, file), 'utf8')
    const imports = text.match(/^(?:import|export)[^;]*?from '([^']+)'/gms) ?? []
    for (const line of imports) {
      expect(line, file).not.toMatch(/(platform\/cloudflare|kit-platform-cloudflare)(\/|')/)
      expect(line, file).not.toMatch(/'cloudflare:workers'/)
    }
  })
})
