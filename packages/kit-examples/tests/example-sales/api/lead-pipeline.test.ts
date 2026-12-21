/**
 * The example sales pipeline over the real app: one PATCH moves a lead between stages and edits
 * its fields (each recorded in the lead's history), delete is the lead's owner's or an admin's,
 * the funnel is one grouped read, qualifying starts the agent about the lead from its page, and
 * none of it reaches another organisation's leads.
 */

import { EXAMPLE_HR_FLAG } from '@rocketflare/kit-examples/example-hr/shared'
import {
  EXAMPLE_QUALIFY_LEAD_AGENT,
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_LEADS_ENTITY,
  LEAD_ACTIVITY,
  type LeadFunnel,
} from '@rocketflare/kit-examples/example-sales/shared'
import { funnelOf, leadFunnel } from '@rocketflare/kit-examples/example-sales/web/server/leads'
import { allTables } from '@rocketflare/kit-sdk/db'
import type { Database } from '@rocketflare/kit-sdk/types'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  runAgent,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
  withKitDefaultRoles,
} from '@rocketflare/kit-testkit/integration'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'

// The kit's default matrix, as the domain's other test: the example is written against it.
withKitDefaultRoles()

const db = setupTestDatabase()
const BASE = '/api/example-sales/leads'

interface Org {
  tenantId: string
  ownerId: string
  memberId: string
  otherMemberId: string
  owner: Record<string, string>
  member: Record<string, string>
  otherMember: Record<string, string>
  support: Record<string, string>
}

async function org(): Promise<Org> {
  const tenantId = (await createTestTenant(db)).id
  const people = await Promise.all(
    (['owner', 'member', 'member', 'support'] as const).map(async role => {
      const user = await createTestUser(db)
      await linkUserToTenant(db, user.id, tenantId, role)
      return {
        id: user.id,
        cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)),
      }
    })
  )
  const { featureFlags, tenantFeatureOverrides } = allTables(db)
  for (const key of [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG]) {
    await db.insert(featureFlags).values({ key, state: 'off' }).onConflictDoNothing()
    await db
      .insert(tenantFeatureOverrides)
      .values({ tenantId, flagKey: key, enabled: true })
      .onConflictDoNothing()
  }
  const [owner, member, otherMember, support] = people as [
    (typeof people)[0],
    (typeof people)[0],
    (typeof people)[0],
    (typeof people)[0],
  ]
  return {
    tenantId,
    ownerId: owner.id,
    memberId: member.id,
    otherMemberId: otherMember.id,
    owner: owner.cookie,
    member: member.cookie,
    otherMember: otherMember.cookie,
    support: support.cookie,
  }
}

const send = (
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
  env = createTestEnv()
) => request(path, { method, headers }, { env, ...(body === undefined ? {} : { json: body }) })

async function newLead(headers: Record<string, string>, name = 'Ada') {
  const res = await send('POST', BASE, headers, { name, company: 'Analytical' })
  expect(res.status).toBe(201)
  return json<{ id: string; stage: string; ownerUserId: string | null }>(res)
}

async function historyOf(o: Org, id: string) {
  const res = await send('GET', `${BASE}/${id}/activity`, o.member)
  expect(res.status).toBe(200)
  return (await json<{ items: Array<{ type: string; metadata: Record<string, unknown> }> }>(res))
    .items
}

let a: Org
let b: Org
beforeAll(async () => {
  ;[a, b] = await Promise.all([org(), org()])
})

