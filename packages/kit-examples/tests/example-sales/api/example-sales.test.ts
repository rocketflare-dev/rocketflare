/**
 * The example sales domain over the real app: a lead cannot go to someone HR says is on leave
 * (a call through `example-hr`'s `public.ts`), HR's approval event hands that person's leads back
 * (an event, no import), the qualify agent reads both domains' tools in one run, and nothing
 * crosses an organisation. Flags are per-tenant overrides, so no other file sees them.
 */

import {
  EXAMPLE_HR_FLAG,
  EXAMPLE_LEAVE_APPROVED_EVENT,
} from '@rocketflare/kit-examples/example-hr/shared'
import {
  EXAMPLE_LEAD_FOLLOW_UP_AGENT,
  EXAMPLE_QUALIFY_LEAD_AGENT,
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_LEADS_ENTITY,
} from '@rocketflare/kit-examples/example-sales/shared'
import { listAgents } from '@rocketflare/kit-sdk/ai'
import { allTables } from '@rocketflare/kit-sdk/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  deliverEvents,
  json,
  linkUserToTenant,
  request,
  runAgent,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
  withKitDefaultRoles,
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'

// Under the kit's default cells, on purpose: an example domain is written against the kit's
// default matrix (who reads its documents, prompts and leads is the kit's member, admin and owner),
// and it ships to be read, then deleted (`pnpm examples remove`) or adopted. An app that adopts it
// as its own domain writes these expectations to its own matrix and drops this line.
withKitDefaultRoles()

const db = setupTestDatabase()
const today = new Date().toISOString().slice(0, 10)

interface Org {
  tenantId: string
  ownerId: string
  memberId: string
  owner: Record<string, string>
  member: Record<string, string>
}

async function flagsOn(tenantId: string) {
  const { featureFlags, tenantFeatureOverrides } = allTables(db)
  for (const key of [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG]) {
    await db.insert(featureFlags).values({ key, state: 'off' }).onConflictDoNothing()
    await db
      .insert(tenantFeatureOverrides)
      .values({ tenantId, flagKey: key, enabled: true })
      .onConflictDoNothing()
  }
}

async function org(): Promise<Org> {
  const tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantId, 'member')
  await flagsOn(tenantId)
  return {
    tenantId,
    ownerId: owner.id,
    memberId: member.id,
    owner: sessionCookieHeader(await createTestSession(db, owner.id, tenantId)),
    member: sessionCookieHeader(await createTestSession(db, member.id, tenantId)),
  }
}

const post = (
  path: string,
  headers: Record<string, string>,
  body: unknown,
  env = createTestEnv()
) => request(path, { method: 'POST', headers }, { env, json: body })

async function newLead(o: Org, body: Record<string, string>) {
  const res = await post('/api/example-sales/leads', o.member, body)
  expect(res.status).toBe(201)
  return json<{ id: string; ownerUserId: string | null }>(res)
}

/** The member asks for leave today; the owner approves it. Returns the approval's env. */
async function memberOnLeave(o: Org) {
  const asked = await post('/api/example-hr/leave-requests', o.member, {
    startsOn: today,
    endsOn: today,
    reason: 'Dentist',
  })
  expect(asked.status).toBe(201)
  const { id } = await json<{ id: string }>(asked)
  const env = createTestEnv()
  const approved = await post(
    `/api/example-hr/leave-requests/${id}/decision`,
    o.owner,
    { decision: 'approve' },
    env
  )
  expect(approved.status).toBe(200)
  return env
}

let a: Org
let b: Org
beforeAll(async () => {
  a = await org()
  b = await org()
})

describe('assigning a lead', () => {
  it('assigns to someone at work, and refuses someone HR has on leave today', async () => {
    const o = await org()
    const lead = await newLead(o, { name: 'Ada', company: 'Analytical' })
    const ok = await post(`/api/example-sales/leads/${lead.id}/assign`, o.owner, {
      ownerUserId: o.memberId,
    })
    expect(ok.status).toBe(200)
    await memberOnLeave(o)
    const other = await newLead(o, { name: 'Grace', company: 'Cobol' })
    const refused = await post(`/api/example-sales/leads/${other.id}/assign`, o.owner, {
      ownerUserId: o.memberId,
    })
    expect(refused.status).toBe(409)
    expect(await json(refused)).toMatchObject({ code: 'example_sales_owner_on_leave' })
  })
})

describe('HR’s approval event', () => {
  it('hands the person’s leads back to the pool, once, on redelivery too', async () => {
    const o = await org()
    const lead = await newLead(o, { name: 'Linus', company: 'Kernel' })
    await post(`/api/example-sales/leads/${lead.id}/assign`, o.owner, { ownerUserId: o.memberId })
    const env = await memberOnLeave(o)
    const deliveries = await deliverEvents(env, db)
    expect(deliveries.map(d => [d.subscriber, d.outcome])).toContainEqual([
      'handler:example-sales:release-leads',
      'ack',
    ])
    const { pluginEvents } = allTables(db)
    const events = await db
      .select()
      .from(pluginEvents)
      .where(
        and(
          eq(pluginEvents.tenantId, o.tenantId),
          eq(pluginEvents.name, EXAMPLE_LEAVE_APPROVED_EVENT)
        )
      )
    expect(events).toHaveLength(1)
    const list = await json<{ items: Array<{ id: string; ownerUserId: string | null }> }>(
      await request('/api/example-sales/leads', { headers: o.owner })
    )
    expect(list.items.find(l => l.id === lead.id)?.ownerUserId).toBeNull()
  })
})

