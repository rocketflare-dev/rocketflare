/**
 * Operations (`health.ts`, `notices.ts`, `home.ts`, `admin.ts`, `retention.ts`), against the real
 * database:
 *
 * - the counters, and the state they say (healthy, degraded, never clearing a refusal);
 * - the hourly probe, only for a connection with no traffic, in plain words;
 * - state-change notices: who is told (the matrix's managers, or the owner), once, with a cooldown;
 * - expiring secrets at 14 and 3 days; Home only when something is wrong; the platform's counts;
 * - retention.
 *
 * Rules: R1 (a foundation that is simple to operate), R2 (manageable: a state moves, is told and
 * is recorded), R3 (who it ran as, in the activity record and the span), R6 (plain words).
 */
import {
  activityEvents,
  emailOutbox,
  integrationConnections,
  integrationDailyCounters,
  integrationInstallations,
  integrationNotices,
  integrationRefreshClaims,
  notifications,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { adminIntegrationCountsAs } from '../../src/admin'
import { recentTotals, utcDay } from '../../src/counters'
import {
  DEGRADED_MIN_CALLS,
  type HealthEnv,
  moveToState,
  probeIdleConnections,
  settleFromCounters,
  stateFromCounters,
} from '../../src/health'
import { homeIntegrations } from '../../src/home'
import {
  expiryNoticeDue,
  NOTICE_COOLDOWN_MS,
  type NoticeDeps,
  plainWords,
  sendExpiryNotices,
  stateChangeNotifier,
} from '../../src/notices'
import { pruneOperational } from '../../src/retention'
import { authFor } from './integrations-fixture'
import { fakeVendor, json, recordingTracer, tokens, toolUnits } from './integrations-vendor'
import { cfgZ, clientFor, connectWith, rowOf, turnOn, world } from './integrations-world'

const db = setupTestDatabase()
const actor = systemActor('kit-integrations')
const roles = roleMatrixOf(kit.units as never)

const envFor = (extra: Partial<HealthEnv> = {}): HealthEnv => ({
  db: db as never,
  units: toolUnits,
  actor,
  ...extra,
})

function deps(extra: Partial<NoticeDeps> = {}): NoticeDeps {
  const sent: unknown[] = []
  const jobs = {
    send: async (body: unknown) => {
      sent.push(body)
      return body
    },
    sendBatch: async () => [],
    contracts: {},
  }
  return {
    db: db as never,
    cfg: { APP_NAME: 'Test app', APP_URL: 'https://app.example.com' },
    units: toolUnits,
    roles,
    jobs: jobs as never,
    ...extra,
  }
}

const unread = async (tenantId: string, userId: string) =>
  db
    .select()
    .from(notifications)
    .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId)))

async function orgConn(w: Awaited<ReturnType<typeof world>>) {
  return connectWith(w, { owner: 'org', creds: [{ name: 'access', value: 'a-1' }] })
}