describe('changing a lead (PATCH)', () => {
  it('moves it between stages, recorded as a move, and nudges the leads screens', async () => {
    const lead = await newLead(a.member)
    expect(lead.stage).toBe('new')
    const env = createTestEnv()
    const res = await send('PATCH', `${BASE}/${lead.id}`, a.member, { stage: 'proposal' }, env)
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ id: lead.id, stage: 'proposal' })
    const nudged = stubs(env).hub.broadcasts.some(b => {
      const event = b.args.at(-1) as { payload?: { entity?: string; id?: string } }
      return event.payload?.entity === EXAMPLE_SALES_LEADS_ENTITY && event.payload.id === lead.id
    })
    expect(nudged).toBe(true)
    const history = await historyOf(a, lead.id)
    expect(history.map(h => h.type)).toEqual([LEAD_ACTIVITY.moved, LEAD_ACTIVITY.created])
    expect(history[0]?.metadata).toEqual({ from: 'new', to: 'proposal' })
  })

  it('edits its fields, recorded as an edit naming them', async () => {
    const lead = await newLead(a.member)
    const res = await send('PATCH', `${BASE}/${lead.id}`, a.member, {
      name: 'Ada Lovelace',
      notes: 'Wants an engine',
    })
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ name: 'Ada Lovelace', notes: 'Wants an engine' })
    const [edit] = await historyOf(a, lead.id)
    expect(edit).toMatchObject({
      type: LEAD_ACTIVITY.updated,
      metadata: { fields: ['name', 'notes'] },
    })
  })

  it('refuses a body with nothing in it, an empty name or an unknown stage', async () => {
    const lead = await newLead(a.member)
    for (const body of [{}, { name: '  ' }, { stage: 'disqualified' }]) {
      const res = await send('PATCH', `${BASE}/${lead.id}`, a.member, body)
      expect(res.status).toBe(400)
      expect(await json(res)).toMatchObject({ code: 'validation_failed' })
    }
  })

  it('is refused to support (read only) before the row is looked at', async () => {
    const lead = await newLead(a.member)
    expect((await send('PATCH', `${BASE}/${lead.id}`, a.support, { stage: 'won' })).status).toBe(
      403
    )
    // 403 before 404: a lead that does not exist is the same answer to them.
    const ghost = '00000000-0000-4000-8000-000000000000'
    expect((await send('PATCH', `${BASE}/${ghost}`, a.support, { stage: 'won' })).status).toBe(403)
    expect((await send('PATCH', `${BASE}/${ghost}`, a.member, { stage: 'won' })).status).toBe(404)
  })
})

describe('deleting a lead', () => {
  it('is the lead’s owner’s or an admin’s, never another member’s or support’s', async () => {
    const mine = await newLead(a.member, 'Mine')
    expect(mine.ownerUserId).toBe(a.memberId)
    const refused = await send('DELETE', `${BASE}/${mine.id}`, a.otherMember)
    expect(refused.status).toBe(403)
    expect(await json(refused)).toMatchObject({ code: 'example_sales_not_lead_owner' })
    expect((await send('DELETE', `${BASE}/${mine.id}`, a.support)).status).toBe(403)
    expect((await send('DELETE', `${BASE}/${mine.id}`, a.member)).status).toBe(204)
    expect((await send('GET', `${BASE}/${mine.id}`, a.member)).status).toBe(404)

    const theirs = await newLead(a.otherMember, 'Theirs')
    expect((await send('DELETE', `${BASE}/${theirs.id}`, a.owner)).status).toBe(204)
    // The lead is gone (its page 404s), its deletion stays in the organisation's activity log.
    const { activityEvents } = allTables(db)
    const rows = await db
      .select({ type: activityEvents.type, tenantId: activityEvents.tenantId })
      .from(activityEvents)
      .where(eq(activityEvents.subjectId, theirs.id))
    expect(rows).toContainEqual({ type: LEAD_ACTIVITY.deleted, tenantId: a.tenantId })
  })
})

describe('one lead', () => {
  it('reads with its owner and HR’s word on whether they are away today', async () => {
    const lead = await newLead(a.member)
    const res = await send('GET', `${BASE}/${lead.id}`, a.member)
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({
      id: lead.id,
      ownerUserId: a.memberId,
      owner: { id: a.memberId },
      ownerOnLeave: false,
    })
  })

  it('is given only to a member of this organisation', async () => {
    const lead = await newLead(a.member)
    const res = await send('POST', `${BASE}/${lead.id}/assign`, a.owner, {
      ownerUserId: b.memberId,
    })
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ code: 'example_sales_not_a_member' })
  })
})

