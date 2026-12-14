/**
 * A unit's outside mounts through the REAL app (`createApp`, over a fixture unit put in front of
 * the app's own list, so the real one is untouched):
 *
 * - a public one answers with no session, before the authed table, rate-limited per IP, and
 *   `publicCtx` knows its unit (so `requireOn` reads that unit's kill switch);
 * - an authed one is behind `authMiddleware` (401 with no credential), answers a member as the
 *   unit (its stamp), passes its own gate, and is closed (404 `domain_unavailable`) once the
 *   organisation turns the unit off — the same chain as a mount at `/api/<id>`;
 * - building the app over a unit whose outside path collides with a kit route or another unit's
 *   prefix fails, naming both.
 *
 * The checks themselves, with no database, are `tests/config/outside-mounts.test.ts`.
 */

import { createApp } from '@kit-app/api/index'
import { domainSettings } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createRouter } from '@rocketflare/kit-sdk/http'
import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { publicCtx } from '@rocketflare/kit-sdk/public'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import type { MiddlewareHandler } from 'hono'
import { describe, expect, it } from 'vitest'
import type { CoreUnit } from '../../src/units/units'

const ID = 'outside-fixture'
const HOOK = '/api/outside-fixture-vendor/webhook'
const AUTHED = '/api/outside-fixture-vendor-console'

const hook = createRouter()
hook.post('/', async c => {
  const ctx = publicCtx(c)
  const tenant = c.req.query('tenant')
  if (tenant) await ctx.requireOn(tenant)
  return c.json({ unit: ctx.unitId ?? null })
})
const consoleRouter = createRouter()
consoleRouter.get('/', c => c.json({ unit: c.get('unitId') ?? null }))
/** The unit's own gate on the authed outside mount: a header it refuses on. */
const gate: MiddlewareHandler = async (c, next) => {
  if (c.req.header('x-refuse')) return c.json({ error: 'gated', statusCode: 404 }, 404)
  await next()
}

const fixture = {
  shared: { id: ID, label: 'Outside fixture' },
  outsideMounts: [
    {
      path: HOOK,
      router: hook,
      access: 'public',
      reason: "the vendor's console fixes this URL",
      rateLimit: { max: 3, windowSeconds: 60 },
    },
    {
      path: AUTHED,
      router: consoleRouter,
      access: 'authed',
      reason: 'an older client calls this path',
      gate,
    },
  ],
} satisfies AnyServerPlugin
const unit = { ...fixture, id: ID, kind: 'plugin' } as unknown as CoreUnit
const app = createApp([unit, ...kit.units] as never)

const db = setupTestDatabase()

describe('a public outside mount', () => {
  it('answers with no session, as its unit, and is rate-limited per IP', async () => {
    const env = createTestEnv()
    const from = (ip: string) => ({ method: 'POST', headers: { 'cf-connecting-ip': ip } })
    const first = await request(HOOK, from('203.0.113.20'), { app, env })
    expect(first.status).toBe(200)
    expect(await json(first)).toEqual({ unit: ID })
    expect((await request(HOOK, from('203.0.113.20'), { app, env })).status).toBe(200)
    expect((await request(HOOK, from('203.0.113.20'), { app, env })).status).toBe(200)
    const blocked = await request(HOOK, from('203.0.113.20'), { app, env })
    expect(blocked.status).toBe(429)
    expect(await json(blocked)).toMatchObject({ code: 'rate_limited' })
    expect((await request(HOOK, from('203.0.113.21'), { app, env })).status).toBe(200)
  })

  it("reads its unit's kill switch once it has proved the tenant", async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const path = `${HOOK}?tenant=${tenant.id}`
    expect((await request(path, { method: 'POST' }, { app })).status).toBe(200)
    await db.insert(domainSettings).values({ tenantId: tenant.id, domain: ID, enabled: false })
    const off = await request(path, { method: 'POST' }, { app })
    expect(off.status).toBe(404)
    expect(await json(off)).toMatchObject({ code: 'domain_unavailable' })
  })
})

