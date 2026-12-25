/**
 * A unit's own `notify` announces `kit.notification.created` like the kit's, through the realtime
 * handle each context carries: a route's `ctx.realtime`, a Workflow step's, and
 * `stepRealtime(hub, ctx)` in a job or an event handler. `stepRealtime(hub)` nudges only, as before.
 */
import { createApp } from '@kit-app/api/index'
import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import {
  announcedTo,
  notificationListener,
} from '@rocketflare/kit-testkit/internal/notification-listener'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { describe, expect, it } from 'vitest'
import { notify } from '../../src/events'
import { createRouter, requestCtx } from '../../src/http'
import { stepRealtime } from '../../src/realtime-step'
import { workflowCtxOn } from '../../src/workflow'

const db = setupTestDatabase()

const router = createRouter()
router.post('/', async c => {
  const ctx = requestCtx(c)
  await notify(
    ctx.db,
    { tenantId: ctx.tenantId, userId: ctx.userId, type: 'bell.route', title: 'x' },
    ctx.realtime
  )
  return c.json({ ok: true })
})
const bell = {
  id: 'bell-fixture',
  kind: 'plugin',
  shared: { id: 'bell-fixture', label: 'Bell' },
  mounts: [['/api/bell-fixture', router]],
} as unknown as CoreUnit
const units = [...kit.units, bell, notificationListener()]

const typesIn = async (tenantId: string) =>
  (await announcedTo(db, tenantId)).map(e => (e.payload as { type: string }).type)

describe('a unit that notifies', () => {
  it('from a route, with ctx.realtime', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const app = createApp(units as never)
    const res = await request('/api/bell-fixture', { method: 'POST', headers }, { app })
    expect(res.status).toBe(200)
    expect(await typesIn(tenant.id)).toEqual(['bell.route'])
  })

  it('from a job, with stepRealtime(hub, ctx) and not without the context', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const ctx = { ...makeJobCtx({ db }), units }
    const input = { tenantId: tenant.id, userId: user.id, title: 'x' }
    const plain = stepRealtime(ctx.platform.realtime)
    await notify(ctx.db, { ...input, type: 'bell.plain' }, plain.realtime)
    await plain.settle()
    const step = stepRealtime(ctx.platform.realtime, ctx as never)
    await notify(ctx.db, { ...input, type: 'bell.job' }, step.realtime)
    await step.settle()
    expect(await typesIn(tenant.id)).toEqual(['bell.job'])
  })

  it('from a Workflow step, with the step’s realtime, before the step ends', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const env = createTestEnv()
    const config = loadConfig(env)
    const step = {
      do: (_name: string, a: unknown, b?: unknown) => ((b ?? a) as () => Promise<unknown>)(),
    }
    const workflow = workflowCtxOn(step as never, {
      env: env as never,
      config,
      logger: loggerFor(config, {}),
      platform: testPlatform(env),
      units: units as never,
      contracts: kit.contracts,
      openDatabase: () => ({ db, close: async () => {} }),
      tenantId: tenant.id,
    })
    await workflow.step('tell', async ctx => {
      await notify(
        ctx.db,
        { tenantId: tenant.id, userId: user.id, type: 'bell.step', title: 'x' },
        ctx.realtime.realtime
      )
    })
    expect(await typesIn(tenant.id)).toEqual(['bell.step'])
  })
})