describe('counters and state', () => {
  it('R2: every call adds to the day, and a failing vendor is counted as errors', async () => {
    const w = await world(db)
    const row = await orgConn(w)
    const vendor = fakeVendor(call =>
      call.url.pathname === '/bad' ? json({}, { status: 500 }) : json({})
    )
    const client = clientFor(w, row, { fetch: vendor.fetch })
    await client.fetch('https://api.zed.example.com/ok')
    await client.fetch('https://api.zed.example.com/ok')
    await client.fetch('https://api.zed.example.com/bad')
    const totals = await recentTotals(db as never, row, new Date())
    expect(totals).toMatchObject({ calls: 3, errors: 1 })
    const rows = await db
      .select()
      .from(integrationDailyCounters)
      .where(eq(integrationDailyCounters.connectionId, row.id))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.day).toBe(utcDay(new Date()))
  })

  it('R2: a failure that speaks for one product only leaves the connection as it is; a refused sign-in never does', async () => {
    const w = await world(db)
    const row = await orgConn(w)
    const statuses: Record<string, number> = { '/search': 503, '/busy': 429, '/refused': 401 }
    const vendor = fakeVendor(call => {
      if (call.url.pathname.endsWith('/token')) return tokens('a-2')
      if (call.url.pathname === '/gone') throw new Error('no answer')
      return json({}, { status: statuses[call.url.pathname] ?? 200 })
    })
    const client = clientFor(w, row, { fetch: vendor.fetch })
    const one = { countsForHealth: false } as const
    for (let i = 0; i < DEGRADED_MIN_CALLS; i++) {
      expect((await client.fetch('https://api.zed.example.com/search', one)).status).toBe(503)
    }
    await expect(client.fetch('https://api.zed.example.com/gone', one)).rejects.toThrow()
    await expect(client.fetch('https://api.zed.example.com/busy', one)).rejects.toThrow()
    expect(await recentTotals(db as never, row, new Date())).toMatchObject({ calls: 0, errors: 0 })
    // Nor does it count as use, which would keep the hourly check from looking.
    expect((await rowOf(w, row.id)).lastUsedAt).toBeNull()
    await settleFromCounters(envFor(), await rowOf(w, row.id))
    expect((await rowOf(w, row.id)).state).toBe('healthy')

    // The token renews and the vendor still says no.
    const w2 = await world(db)
    const key = await connectWith(w2, {
      owner: 'org',
      creds: [
        { name: 'access', value: 'a-1' },
        { name: 'refresh', value: 'r-1' },
        { name: 'grant', value: 'auth_code' },
      ],
    })
    const refused = clientFor(w2, key, { fetch: vendor.fetch })
    for (let i = 0; i < DEGRADED_MIN_CALLS; i++) {
      expect((await refused.fetch('https://api.zed.example.com/refused', one)).status).toBe(401)
    }
    await settleFromCounters(envFor(), await rowOf(w2, key.id))
    expect((await rowOf(w2, key.id)).state).toBe('degraded')
  })

  it('R2: a dead refresh token asks to reconnect, whatever the call that finds it says', async () => {
    const w = await world(db)
    const row = await connectWith(w, {
      owner: 'org',
      creds: [
        { name: 'access', value: 'a-1' },
        { name: 'refresh', value: 'r-1' },
        { name: 'grant', value: 'auth_code' },
      ],
    })
    const vendor = fakeVendor(call =>
      call.url.pathname.endsWith('/token')
        ? json({ error: 'invalid_grant' }, { status: 400 })
        : json({}, { status: 401 })
    )
    await expect(
      clientFor(w, row, { fetch: vendor.fetch }).fetch('https://api.zed.example.com/search', {
        countsForHealth: false,
      })
    ).rejects.toThrow()
    expect((await rowOf(w, row.id)).state).toBe('needs_reconnect')
  })

  it('R2: counters say degraded at half failing, healthy again under a tenth, and never clear a refusal', () => {
    expect(stateFromCounters('healthy', { calls: DEGRADED_MIN_CALLS, errors: 3 })).toBe('degraded')
    expect(stateFromCounters('healthy', { calls: 4, errors: 4 })).toBeNull()
    expect(stateFromCounters('healthy', { calls: 100, errors: 10 })).toBeNull()
    expect(stateFromCounters('degraded', { calls: 100, errors: 5 })).toBe('healthy')
    expect(stateFromCounters('degraded', { calls: 100, errors: 40 })).toBeNull()
    for (const state of ['needs_reconnect', 'error', 'disconnected'] as const) {
      expect(stateFromCounters(state, { calls: 100, errors: 0 })).toBeNull()
    }
  })

  it('R3: a state change is an activity event naming the system actor and how it was found', async () => {
    const w = await world(db)
    const row = await orgConn(w)
    for (let i = 0; i < 6; i++) {
      await db
        .insert(integrationDailyCounters)
        .values({
          tenantId: w.tenant.id,
          connectionId: row.id,
          day: utcDay(new Date(Date.now() - i * 1000)),
          calls: 1,
          errors: 1,
        })
        .onConflictDoNothing()
    }
    await db
      .update(integrationDailyCounters)
      .set({ calls: 8, errors: 7 })
      .where(eq(integrationDailyCounters.connectionId, row.id))
    expect(await settleFromCounters(envFor(), row)).toBe(true)
    expect((await rowOf(w, row.id)).state).toBe('degraded')
    const [event] = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'integration.health_changed')
        )
      )
    expect(event?.subjectId).toBe(row.id)
    expect(event?.metadata).toMatchObject({ from: 'healthy', to: 'degraded', found: 'counters' })
    expect(JSON.stringify(event)).toContain('kit-integrations')
  })

  it('R2: a state change only happens from the state it read, so two workers do not both announce it', async () => {
    const w = await world(db)
    const row = await orgConn(w)
    const seen: string[] = []
    const env = envFor({ onStateChange: c => void seen.push(c.state) })
    const [a, b] = await Promise.all([
      moveToState(env, row, 'needs_reconnect', 'probe'),
      moveToState(env, row, 'needs_reconnect', 'probe'),
    ])
    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect(seen).toEqual(['needs_reconnect'])
  })
})

