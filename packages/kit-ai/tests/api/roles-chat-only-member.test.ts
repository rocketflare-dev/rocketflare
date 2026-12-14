// @vitest-fixture-agents
/**
 * "A member who may only chat", as an app would write it: ONE matrix change
 * (`withCells(kitRoles, 'member', …)`), no kit file edited. Here the "app" is the real Hono app over
 * the real unit list with kit-core's unit rebuilt from that matrix (`createApp(units)`), beside the
 * kit's own app on the same database.
 *
 * The member starts only the named agent and sees and acts on only their own runs; adds no
 * documents and deletes or re-shares none, not even their own; reads the roster's names and roles
 * only; does not read the AI settings, yet the chat page still learns whether chat can answer.
 * Every other role answers exactly as in the kit's app.
 *
 * Not expressible in this slice: "sees only their own documents". Who may READ a document is its
 * visibility (a SQL predicate the rules do not reach yet), so `checkMatrix` refuses a condition on
 * `read Document` — asserted at the end.
 */

import { createApp } from '@kit-app/api/index'
import { agentRuns } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import {
  actorRef,
  checkMatrix,
  kitRoles,
  type RoleMatrix,
  RoleMatrixInvariantError,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq, inArray } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { documents } from '../../src/schema'

const db = setupTestDatabase()
const env = createTestEnv()

/**
 * The app's one change: the member's cells for runs, documents, the roster and AI settings. Over
 * the app's role contracts, as the matrix it is compared with carries them, so the roles an app
 * runs ahead of rollout (`aheadOfRollout`) are the same on both sides.
 */
const CHAT_ONLY: RoleMatrix<string> = withCells(
  withAppRoles(kitRoles, kit.contracts.roles),
  'member',
  {
    AgentRun: [
      { actions: ['create'], when: { agentKey: FIXTURE_AGENT } },
      { actions: ['read', 'update'], when: { requestedByUserId: actorRef('userId') } },
    ],
    Document: ['read'],
    TenantMember: [{ actions: ['read'], fields: ['userId', 'name', 'role', 'avatarUrl'] }],
    AiConfig: [],
  }
)

const chatOnlyApp = createApp(
  kit.units.map(u => (u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(CHAT_ONLY) : u)) as never
)

type Who = 'owner' | 'admin' | 'member' | 'member2'
let tenantId: string
const users = {} as Record<Who, string>
const cookie = {} as Record<Who, Record<string, string>>

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  for (const who of ['owner', 'admin', 'member', 'member2'] as const) {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, who === 'member2' ? 'member' : who)
    users[who] = user.id
    cookie[who] = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  }
})

const call = (
  app: 'kit' | 'chatOnly',
  path: string,
  who: Who,
  init: { method?: string; json?: unknown } = {}
) =>
  request(
    path,
    { method: init.method ?? 'GET', headers: cookie[who] },
    {
      env,
      ...(init.json !== undefined ? { json: init.json } : {}),
      ...(app === 'chatOnly' ? { app: chatOnlyApp } : {}),
    }
  )

/** Free the exclusive slots, so each start is decided by permission alone. */
async function freeSlots() {
  await db
    .update(agentRuns)
    .set({ status: 'cancelled', concurrencyKey: null })
    .where(
      and(
        eq(agentRuns.tenantId, tenantId),
        inArray(agentRuns.status, ['queued', 'running', 'awaiting_input'])
      )
    )
}

async function insertRun(userId: string | null, agentKey: AgentKey = FIXTURE_AGENT) {
  const [row] = await db
    .insert(agentRuns)
    .values({
      tenantId,
      agentKey,
      status: 'running',
      input: { text: 'x' },
      requestedByUserId: userId,
      domain: 'fixture',
    })
    .returning()
  if (!row) throw new Error('no run')
  return row.id
}

const ids = async (res: Response) =>
  (await json<{ items: { id: string }[] }>(res)).items.map(i => i.id).sort()

