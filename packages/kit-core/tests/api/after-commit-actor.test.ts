/**
 * Work a unit queues from a hook run after a commit (`afterMembershipEnded`,
 * `onTenantStatusChanged`) is stamped with that unit's system actor, not the request's person, so
 * a job it queues into an organisation the person is not a member of runs instead of being
 * refused `enqueuer_lost_access` (`afterCommitFor`, `platformReplacingStampAs`).
 */

import { loadConfig } from '@kit-app/config'
import { activityEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { JobContext } from '../../src/jobs/internal/consumer'
import { processJobsBatch } from '../../src/jobs/internal/consumer'
import { platformActingAs } from '../../src/jobs/internal/job-actor'
import { buildJobEnvelope } from '../../src/jobs/internal/producer'
import type { Logger } from '../../src/observability/logger'
import { runTenantStatusChangedHooks } from '../../src/org/internal/tenant-creation'
import { personActor } from '../../src/permissions/internal'
import type { Platform } from '../../src/platform/types'
import { runAfterMembershipEndedHooks } from '../../src/units/unit-hooks'
import type { AfterCommitContext, CoreUnit } from '../../src/units/units'

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

/** What a request hands a dispatcher: its platform, stamping the person who acted in `tenantId`. */
function requestAfter(env: TestEnv, userId: string, tenantId: string): AfterCommitContext {
  const person = personActor('session', { userId, tenantId, role: 'owner', groupIds: [] })
  const platform = platformActingAs(testPlatform(env), person) as Platform
  return { platform, config: loadConfig(env), logger: fakeLogger() }
}

/** A `chat.compact` job for `tenantId`, as a unit's hook would queue one. */
const compactJob = (tenantId: string) =>
  buildJobEnvelope({
    type: 'chat.compact',
    payload: { tenantId, conversationId: crypto.randomUUID() },
  } as never)

const unit = (id: string, hooks: CoreUnit['hooks']) =>
  ({ id, kind: 'domain', shared: { id }, hooks }) as unknown as CoreUnit

const queued = (env: TestEnv) => stubs(env).queue.messages.map(m => (m.body as JobEnvelope).actor)

/** Consume what `env`'s queue holds with a spy handling `chat.compact`; answers the actors seen. */
async function consumeQueued(env: TestEnv) {
  const seen: unknown[] = []
  const spy = {
    id: 'actor-spy',
    kind: 'kit',
    jobHandlers: {
      'chat.compact': async (_job: JobEnvelope, ctx: JobContext) => void seen.push(ctx.actor),
    },
  } as unknown as CoreUnit
  const messages = stubs(env).queue.messages.map(m => ({
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body: m.body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }))
  await processJobsBatch(
    { queue: 'rocketflare-jobs', messages, ackAll: vi.fn(), retryAll: vi.fn() } as never,
    {
      env,
      config: loadConfig(env),
      logger: fakeLogger(),
      platform: testPlatform(env),
      units: [...kit.units, spy],
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    }
  )
  return seen
}

const refusals = (tenantId: string) =>
  db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, 'job.refused')))

describe('work queued after a commit', () => {
  it('from afterMembershipEnded is stamped with each unit’s system actor', async () => {
    const env = createTestEnv()
    const tenantId = crypto.randomUUID()
    const enqueue = async (_db: unknown, _e: unknown, after: AfterCommitContext) =>
      void (await after.platform.jobs?.send(compactJob(tenantId)))
    const units = [
      unit('first', { afterMembershipEnded: enqueue }),
      unit('second', { afterMembershipEnded: enqueue }),
    ]
    const ending = { userId: crypto.randomUUID(), reason: 'member_removed' as const }
    const after = requestAfter(env, crypto.randomUUID(), tenantId)
    await runAfterMembershipEndedHooks(db, units, [ending], after)
    expect(queued(env)).toEqual([
      { kind: 'system', unit: 'first' },
      { kind: 'system', unit: 'second' },
    ])
  })

  it('from onTenantStatusChanged is stamped with the unit’s system actor', async () => {
    const env = createTestEnv()
    const tenantId = crypto.randomUUID()
    const units = [
      unit('status', {
        onTenantStatusChanged: async (_db, _t, _s, _env, after) =>
          void (await after?.platform.jobs?.send(compactJob(tenantId))),
      }),
    ]
    const after = requestAfter(env, crypto.randomUUID(), tenantId)
    await runTenantStatusChangedHooks(db, tenantId, 'suspended', units, env, after.logger, after)
    expect(queued(env)).toEqual([{ kind: 'system', unit: 'status' }])
  })

  it('into an organisation the person is not in runs as the unit, never refused', async () => {
    const env = createTestEnv()
    const { tenant: theirs, user } = await createTestTenantWithUser(db, 'owner')
    const { tenant: other } = await createTestTenantWithUser(db, 'owner')
    const units = [
      unit('notifier', {
        afterMembershipEnded: async (_db, _endings, after) =>
          void (await after.platform.jobs?.send(compactJob(other.id))),
      }),
    ]
    const ending = { userId: crypto.randomUUID(), tenantId: theirs.id, reason: 'member_removed' }
    const after = requestAfter(env, user.id, theirs.id)
    await runAfterMembershipEndedHooks(db, units, [ending as never], after)
    expect(await consumeQueued(env)).toEqual([{ kind: 'system', unit: 'notifier' }])
    expect(await refusals(other.id)).toEqual([])
  })

  it('the same job on the request’s own platform is the person’s, and refused there', async () => {
    const env = createTestEnv()
    const { tenant: theirs, user } = await createTestTenantWithUser(db, 'owner')
    const { tenant: other } = await createTestTenantWithUser(db, 'owner')
    const after = requestAfter(env, user.id, theirs.id)
    await after.platform.jobs?.send(compactJob(other.id))
    expect(await consumeQueued(env)).toEqual([])
    expect(await refusals(other.id)).toHaveLength(1)
  })

  it('a hook that throws is logged and the next unit still runs', async () => {
    const env = createTestEnv()
    const calls: string[] = []
    const units = [
      unit('broken', {
        afterMembershipEnded: async () => {
          calls.push('broken')
          throw new Error('hook failed')
        },
      }),
      unit('last', { afterMembershipEnded: async () => void calls.push('last') }),
    ]
    const after = requestAfter(env, crypto.randomUUID(), crypto.randomUUID())
    const ending = { userId: crypto.randomUUID(), reason: 'blocked' as const }
    await expect(runAfterMembershipEndedHooks(db, units, [ending], after)).resolves.toBeUndefined()
    expect(calls).toEqual(['broken', 'last'])
    expect(after.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ plugin: 'broken' }),
      'membership ended: unit afterMembershipEnded hook failed'
    )
  })

  it('no endings, or no context, calls no hook', async () => {
    const env = createTestEnv()
    const hook = vi.fn(async () => {})
    const units = [unit('quiet', { afterMembershipEnded: hook })]
    const after = requestAfter(env, crypto.randomUUID(), crypto.randomUUID())
    await runAfterMembershipEndedHooks(db, units, [], after)
    await runAfterMembershipEndedHooks(
      db,
      units,
      [{ userId: crypto.randomUUID(), reason: 'blocked' }],
      undefined
    )
    expect(hook).not.toHaveBeenCalled()
  })
})
