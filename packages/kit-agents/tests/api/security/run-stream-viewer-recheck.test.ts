/**
 * An open `GET /api/agents/runs/:id/agui/stream` asks again, every `RUN_STREAM_RECHECK_MS`, whether
 * its viewer may still read the run, and closes once they may not: removed from the organisation,
 * blocked, signed out, their key revoked, the organisation suspended, or the run no longer theirs
 * to see. A viewer who keeps their access keeps receiving rows across the check.
 *
 * The route half runs through the real app, its clock moved past the interval after the change; the
 * loop half drives `runStreamBody` with a fake clock and a check the test answers.
 */

import {
  type AgentRunRow,
  agentRunEvents,
  agentRuns,
  apiKeys,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@kit-app/db/schema'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  RUN_STREAM_RECHECK_MS,
  type RunStreamSink,
  runStreamBody,
} from '../../../src/runs/run-stream'

const db = setupTestDatabase()

afterEach(() => {
  vi.restoreAllMocks()
})

async function setup() {
  const { tenant, user: owner } = await createTestTenantWithUser(db, 'owner')
  const ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenant.id))
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const token = await createTestSession(db, member.id, tenant.id)
  const [run] = await db
    .insert(agentRuns)
    .values({
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT_B,
      status: 'running',
      input: { question: 'why' },
      requestedByUserId: member.id,
      instanceId: null,
    })
    .returning()
  if (!run) throw new Error('no run')
  return { tenant, owner, ownerCookie, member, token, cookie: sessionCookieHeader(token), run }
}

type Reader = ReadableStreamDefaultReader<Uint8Array>

/** Read until `until` appears, the stream ends, or `ms` pass. */
async function readFor(reader: Reader, ms: number, until: string) {
  const decoder = new TextDecoder()
  let text = ''
  let closed = false
  const deadline = Date.now() + ms
  while (Date.now() < deadline && !text.includes(until)) {
    const next = await Promise.race([
      reader.read(),
      new Promise<null>(resolve => setTimeout(resolve, Math.max(0, deadline - Date.now()), null)),
    ])
    if (!next) break
    if (next.done) {
      closed = true
      break
    }
    text += decoder.decode(next.value)
  }
  return { text, closed }
}

async function open(runId: string, headers: Record<string, string>): Promise<Reader> {
  const res = await request(`/api/agents/runs/${runId}/agui/stream`, { headers })
  expect(res.status).toBe(200)
  const reader = (res.body as ReadableStream<Uint8Array>).getReader()
  expect((await readFor(reader, 3000, 'RUN_STARTED')).text).toContain('RUN_STARTED')
  return reader
}

/** The stream's clock, moved past the re-check interval (its sleeps stay real and short). */
function pastTheRecheck() {
  const real = Date.now.bind(Date)
  vi.spyOn(Date, 'now').mockImplementation(() => real() + RUN_STREAM_RECHECK_MS + 1_000)
}

/** A row written after the change, then what the open stream does with it. */
async function afterTheCheck(reader: Reader, run: AgentRunRow, marker: string) {
  pastTheRecheck()
  await db
    .insert(agentRunEvents)
    .values({ tenantId: run.tenantId, runId: run.id, seq: 1, type: 'text', data: { text: marker } })
  const seen = await readFor(reader, 4000, marker)
  await reader.cancel().catch(() => {})
  return seen
}