describe('the qualify agent', () => {
  it('reads the lead with sales’ tool and the owner’s leave with HR’s, in one run', async () => {
    const o = await org()
    const lead = await newLead(o, {
      name: 'Margaret',
      company: 'Apollo',
      notes: 'Wants a guidance computer by spring',
    })
    await post(`/api/example-sales/leads/${lead.id}/assign`, o.owner, { ownerUserId: o.memberId })
    await memberOnLeave(o)
    const { outcome, run } = await runAgent(createTestEnv(), db, {
      tenantId: o.tenantId,
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      input: { leadId: lead.id },
      userId: o.ownerId,
    })
    expect(outcome.status).toBe('succeeded')
    expect(run.output).toMatchObject({
      leadId: lead.id,
      ownerOnLeave: true,
      stage: 'qualified',
      score: 80,
    })
  })

  it('runs with no AI provider at all: it calls no model', async () => {
    const o = await org()
    const lead = await newLead(o, { name: 'Ada', company: 'Analytical', notes: 'Short' })
    const { outcome, run } = await runAgent(
      createTestEnv({ AI: undefined, ANTHROPIC_API_KEY: '' }),
      db,
      {
        tenantId: o.tenantId,
        agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
        input: { leadId: lead.id },
        userId: o.ownerId,
      }
    )
    expect(run.error).toBeNull()
    expect(outcome.status).toBe('succeeded')
    expect(run.output).toMatchObject({ leadId: lead.id, score: 60, stage: 'qualified' })
  })

  it('runs about its lead: the run carries it, and the lead’s screens are nudged', async () => {
    const o = await org()
    const lead = await newLead(o, { name: 'Grace', company: 'Navy', notes: 'Needs a compiler' })
    const env = createTestEnv()
    const subject = { type: EXAMPLE_SALES_LEADS_ENTITY, id: lead.id }
    const { outcome, run } = await runAgent(env, db, {
      tenantId: o.tenantId,
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      input: { leadId: lead.id },
      userId: o.memberId,
      subject,
    })
    expect(outcome.status).toBe('succeeded')
    expect(run).toMatchObject({ subjectType: subject.type, subjectId: subject.id })
    const leadNudges = stubs(env)
      .hub.broadcasts.filter(b => b.tenantId === o.tenantId)
      .filter(b => {
        const event = b.args.at(-1) as { payload?: { entity?: string; id?: string } }
        return event.payload?.entity === EXAMPLE_SALES_LEADS_ENTITY && event.payload.id === lead.id
      })
      .map(b => b.args[0])
    // The kit's, to the run's audience (claim, execute's exit), and the agent's own, tenant-wide.
    expect(leadNudges.filter(m => m === 'broadcastToUsers')).toHaveLength(2)
    expect(leadNudges.filter(m => m === 'broadcast')).toHaveLength(1)
  })

  it('is followed up once its run succeeds: as the same person, about the same lead, once', async () => {
    const o = await org()
    const lead = await newLead(o, {
      name: 'Ada',
      company: 'Engines',
      notes: 'Wants a computing mill',
    })
    const env = createTestEnv()
    const { run } = await runAgent(env, db, {
      tenantId: o.tenantId,
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      input: { leadId: lead.id },
      userId: o.memberId,
      subject: { type: EXAMPLE_SALES_LEADS_ENTITY, id: lead.id },
      announce: true,
    })
    expect(run.status).toBe('succeeded')
    const delivered = await deliverEvents(env, db)
    expect(delivered.map(d => [d.subscriber, d.outcome])).toContainEqual([
      `trigger:${EXAMPLE_LEAD_FOLLOW_UP_AGENT}:0`,
      'ack',
    ])
    const { agentRuns } = allTables(db)
    const followUps = await db
      .select()
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.tenantId, o.tenantId),
          eq(agentRuns.agentKey, EXAMPLE_LEAD_FOLLOW_UP_AGENT)
        )
      )
    expect(followUps).toHaveLength(1)
    expect(followUps[0]).toMatchObject({
      requestedByUserId: o.memberId,
      subjectType: EXAMPLE_SALES_LEADS_ENTITY,
      subjectId: lead.id,
      input: { leadId: lead.id },
    })
    // The same settle again (a retried finish) and a redelivery start nothing more.
    await deliverEvents(env, db)
    expect(
      await db
        .select()
        .from(agentRuns)
        .where(
          and(
            eq(agentRuns.tenantId, o.tenantId),
            eq(agentRuns.agentKey, EXAMPLE_LEAD_FOLLOW_UP_AGENT)
          )
        )
    ).toHaveLength(1)
  })

  it('is found by the catalogue and by a job’s startAgentRun, as this domain’s', async () => {
    // The paths that resolve a domain's agent from the app's agents with no directory passed in
    // (the test kit's runAgent and the follow-up trigger are the tests above).
    expect((await listAgents(testHost)).map(agent => agent.key)).toEqual(
      expect.arrayContaining([EXAMPLE_QUALIFY_LEAD_AGENT, EXAMPLE_LEAD_FOLLOW_UP_AGENT])
    )
    const o = await org()
    const lead = await newLead(o, { name: 'Hedy', company: 'Spread', notes: 'Hops frequencies' })
    const env = createTestEnv()
    const { runId } = await makeJobCtx({ db, env }).startAgentRun({
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      tenantId: o.tenantId,
      input: { leadId: lead.id },
      triggeredBy: o.memberId,
    })
    const { agentRuns } = allTables(db)
    const [run] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId))
    expect(run).toMatchObject({
      domain: 'example-sales',
      status: 'queued',
      input: { leadId: lead.id },
    })
    expect(stubs(env).workflow?.created.map(c => c.id)).toEqual([runId])
  })

  it('fails rather than guessing for a system run, which may read neither domain', async () => {
    // A run for nobody has no member grants, so neither tool is offered — the agent fails
    // instead of scoring a lead it could not read or calling an owner "available".
    const lead = await newLead(a, { name: 'Edsger', company: 'Structured' })
    const { outcome, run } = await runAgent(createTestEnv(), db, {
      tenantId: a.tenantId,
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      input: { leadId: lead.id },
      userId: null,
    })
    expect(outcome.status).toBe('failed')
    expect(JSON.stringify(run)).toContain('is not available to this run')
  })
})