describe('the hourly probe', () => {
  it('R1: probes only a connection with no traffic, and a busy one proves itself', async () => {
    const w = await world(db)
    const idle = await connectWith(w, { owner: 'org', creds: [{ name: 'access', value: 'a' }] })
    const busy = await connectWith(w, {
      owner: 'user',
      who: 'member',
      creds: [{ name: 'access', value: 'b' }],
    })
    await db
      .update(integrationConnections)
      .set({ lastUsedAt: new Date() })
      .where(eq(integrationConnections.id, busy.id))
    const probed: string[] = []
    const withHealth = {
      ...toolUnits[0],
      integrations: [{ ...toolUnits[0]?.integrations?.[0], health: async () => ({ ok: true }) }],
    }
    const report = await probeIdleConnections(
      envFor({ units: [withHealth] as never }),
      w.tenant.id,
      async row => {
        probed.push(row.id)
        return { ok: true }
      }
    )
    expect(probed).toEqual([idle.id])
    expect(report.probed).toBe(1)
  })

  it('R6: a failed probe says what happened and what to do, in plain words, and tells the people who can act', async () => {
    const w = await world(db)
    await turnOn(w)
    const row = await orgConn(w)
    const withHealth = {
      ...toolUnits[0],
      integrations: [{ ...toolUnits[0]?.integrations?.[0], health: async () => ({ ok: true }) }],
    }
    const units = [withHealth] as never
    const notifier = stateChangeNotifier(deps({ units }))
    await probeIdleConnections(
      envFor({ units, onStateChange: notifier }),
      w.tenant.id,
      async () => ({
        ok: false,
        code: 'invalid_grant',
        message: 'AADSTS70008: the refresh token is expired (raw vendor text)',
        needsReconnect: true,
      })
    )
    const after = await rowOf(w, row.id)
    expect(after.state).toBe('needs_reconnect')
    expect(after.lastProblem?.message).toBe(
      'Zed stopped accepting our sign-in. Reconnect it to keep it up to date.'
    )
    expect(after.lastProblem?.message).not.toMatch(/AADSTS|refresh token/)
    const told = await unread(w.tenant.id, w.people.admin.id)
    expect(told).toHaveLength(1)
    expect(told[0]?.title).toBe('Zed: reconnect needed')
  })
})

describe('who is told, and when', () => {
  it("R2: an organisation connection tells the admins; a person's tells only its owner", async () => {
    const w = await world(db)
    const org = await orgConn(w)
    const mine = await connectWith(w, {
      owner: 'user',
      who: 'member',
      creds: [{ name: 'access', value: 'm' }],
    })
    const notify = stateChangeNotifier(deps())
    await moveToState(envFor({ onStateChange: notify }), org, 'needs_reconnect', 'probe')
    await moveToState(envFor({ onStateChange: notify }), mine, 'needs_reconnect', 'probe')
    expect(await unread(w.tenant.id, w.people.admin.id)).toHaveLength(1)
    expect(await unread(w.tenant.id, w.people.member.id)).toHaveLength(1)
    expect(await unread(w.tenant.id, w.people.member2.id)).toHaveLength(0)
    const mails = await db.select().from(emailOutbox).where(eq(emailOutbox.tenantId, w.tenant.id))
    expect(mails).toHaveLength(2)
    expect(mails.every(m => m.reason === 'integrations.notice')).toBe(true)
  })

  it('R2: a cooldown holds back a repeat, lets a worse state through, and a recovery starts over', async () => {
    const w = await world(db)
    const row = await orgConn(w)
    let now = new Date()
    const notify = stateChangeNotifier(deps({ now: () => now }))
    const env = () => envFor({ onStateChange: notify, now: () => now })
    await moveToState(env(), row, 'degraded', 'counters')
    expect(await unread(w.tenant.id, w.people.admin.id)).toHaveLength(1)
    // Flapping inside the cooldown: healthy, then degraded again. The recovery starts over.
    await moveToState(env(), await rowOf(w, row.id), 'healthy', 'counters')
    expect((await unread(w.tenant.id, w.people.admin.id))[0]?.readAt).not.toBeNull()
    await moveToState(env(), await rowOf(w, row.id), 'degraded', 'counters')
    expect(await unread(w.tenant.id, w.people.admin.id)).toHaveLength(2)
    // Same state again inside the cooldown: nothing new. A worse one: told.
    await notify({
      tenantId: w.tenant.id,
      connectionId: row.id,
      integrationId: 'zed',
      ownerType: 'org',
      ownerUserId: null,
      state: 'degraded',
      code: 'failing_often',
    })
    expect(await unread(w.tenant.id, w.people.admin.id)).toHaveLength(2)
    await moveToState(env(), await rowOf(w, row.id), 'needs_reconnect', 'probe')
    expect(await unread(w.tenant.id, w.people.admin.id)).toHaveLength(3)
    // After the cooldown the same state tells again.
    now = new Date(now.getTime() + NOTICE_COOLDOWN_MS + 1000)
    await notify({
      tenantId: w.tenant.id,
      connectionId: row.id,
      integrationId: 'zed',
      ownerType: 'org',
      ownerUserId: null,
      state: 'needs_reconnect',
      code: 'x',
    })
    expect(await unread(w.tenant.id, w.people.admin.id)).toHaveLength(4)
  })

  it('R6: every notification and email is plain words that say what happened and what to do', () => {
    const banned =
      /oauth|token|scope|webhook|endpoint|tenant|payload|mcp|\bapi\b|invalid_grant|AADSTS/i
    for (const kind of [
      'needs_reconnect',
      'error',
      'degraded',
      'expiring_key',
      'expiring_app',
    ] as const) {
      for (const days of [14, 3, 1, 0]) {
        const words = plainWords('Microsoft 365', kind, days)
        for (const text of [words.title, words.body, words.action]) expect(text).not.toMatch(banned)
        expect(words.body.length).toBeGreaterThan(40)
        expect(words.action).toMatch(/^(Reconnect|Open Integrations|Add new details)$/)
        // What happened, and what to do: a body names the service, and ends in an instruction.
        expect(words.body).toContain('Microsoft 365')
        expect(words.body).toMatch(/(reconnect|open integrations|add new ones)/i)
      }
    }
  })
})