describe('an open run stream re-checks its viewer', () => {
  it('keeps delivering to a viewer who still holds access', async () => {
    const { cookie, run } = await setup()
    const reader = await open(run.id, cookie)
    const seen = await afterTheCheck(reader, run, 'STILL-ALLOWED')
    expect(seen.text).toContain('STILL-ALLOWED')
  }, 20_000)

  it('closes once the viewer is removed from the organisation', async () => {
    const { member, ownerCookie, cookie, run } = await setup()
    const reader = await open(run.id, cookie)
    const removal = await request(`/api/members/${member.id}`, {
      method: 'DELETE',
      headers: ownerCookie,
    })
    expect(removal.status).toBeLessThan(300)
    const seen = await afterTheCheck(reader, run, 'AFTER-REMOVAL')
    expect(seen.text).not.toContain('AFTER-REMOVAL')
    expect(seen.closed).toBe(true)
  }, 20_000)

  it('closes once the membership is gone, though the session resolves to another organisation they administer', async () => {
    const { tenant, member, cookie, run } = await setup()
    const { tenant: elsewhere } = await createTestTenantWithUser(db, 'owner')
    await linkUserToTenant(db, member.id, elsewhere.id, 'admin')
    const reader = await open(run.id, cookie)
    // The membership row alone, the session left in place: it falls back to the other organisation.
    await db
      .delete(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, member.id)))
    const seen = await afterTheCheck(reader, run, 'AFTER-MOVE')
    expect(seen.text).not.toContain('AFTER-MOVE')
    expect(seen.closed).toBe(true)
  }, 20_000)

  it('closes once the organisation is suspended', async () => {
    const { tenant, cookie, run } = await setup()
    const reader = await open(run.id, cookie)
    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id))
    const seen = await afterTheCheck(reader, run, 'AFTER-SUSPENSION')
    expect(seen.text).not.toContain('AFTER-SUSPENSION')
    expect(seen.closed).toBe(true)
  }, 20_000)

  it('closes once the viewer is blocked', async () => {
    const { member, cookie, run } = await setup()
    const reader = await open(run.id, cookie)
    await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, member.id))
    const seen = await afterTheCheck(reader, run, 'AFTER-BLOCK')
    expect(seen.text).not.toContain('AFTER-BLOCK')
    expect(seen.closed).toBe(true)
  }, 20_000)

  it('closes once the session has ended', async () => {
    const { member, cookie, run } = await setup()
    const reader = await open(run.id, cookie)
    await db.delete(userSessions).where(eq(userSessions.userId, member.id))
    const seen = await afterTheCheck(reader, run, 'AFTER-SIGN-OUT')
    expect(seen.text).not.toContain('AFTER-SIGN-OUT')
    expect(seen.closed).toBe(true)
  }, 20_000)

  it('closes once the API key it opened with is revoked', async () => {
    const { tenant, member, run } = await setup()
    const { key, row } = await createTestApiKey(db, tenant.id, member.id, { scopes: ['read'] })
    const reader = await open(run.id, bearerHeader(key))
    await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, row.id))
    const seen = await afterTheCheck(reader, run, 'AFTER-REVOKE')
    expect(seen.text).not.toContain('AFTER-REVOKE')
    expect(seen.closed).toBe(true)
  }, 20_000)

  it('closes once the run is no longer one the viewer may see', async () => {
    const { owner, cookie, run } = await setup()
    const reader = await open(run.id, cookie)
    await db.update(agentRuns).set({ requestedByUserId: owner.id }).where(eq(agentRuns.id, run.id))
    const seen = await afterTheCheck(reader, run, 'AFTER-REASSIGN')
    expect(seen.text).not.toContain('AFTER-REASSIGN')
    expect(seen.closed).toBe(true)
  }, 20_000)
})

describe('the re-check cadence', () => {
  function fakeClock() {
    let t = 0
    return {
      now: () => t,
      sleep: async (ms: number) => {
        t += ms
      },
    }
  }

  const sink: RunStreamSink = { write: async () => {}, aborted: false }

  it('asks once per interval, never on the tick it opened, and closes on the first no', async () => {
    const { tenant, run } = await setup()
    const clock = fakeClock()
    const asked: number[] = []
    const outcome = await runStreamBody(
      {
        db,
        tenantId: tenant.id,
        run,
        afterSeq: 0,
        viewerMayRead: async () => {
          asked.push(clock.now())
          return asked.length < 3
        },
      },
      sink,
      { ...clock, recheckMs: 30_000 }
    )
    expect(outcome).toBe('access_lost')
    expect(asked).toHaveLength(3)
    expect(asked[0]).toBeGreaterThanOrEqual(30_000)
    for (let i = 1; i < asked.length; i++) {
      const gap = (asked[i] ?? 0) - (asked[i - 1] ?? 0)
      expect(gap).toBeGreaterThanOrEqual(30_000)
      expect(gap).toBeLessThan(35_000)
    }
  })

  it('writes no row once the check says no', async () => {
    const { tenant, run } = await setup()
    await db
      .insert(agentRunEvents)
      .values({ tenantId: tenant.id, runId: run.id, seq: 1, type: 'text', data: { text: 'LATE' } })
    let text = ''
    const recording: RunStreamSink = {
      write: async chunk => {
        text += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)
      },
      aborted: false,
    }
    // With no interval the first tick asks before it tails, so the row never goes out.
    const outcome = await runStreamBody(
      { db, tenantId: tenant.id, run, afterSeq: 0, viewerMayRead: async () => false },
      recording,
      { ...fakeClock(), recheckMs: 0 }
    )
    expect(outcome).toBe('access_lost')
    expect(text).not.toContain('LATE')
  })
})
