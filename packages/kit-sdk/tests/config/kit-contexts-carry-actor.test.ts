/**
 * Every context the kit builds carries an actor. The published contexts require it
 * (`PluginContext.actor`, `AgentToolContext.actor`); the adapters still fall back for a context
 * that slips through without one, and this file holds that. The core contexts the dispatchers build hold it by type
 * (`JobContext`, `TaskContext`, and `EventContext` through `JobContext`), and each dispatcher and
 * adapter is run here over a context with no actor of its own:
 *
 * - the job consumer, for an envelope with no stamp: the system actor of the unit handling it;
 * - the cron dispatcher: the system actor of the unit that registered the task;
 * - a plugin Workflow's steps: the handed actor, else its unit's system actor, else kit-core's;
 * - `requestCtx`'s source (`actorOfAuth`): the auth context's stamp, else the session's facts;
 * - `toolCtx` and `agentCtx` over a context built by hand: the public actor;
 * - `jobCtx`, `cronCtx`, `emailCtx` and `eventCtx`: the core context's actor, as given.
 *
 * No database: the job has no tenant and the units are kit-kind, so nothing is read.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { EventContext } from '@rocketflare/kit-core/events/internal/types'
import { type JobContext, processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import { dispatchScheduled, type TaskContext } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { createLogger } from '@rocketflare/kit-core/observability/logger'
import {
  type Actor,
  actorOfAuth,
  personActor,
} from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import type { Step } from '@rocketflare/kit-core/platform/types'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { agentCtx, toolCtx } from '../../src/ai'
import { emailCtx } from '../../src/email'
import { eventCtx } from '../../src/emit'
import { cronCtx, jobCtx } from '../../src/jobs'
import { workflowCtxOn } from '../../src/workflow'

const PUBLIC = { kind: 'public' }
// No organisation is suspended: the cron dispatcher's one read of them answers none.
const db = { select: () => ({ from: () => ({ where: async () => [] }) }) } as unknown as Database

describe('the core contexts hold it by type', () => {
  it('JobContext, TaskContext and EventContext carry a required actor', () => {
    expectTypeOf<JobContext['actor']>().toEqualTypeOf<Actor>()
    expectTypeOf<TaskContext['actor']>().toEqualTypeOf<Actor>()
    expectTypeOf<EventContext['actor']>().toEqualTypeOf<Actor>()
  })
})

describe('the dispatchers set it', () => {
  it('a job with no stamp runs as the system actor of the unit that handles its type', async () => {
    const env = createTestEnv()
    const seen: Actor[] = []
    const spy = {
      id: 'actor-carrier',
      kind: 'kit',
      jobHandlers: {
        'email.send': async (_job: unknown, ctx: JobContext) => {
          seen.push(ctx.actor)
        },
      },
    } as unknown as CoreUnit
    const owner = kit.units.find(u => u.jobHandlers && 'email.send' in u.jobHandlers)
    const message = {
      id: crypto.randomUUID(),
      timestamp: new Date(),
      // No `tenantId` and no `actor` stamp: nothing is read, and the stamp names nobody.
      body: {
        id: crypto.randomUUID(),
        type: 'email.send',
        enqueuedAt: new Date().toISOString(),
        payload: { emailId: crypto.randomUUID() },
      },
      attempts: 1,
      ack: vi.fn(),
      retry: vi.fn(),
    }
    await processJobsBatch(
      { queue: 'jobs', messages: [message], ackAll: vi.fn(), retryAll: vi.fn() } as never,
      {
        env,
        config: loadConfig(env),
        logger: createLogger({ level: 'silent' }),
        platform: testPlatform(env),
        units: [...kit.units, spy],
        contracts: kit.contracts,
        createDb: () => ({ db, close: async () => {} }),
      }
    )
    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([systemActor(owner?.id ?? KIT_UNIT_IDS.core)])
  })

  it('a cron task runs as the system actor of the unit that registered it', async () => {
    const env = createTestEnv()
    const seen: Actor[] = []
    const task = {
      name: 'actor-carrier',
      allTenants: true,
      run: async (ctx: TaskContext) => {
        seen.push(ctx.actor)
      },
    }
    const unit = { id: 'kit:actor-carrier', kind: 'kit', scheduledTasks: { '0 * * * *': [task] } }
    await dispatchScheduled(
      { units: [...kit.units, unit as unknown as CoreUnit], contracts: kit.contracts },
      {
        env,
        config: loadConfig(env),
        platform: testPlatform(env),
        openDatabase: () => ({ db, close: async () => {} }),
        waitUntil: () => {},
        closeWhenSettled: async (close: () => Promise<void>) => {
          await close()
        },
      } as never,
      '0 * * * *',
      { '0 * * * *': [task as never] }
    )
    expect(seen).toEqual([systemActor('kit:actor-carrier')])
  })

  it("a plugin Workflow's steps: the handed actor, else its unit's, else kit-core's", async () => {
    const step = {
      do: async (_name: string, a: unknown, b?: unknown) =>
        ((typeof a === 'function' ? a : b) as () => Promise<unknown>)(),
      waitForEvent: async () => undefined,
    } as unknown as Step
    const env = createTestEnv()
    const base = {
      env,
      config: loadConfig(env),
      logger: createLogger({ level: 'silent' }),
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      openDatabase: () => ({ db, close: async () => {} }),
    }
    const actorOf = async (extra: { actor?: Actor; unit?: string }) =>
      workflowCtxOn(step, { ...base, ...extra }).step(`s-${Math.random()}`, async ctx => ctx.actor)
    const person = personActor('session', {
      userId: 'u',
      tenantId: 't',
      role: 'member',
      groupIds: [],
    })
    expect(await actorOf({ actor: person })).toBe(person)
    expect(await actorOf({ unit: 'example-feature' })).toEqual(systemActor('example-feature'))
    expect(await actorOf({})).toEqual(systemActor(KIT_UNIT_IDS.core))
  })
})

describe('the adapters hand one on', () => {
  it("a request's actor: the auth context's stamp, else the session's facts", () => {
    const stamped = personActor('apiKey', {
      userId: 'u',
      tenantId: 't',
      role: 'admin',
      groupIds: [],
    })
    const auth = {
      user: { id: 'u' },
      tenantId: 't',
      tenantUser: { role: 'member' as const },
      groups: [{ id: 'g' }],
    }
    expect(actorOfAuth({ ...auth, actor: stamped })).toBe(stamped)
    expect(actorOfAuth(auth)).toEqual(
      personActor('session', { userId: 'u', tenantId: 't', role: 'member', groupIds: ['g'] })
    )
  })

  it('toolCtx and agentCtx over a context built by hand with none: the public actor', () => {
    const env = createTestEnv()
    const scope = { tenantId: 't', userId: null, groupIds: [], bypass: false }
    const tool = {
      db,
      cfg: loadConfig(env),
      env,
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      scope,
    }
    // A context with no actor no longer typechecks; one that slips through still gets the public.
    // @ts-expect-error `actor` is required
    expect(toolCtx(tool).actor).toEqual(PUBLIC)
    const person = personActor('session', {
      userId: 'u',
      tenantId: 't',
      role: 'member',
      groupIds: [],
    })
    expect(toolCtx({ ...tool, actor: person }).actor).toBe(person)

    const agent = {
      db,
      cfg: loadConfig(env),
      env,
      logger: createLogger({ level: 'silent' }),
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      tenantId: 't',
      runId: 'r',
      userId: null,
    }
    expect(agentCtx(agent as never).actor).toEqual(PUBLIC)
    expect(agentCtx({ ...agent, actor: person } as never).actor).toBe(person)
  })

  it("jobCtx, cronCtx, emailCtx and eventCtx hand on the core context's actor", () => {
    const env = createTestEnv()
    const actor = systemActor('example-feature')
    const base = {
      db,
      env,
      config: loadConfig(env),
      logger: createLogger({ level: 'silent' }),
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      actor,
    }
    expect(jobCtx(base).actor).toBe(actor)
    expect(cronCtx({ ...base, waitUntil: () => {} }).actor).toBe(actor)
    expect(emailCtx({ ...base, waitUntil: () => {} }).actor).toBe(actor)
    const event = { id: 'e', name: 'x', tenantId: 't', actorUserId: null, payload: {} }
    expect(eventCtx({ ...base, event } as never).actor).toBe(actor)
  })
})
