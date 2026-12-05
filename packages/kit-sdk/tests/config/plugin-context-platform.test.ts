/**
 * A plugin's contexts carry the platform their entry point holds, and every capability they hand
 * out comes from it — never from `env`. Each case builds a context over a platform whose members
 * are recorders while `env` holds working bindings of its own, so a context that reached for the
 * binding again would put the message, the nudge or the store in the wrong place.
 *
 * Also the import rule this rests on: the plugin SDK's files (everything a plugin's contexts are
 * built from, `plugins/api/**` but the two app-owned entries, `plugins/types.ts`) import nothing
 * from `platform/cloudflare/` and nothing from `cloudflare:workers`. The two entries that do are
 * the app's (`index.ts`, `peers.ts`), which is where a runtime is chosen.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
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
import { kitFile, kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import { contracts } from '@rocketflare/shared/contracts'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { emailCtx } from '../../src/email'
import { eventCtx } from '../../src/emit'
import { cronCtx, jobCtx } from '../../src/jobs'

const ping = {
  type: 'email.send' as const,
  payload: { to: 'p@example.test', subject: 'S', html: '<p>x</p>', reason: 'context-platform' },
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
  const repo = fileURLToPath(new URL('../../../../', import.meta.url))
  /** The app's own entries over the SDK: they choose the runtime, so they may import it. */
  const APP_ENTRIES = new Set([
    'apps/web/src/plugins/api/index.ts',
    'apps/web/src/plugins/api/peers.ts',
  ])
  // kit-sdk, in place (`plugins/api/`, the app's entries beside it) or moved, and its plugin types.
  const SDK = [
    ...new Set([
      ...kitFiles('kit-sdk', { match: /\.tsx?$/ }).filter(f => !APP_ENTRIES.has(f)),
      kitFile('kit-sdk/plugin-types'),
    ]),
  ]

  it('finds the files it guards', () => {
    expect(SDK).toContain(kitFile('kit-sdk/http'))
    expect(SDK).toContain(kitFile('kit-sdk/jobs'))
    expect(SDK.length).toBeGreaterThan(20)
  })

  it.each(SDK)('%s', file => {
    const text = readFileSync(path.join(repo, file), 'utf8')
    const imports = text.match(/^(?:import|export)[^;]*?from '([^']+)'/gms) ?? []
    for (const line of imports) {
      expect(line, file).not.toMatch(/(platform\/cloudflare|kit-platform-cloudflare)(\/|')/)
      expect(line, file).not.toMatch(/'cloudflare:workers'/)
    }
  })
})