describe('expiring secrets', () => {
  it('R6: 14 and 3 days before, once each, and a moved expiry starts over', async () => {
    const w = await world(db)
    const row = await connectWith(w, { owner: 'org', creds: [{ name: 'access', value: 'k' }] })
    const day = 24 * 3600 * 1000
    let now = new Date()
    const at = (days: number) => new Date(now.getTime() + days * day - 1000)
    const set = (expiry: Date | null) =>
      db
        .update(integrationConnections)
        .set({ credentialExpiresAt: expiry })
        .where(eq(integrationConnections.id, row.id))
    const d = () => deps({ now: () => now })
    await set(at(20))
    expect(await sendExpiryNotices(d(), w.tenant.id)).toBe(0)
    await set(at(14))
    expect(await sendExpiryNotices(d(), w.tenant.id)).toBe(1)
    expect(await sendExpiryNotices(d(), w.tenant.id)).toBe(0)
    now = new Date(now.getTime() + 11 * day)
    expect(await sendExpiryNotices(d(), w.tenant.id)).toBe(1)
    expect(await sendExpiryNotices(d(), w.tenant.id)).toBe(0)
    const told = await unread(w.tenant.id, w.people.admin.id)
    expect(told.map(n => n.title)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('expires in 14 days'),
        expect.stringContaining('expires in 3 days'),
      ])
    )
    // The key is replaced: a new, far expiry resets, and the next approach tells again.
    await set(at(60))
    await sendExpiryNotices(d(), w.tenant.id)
    const [memory] = await db
      .select()
      .from(integrationNotices)
      .where(eq(integrationNotices.subject, `connection:${row.id}`))
    expect(memory?.expiryNoticeDays ?? null).toBeNull()
    expect(expiryNoticeDue(new Date(now.getTime() + 2 * day), null, now)?.days).toBe(3)
    expect(expiryNoticeDue(new Date(now.getTime() + 2 * day), 3, now)).toBeNull()
  })

  it("R6: an own app's secret is reminded to the admins too", async () => {
    const w = await world(db)
    await turnOn(w)
    const soon = new Date(Date.now() + 2 * 24 * 3600 * 1000)
    await db
      .update(integrationInstallations)
      .set({ ownAppSecretExpiresAt: soon })
      .where(eq(integrationInstallations.tenantId, w.tenant.id))
    expect(await sendExpiryNotices(deps(), w.tenant.id)).toBe(1)
    const told = await unread(w.tenant.id, w.people.admin.id)
    expect(told[0]?.title).toMatch(/app's sign-in details expires/)
    expect(await unread(w.tenant.id, w.people.member.id)).toHaveLength(0)
  })
})