describe('an authed outside mount', () => {
  it('is behind auth, answers as its unit, runs its gate and closes with the unit', async () => {
    expect((await request(AUTHED, {}, { app })).status).toBe(401)

    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const open = await request(AUTHED, { headers }, { app })
    expect(open.status).toBe(200)
    expect(await json(open)).toEqual({ unit: ID })
    const gated = await request(AUTHED, { headers: { ...headers, 'x-refuse': '1' } }, { app })
    expect(gated.status).toBe(404)

    await db.insert(domainSettings).values({ tenantId: tenant.id, domain: ID, enabled: false })
    const off = await request(AUTHED, { headers }, { app })
    expect(off.status).toBe(404)
    expect(await json(off)).toMatchObject({ code: 'domain_unavailable' })
  })
})

describe('a public outside mount inside its own prefix (a vendor-held link)', () => {
  const OWN_ID = 'outside-media-fixture'
  const media = createRouter()
  media.get('/', c => c.json({ unit: publicCtx(c).unitId ?? null }))
  const own = createRouter()
  own.get('/', c => c.json({ ok: true }))
  own.get('/other', c => c.json({ ok: true }))
  const unit = {
    shared: { id: OWN_ID, label: 'Outside media fixture' },
    id: OWN_ID,
    kind: 'plugin',
    mounts: [[`/api/${OWN_ID}`, own]],
    outsideMounts: [
      {
        path: `/api/${OWN_ID}/media`,
        router: media,
        access: 'public',
        reason: 'signed links issued before /api/hooks existed',
      },
    ],
  } as unknown as CoreUnit
  const mediaApp = createApp([unit, ...kit.units] as never)

  it('answers with no session at its path, and the rest of the prefix stays behind auth', async () => {
    const open = await request(`/api/${OWN_ID}/media`, {}, { app: mediaApp })
    expect(open.status).toBe(200)
    expect(await json(open)).toEqual({ unit: OWN_ID })
    for (const path of [`/api/${OWN_ID}/other`, `/api/${OWN_ID}`]) {
      expect((await request(path, {}, { app: mediaApp })).status, path).toBe(401)
    }
    // A member is answered there, so the 401 is the prefix's auth, not a missing route.
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const other = await request(`/api/${OWN_ID}/other`, { headers }, { app: mediaApp })
    expect(other.status).toBe(200)
  })

  it('is refused at exactly its own prefix: that would make the whole unit public', () => {
    const whole = {
      ...unit,
      outsideMounts: [{ path: `/api/${OWN_ID}`, router: media, access: 'public', reason: 'x' }],
    } as unknown as CoreUnit
    expect(() => createApp([whole, ...kit.units] as never)).toThrow(
      /outside mount '\/api\/outside-media-fixture' is its unit's whole prefix/
    )
  })
})

describe('building the app', () => {
  const at = (path: string) =>
    ({
      ...fixture,
      id: ID,
      kind: 'plugin',
      outsideMounts: [{ path, router: hook, access: 'public', reason: 'fixed by a vendor' }],
    }) as unknown as CoreUnit

  it('refuses an outside path on a kit route or another unit’s prefix', () => {
    expect(() => createApp([at('/api/me'), ...kit.units] as never)).toThrow(
      /outside-fixture: outside mount '\/api\/me' overlaps the kit's \/api\/me/
    )
    expect(() => createApp([at('/api/admin/x'), ...kit.units] as never)).toThrow(/the kit's/)
    // Mounted by a router at `/api`, read from the app's own routes.
    expect(() => createApp([at('/api/ready'), ...kit.units] as never)).toThrow(
      /overlaps the kit's \/api\/ready/
    )
    const other = { shared: { id: 'outside-other' }, id: 'outside-other', kind: 'plugin' }
    expect(() => createApp([at('/api/outside-other/hook'), other, ...kit.units] as never)).toThrow(
      /overlaps unit 'outside-other''s \/api\/outside-other/
    )
  })

  it('reads the kit’s routes from the app, so a kit route no list names is covered, wherever it is mounted', () => {
    // A kit unit's mount: registered in the authed table, after the public mounts, and named by
    // no hand-kept list of kit paths.
    const lateKit = {
      shared: { id: 'kit-late' },
      id: 'kit:late-fixture',
      kind: 'kit',
      mounts: [['/api/kit-late-fixture', createRouter()]],
    }
    expect(() =>
      createApp([lateKit, at('/api/kit-late-fixture/webhook'), ...kit.units] as never)
    ).toThrow(/overlaps the kit's \/api\/kit-late-fixture/)
    // With no outside mount the same units build.
    expect(() => createApp([lateKit, ...kit.units] as never)).not.toThrow()
  })
})