describe('a member who may only chat (one matrix change)', () => {
  it('starts only the named agent, and lists only that one', async () => {
    for (const [agentKey, input, kitStatus, appStatus] of [
      [FIXTURE_AGENT, { text: 'go' }, 202, 202],
      [FIXTURE_AGENT_B, { topic: 'go' }, 202, 403],
    ] as const) {
      await freeSlots()
      expect(
        (
          await call('kit', '/api/agents/runs', 'member', {
            method: 'POST',
            json: { agentKey, input },
          })
        ).status
      ).toBe(kitStatus)
      await freeSlots()
      expect(
        (
          await call('chatOnly', '/api/agents/runs', 'member', {
            method: 'POST',
            json: { agentKey, input },
          })
        ).status
      ).toBe(appStatus)
      // A batch of an exclusive agent is refused for its shape (400) wherever it may be started;
      // the agent it may not start is refused for permission first.
      const batch = async (app: 'kit' | 'chatOnly') => {
        await freeSlots()
        return (
          await call(app, '/api/agents/runs/batch', 'member', {
            method: 'POST',
            json: { agentKey, inputs: [input] },
          })
        ).status
      }
      expect(await batch('chatOnly')).toBe(appStatus === 403 ? 403 : await batch('kit'))
      expect(await batch('kit')).not.toBe(403)
    }
    const listed = async (app: 'kit' | 'chatOnly', who: Who) =>
      (await json<{ items: { key: string }[] }>(await call(app, '/api/agents', who))).items
        .map(a => a.key)
        .filter(k => k === FIXTURE_AGENT || k === FIXTURE_AGENT_B)
        .sort()
    expect(await listed('kit', 'member')).toEqual([FIXTURE_AGENT, FIXTURE_AGENT_B].sort())
    expect(await listed('chatOnly', 'member')).toEqual([FIXTURE_AGENT])
    // An admin starts and lists both, in either app.
    expect(await listed('chatOnly', 'admin')).toEqual(await listed('kit', 'admin'))
    await freeSlots()
    expect(
      (
        await call('chatOnly', '/api/agents/runs', 'admin', {
          method: 'POST',
          json: { agentKey: FIXTURE_AGENT_B, input: { topic: 'go' } },
        })
      ).status
    ).toBe(202)
    await freeSlots()
  })

  it('sees and cancels only their own runs; an admin sees every run, as in the kit', async () => {
    const mine = await insertRun(users.member, FIXTURE_AGENT_B)
    const theirs = await insertRun(users.member2)
    const system = await insertRun(null)
    for (const app of ['kit', 'chatOnly'] as const) {
      const list = await ids(await call(app, '/api/agents/runs?pageSize=100', 'member'))
      expect(list).toContain(mine)
      expect(list).not.toContain(theirs)
      expect(list).not.toContain(system)
      expect((await call(app, `/api/agents/runs/${theirs}`, 'member')).status).toBe(404)
      const admin = await ids(await call(app, '/api/agents/runs?pageSize=100', 'admin'))
      expect(admin).toEqual(expect.arrayContaining([mine, theirs, system]))
    }
    // The rows each app lists are the same rows, for every role.
    for (const who of ['owner', 'admin', 'member', 'member2'] as const) {
      expect(await ids(await call('chatOnly', '/api/agents/runs?pageSize=100', who))).toEqual(
        await ids(await call('kit', '/api/agents/runs?pageSize=100', who))
      )
    }
    // Their own run of an agent they may not START is still theirs to cancel.
    const cancel = await call('chatOnly', `/api/agents/runs/${mine}/cancel`, 'member', {
      method: 'POST',
    })
    expect(cancel.status).toBe(200)
    await freeSlots()
  })

  it('adds, deletes and re-shares no document, not even their own; an admin is unaffected', async () => {
    const own = async () => {
      const [row] = await db
        .insert(documents)
        .values({
          tenantId,
          title: 'Mine',
          content: 'text',
          status: 'indexed',
          ownerUserId: users.member,
        })
        .returning()
      return row?.id ?? ''
    }
    const ingest = { title: 'Notes', text: 'Some text.' }
    expect(
      (
        await call('chatOnly', '/api/ai/documents/ingest', 'member', {
          method: 'POST',
          json: ingest,
        })
      ).status
    ).toBe(403)
    expect(
      (await call('kit', '/api/ai/documents/ingest', 'member', { method: 'POST', json: ingest }))
        .status
    ).not.toBe(403)
    const doc = await own()
    const share = { visibility: 'tenant' }
    expect(
      (
        await call('chatOnly', `/api/ai/documents/${doc}/visibility`, 'member', {
          method: 'PUT',
          json: share,
        })
      ).status
    ).toBe(403)
    expect(
      (await call('chatOnly', `/api/ai/documents/${doc}`, 'member', { method: 'DELETE' })).status
    ).toBe(403)
    expect((await call('chatOnly', '/api/ai/documents?pageSize=100', 'member')).status).toBe(200)
    expect(
      (await call('kit', `/api/ai/documents/${doc}`, 'member', { method: 'DELETE' })).status
    ).toBe(204)
    const other = await own()
    expect(
      (await call('chatOnly', `/api/ai/documents/${other}`, 'admin', { method: 'DELETE' })).status
    ).toBe(204)
  })

  it('reads the roster’s names and roles only; an admin reads every field', async () => {
    const roster = async (app: 'kit' | 'chatOnly', who: Who) =>
      (await json<{ items: Record<string, unknown>[] }>(await call(app, '/api/members', who))).items
    const rows = await roster('chatOnly', 'member')
    expect(rows).toHaveLength(4)
    for (const row of rows)
      expect(Object.keys(row).sort()).toEqual(['avatarUrl', 'name', 'role', 'userId'])
    expect(await roster('chatOnly', 'admin')).toEqual(await roster('kit', 'admin'))
    expect(Object.keys((await roster('kit', 'member'))[0] ?? {})).toHaveLength(10)
  })

  it('reads no AI settings, yet still learns whether chat can answer', async () => {
    expect((await call('chatOnly', '/api/ai/config/readiness', 'member')).status).toBe(403)
    expect((await call('kit', '/api/ai/config/readiness', 'member')).status).toBe(200)
    const chat = await call('chatOnly', '/api/ai/config/readiness/chat', 'member')
    expect(chat.status).toBe(200)
    expect(await json(chat)).toEqual(
      await json(await call('kit', '/api/ai/config/readiness/chat', 'member'))
    )
  })

  it('changes nothing for the owner and the admin', async () => {
    const session = async (app: 'kit' | 'chatOnly', who: Who) =>
      (await json<SessionResponse>(await call(app, '/auth/session', who))).permissions
    for (const who of ['owner', 'admin'] as const) {
      expect(await session('chatOnly', who)).toEqual(await session('kit', who))
    }
    expect(await session('chatOnly', 'member')).not.toEqual(await session('kit', 'member'))
  })

  it('cannot say "only their own documents" yet: a read condition on Document is refused', () => {
    const own = withCells(kitRoles, 'member', {
      Document: [{ actions: ['read'], when: { ownerUserId: actorRef('userId') } }],
    })
    expect(() => checkMatrix(own)).toThrow(RoleMatrixInvariantError)
    expect(() => checkMatrix(own)).toThrow(/"read" may not carry a condition/)
    expect(checkMatrix(CHAT_ONLY)).toBe(CHAT_ONLY)
  })
})