describe('tenant isolation', () => {
  it('never lets one organisation list, assign or qualify another’s lead', async () => {
    const lead = await newLead(a, { name: 'Barbara', company: 'Liskov' })
    const list = await json<{ items: Array<{ id: string }> }>(
      await request('/api/example-sales/leads', { headers: b.owner })
    )
    expect(list.items.map(l => l.id)).not.toContain(lead.id)
    const assign = await post(`/api/example-sales/leads/${lead.id}/assign`, b.owner, {
      ownerUserId: b.memberId,
    })
    expect(assign.status).toBe(404)
    const { outcome } = await runAgent(createTestEnv(), db, {
      tenantId: b.tenantId,
      agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
      input: { leadId: lead.id },
      userId: b.ownerId,
    })
    expect(outcome.status).toBe('failed')
  })
})

/**
 * HR restricted to an HR group, then turned off (Settings → Domains): what sales keeps and loses.
 * Calls through HR's public function are not gated by HR's grants — sales' own door decided —
 * but HR off means HR's code does not run, whoever calls it.
 */
describe('HR’s access and kill switch', () => {
  async function hrSetting(tenantId: string, values: { access?: 'groups'; enabled?: boolean }) {
    const { domainSettings } = allTables(db)
    await db
      .insert(domainSettings)
      .values({ tenantId, domain: 'example-hr', ...values })
      .onConflictDoUpdate({ target: [domainSettings.tenantId, domainSettings.domain], set: values })
  }

  it('closes HR to a sales member outside the HR group, while sales still reads leave through HR', async () => {
    const o = await org()
    await hrSetting(o.tenantId, { access: 'groups' })
    const hrList = await request('/api/example-hr/leave-requests', { headers: o.member })
    expect(hrList.status).toBe(404)
    expect(await json(hrList)).toMatchObject({ code: 'domain_unavailable' })
    const session = await json<{ domains: string[] }>(
      await request('/auth/session', { headers: o.member })
    )
    expect(session.domains).toContain('example-sales')
    expect(session.domains).not.toContain('example-hr')
    // The owner, an admin of the organisation, still opens HR.
    expect((await request('/api/example-hr/leave-requests', { headers: o.owner })).status).toBe(200)

    const lead = await newLead(o, { name: 'Hedy', company: 'Spread Spectrum' })
    const assigned = await post(`/api/example-sales/leads/${lead.id}/assign`, o.member, {
      ownerUserId: o.ownerId,
    })
    expect(assigned.status).toBe(200)
  })

  it('stops HR for everyone once it is off, and with it the sales call into HR', async () => {
    const o = await org()
    const lead = await newLead(o, { name: 'Katherine', company: 'Orbits' })
    await hrSetting(o.tenantId, { enabled: false })
    expect((await request('/api/example-hr/leave-requests', { headers: o.owner })).status).toBe(404)
    const refused = await post(`/api/example-sales/leads/${lead.id}/assign`, o.owner, {
      ownerUserId: o.memberId,
    })
    expect(refused.status).toBe(404)
    expect(await json(refused)).toMatchObject({ code: 'domain_unavailable' })
    // Sales itself is untouched.
    expect((await request('/api/example-sales/leads', { headers: o.member })).status).toBe(200)
  })
})