describe('Home, the platform view, retention', () => {
  const homeCtx = (w: Awaited<ReturnType<typeof world>>, who: 'admin' | 'member') => ({
    db: db as never,
    cfg: cfgZ as never,
    platform: {} as never,
    auth: {
      ...authFor(w.people[who], w.tenant, who === 'admin' ? 'admin' : 'member'),
      tenantId: w.tenant.id,
    },
    units: toolUnits as never,
  })

  it('R6: Home shows nothing when all is well, and plain lines with the one button when not', async () => {
    const w = await world(db)
    const row = await orgConn(w)
    expect(await homeIntegrations(homeCtx(w, 'admin'))).toBeNull()
    await moveToState(envFor(), row, 'needs_reconnect', 'probe')
    const part = await homeIntegrations(homeCtx(w, 'admin'))
    expect(part?.total).toBe(1)
    expect(part?.items[0]).toMatchObject({
      title: 'Zed',
      statusLabel: 'Reconnect needed',
      canFix: true,
      action: 'Reconnect',
    })
    expect(JSON.stringify(part)).not.toMatch(/oauth|token|scope|webhook|endpoint|tenant|payload/i)
  })

  it("R2: a member sees their own broken connection with its button, and not the organisation's", async () => {
    const w = await world(db)
    const org = await orgConn(w)
    const mine = await connectWith(w, {
      owner: 'user',
      who: 'member',
      creds: [{ name: 'access', value: 'm' }],
    })
    await moveToState(envFor(), org, 'degraded', 'counters')
    expect(await homeIntegrations(homeCtx(w, 'member'))).toBeNull()
    await moveToState(envFor(), mine, 'degraded', 'counters')
    const part = await homeIntegrations(homeCtx(w, 'member'))
    expect(part?.items.map(i => i.connectionId)).toEqual([mine.id])
    expect(part?.items[0]).toMatchObject({ canFix: true, action: 'Test connection' })
  })

  it('R1: the platform view counts connections by state and ids, and only for a global admin', async () => {
    const w = await world(db)
    await moveToState(envFor(), await orgConn(w), 'error', 'probe')
    const counts = await adminIntegrationCountsAs({
      db: db as never,
      units: toolUnits,
      auth: { isGlobalAdmin: true },
    })
    const zed = counts.items.find(i => i.integrationId === 'zed')
    expect(zed?.counts.error).toBeGreaterThanOrEqual(1)
    expect(Object.keys(zed ?? {}).sort()).toEqual([
      'counts',
      'integrationId',
      'organisations',
      'title',
      'total',
    ])
    await expect(
      adminIntegrationCountsAs({
        db: db as never,
        units: toolUnits,
        auth: { isGlobalAdmin: false },
      })
    ).rejects.toThrow('Global admin access required')
  })

  it('R1: retention deletes counters past INTEGRATIONS_RETENTION_DAYS and dead refresh claims, per organisation', async () => {
    const w = await world(db)
    const other = await world(db)
    const row = await orgConn(w)
    const otherRow = await orgConn(other)
    const old = utcDay(new Date(Date.now() - 40 * 24 * 3600 * 1000))
    for (const [tenantId, id] of [
      [w.tenant.id, row.id],
      [other.tenant.id, otherRow.id],
    ] as const) {
      await db
        .insert(integrationDailyCounters)
        .values({ tenantId, connectionId: id, day: old, calls: 1 })
      await db
        .insert(integrationDailyCounters)
        .values({ tenantId, connectionId: id, day: utcDay(new Date()), calls: 1 })
    }
    await db.insert(integrationRefreshClaims).values({
      tenantId: w.tenant.id,
      connectionId: row.id,
      claimedBy: 'dead',
      expiresAt: new Date(Date.now() - 1000),
    })
    expect(await pruneOperational(db as never, w.tenant.id, 30)).toEqual({
      counters: 1,
      claims: 1,
      notices: 0,
      inbox: 0,
      deliveries: 0,
    })
    const left = await db
      .select()
      .from(integrationDailyCounters)
      .where(eq(integrationDailyCounters.connectionId, otherRow.id))
    expect(left).toHaveLength(2)
  })

  it("R3: a call's span and a probe-found change both say whom the work ran as", async () => {
    const w = await world(db)
    const row = await orgConn(w)
    const vendor = fakeVendor(() => json({}))
    const { tracer, spans } = recordingTracer()
    const client = clientFor(
      w,
      row,
      { fetch: vendor.fetch, tracer },
      { userId: null, actingAs: 'system:kit-integrations' }
    )
    await client.fetch('https://api.zed.example.com/health')
    const span = spans.find(s => s.name.startsWith('integration.fetch'))
    expect(Object.values(span?.attributes ?? {})).toContain('system:kit-integrations')
    await moveToState(envFor(), row, 'error', 'probe')
    const [event] = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'integration.health_changed')
        )
      )
    expect(event?.metadata).toMatchObject({ found: 'probe', to: 'error' })
    expect(event).toMatchObject({ actorKind: 'system', actorUnit: 'kit-integrations' })
  })
})