describe('the funnel', () => {
  it('counts each stage and what reached it or got past it, lost apart', () => {
    expect(funnelOf({ new: 2, contacted: 1, proposal: 3, won: 1, lost: 4 })).toEqual({
      stages: [
        { stage: 'new', current: 2, reached: 7 },
        { stage: 'contacted', current: 1, reached: 5 },
        { stage: 'qualified', current: 0, reached: 4 },
        { stage: 'proposal', current: 3, reached: 4 },
        { stage: 'won', current: 1, reached: 1 },
      ],
      lost: 4,
      total: 11,
    })
  })

  it('reads the organisation’s leads in one grouped query, and only its own', async () => {
    const o = await org()
    const ids = await Promise.all([1, 2, 3].map(n => newLead(o.member, `L${n}`)))
    await send('PATCH', `${BASE}/${ids[0]?.id}`, o.member, { stage: 'won' })
    await send('PATCH', `${BASE}/${ids[1]?.id}`, o.member, { stage: 'lost' })
    await newLead(b.member, 'Elsewhere')

    let selects = 0
    const counting = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'select') selects += 1
        return Reflect.get(target, prop, receiver)
      },
    }) as Database
    const funnel = await leadFunnel(counting, o.tenantId)
    expect(selects).toBe(1)
    expect(funnel.total).toBe(3)
    expect(funnel.lost).toBe(1)
    expect(funnel.stages[0]).toEqual({ stage: 'new', current: 1, reached: 2 })

    const res = await send('GET', `${BASE}/funnel`, o.member)
    expect(res.status).toBe(200)
    expect(await json<LeadFunnel>(res)).toEqual(funnel)
  })
})

describe('qualifying from the lead', () => {
  it('starts the qualify agent as the person, about the lead, and records it', async () => {
    const lead = await newLead(a.member)
    const env = createTestEnv()
    const res = await send('POST', `${BASE}/${lead.id}/qualify`, a.member, undefined, env)
    expect(res.status).toBe(202)
    const { runId } = await json<{ runId: string }>(res)
    const { agentRuns } = allTables(db)
    const [run] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId))
    expect(run).toMatchObject({
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      domain: 'example-sales',
      requestedByUserId: a.memberId,
      subjectType: EXAMPLE_SALES_LEADS_ENTITY,
      subjectId: lead.id,
      input: { leadId: lead.id },
    })
    expect(stubs(env).workflow?.created.map(c => c.id)).toEqual([runId])
    const [started] = await historyOf(a, lead.id)
    expect(started).toMatchObject({ type: LEAD_ACTIVITY.qualifyStarted, metadata: { runId } })
  })

  it('moves a lead with too little to go on to lost, saying why, and leaves one further along', async () => {
    const thin = await newLead(a.member, 'Walk-in')
    await send('PATCH', `${BASE}/${thin.id}`, a.member, { company: '' })
    const { run } = await runAgent(createTestEnv(), db, {
      tenantId: a.tenantId,
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      input: { leadId: thin.id },
      userId: a.memberId,
    })
    expect(run.output).toMatchObject({ stage: 'lost', score: 30 })
    expect((run.output as { reasons: string[] }).reasons).toContain('too little to go on: lost')
    const [scored] = await historyOf(a, thin.id)
    expect(scored).toMatchObject({
      type: LEAD_ACTIVITY.qualified,
      metadata: { score: 30, from: 'new', to: 'lost' },
    })

    const ahead = await newLead(a.member, 'Ahead')
    await send('PATCH', `${BASE}/${ahead.id}`, a.member, { stage: 'proposal' })
    const second = await runAgent(createTestEnv(), db, {
      tenantId: a.tenantId,
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      input: { leadId: ahead.id },
      userId: a.memberId,
    })
    expect(second.run.output).toMatchObject({ stage: 'proposal' })
  })

  it('is refused to support, who may only read leads', async () => {
    const lead = await newLead(a.member)
    expect((await send('POST', `${BASE}/${lead.id}/qualify`, a.support)).status).toBe(403)
  })
})

describe('tenant isolation', () => {
  it('never lets one organisation read, change, delete, qualify or count another’s lead', async () => {
    const lead = await newLead(a.member)
    const path = `${BASE}/${lead.id}`
    expect((await send('GET', path, b.owner)).status).toBe(404)
    expect((await send('GET', `${path}/activity`, b.owner)).status).toBe(404)
    expect((await send('PATCH', path, b.owner, { stage: 'won' })).status).toBe(404)
    expect((await send('DELETE', path, b.owner)).status).toBe(404)
    expect((await send('POST', `${path}/qualify`, b.owner)).status).toBe(404)
    const list = await json<{ items: Array<{ id: string }> }>(await send('GET', BASE, b.owner))
    expect(list.items.map(l => l.id)).not.toContain(lead.id)
    // Still where a left it.
    expect(await json(await send('GET', path, a.member))).toMatchObject({ stage: 'new' })
  })
})
