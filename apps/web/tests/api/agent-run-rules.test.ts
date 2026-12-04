/**
 * The agent-run access rules, tested at the SERVICE layer, independently of `routes/agents.ts`.
 * The route is an example an app may rewrite; these rules are what a rewrite cannot weaken, so
 * they are pinned here without HTTP:
 *
 * - who sees a run (`requireRun`, `listRuns`, `cancelRunAs`, `steerRun`) across tenants, members,
 *   unit admins through a domain grant, and `groups` runs;
 * - who may answer an ask (`canAnswerRun`, `answerInterrupt`) under `approvers: 'requester'` and
 *   `'admin'`, and which asks are in whose inbox (`listInterruptInbox`);
 * - who may start an agent (`assertMayStart`, `agentsOpenTo`);
 * - what an answer must look like (`validateAnswer`) and the stream cursor (`resolveStreamCursor`);
 * - every entry point a route calls asserts its OWN CASL action from the ability it is handed, and
 *   refuses a caller without it with the route's 403 — before it reads anything.
 *
 * The agent registry is passed in as a hand-built `AgentDirectory`, so nothing here depends on
 * which agents the kit ships.
 */

import { tenantInventory } from '@rocketflare/kit-agents/governance/inventory'
import { answerInterrupt, listInterruptInbox } from '@rocketflare/kit-agents/interrupts/asks'
import {
  agentsOpenTo,
  assertMayStart,
  bindableAgentsOpenTo,
  cancelRunAs,
  type RunActor,
  startRun,
  startRunBatch,
  steerRun,
} from '@rocketflare/kit-agents/runs/run-actions'
import {
  getRunAgui,
  getRunDetail,
  getRunRow,
  getRunTimeline,
  listRuns,
  loadRun,
  requireRun,
} from '@rocketflare/kit-agents/runs/run-reads'
import { resolveStreamCursor } from '@rocketflare/kit-agents/runs/run-stream'
import { agentStats } from '@rocketflare/kit-agents/runs/stats'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { stubAgentDirectory } from '@rocketflare/kit-testkit/internal/agent-directory'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { agentRuns } from '@/db/schema'
import { kit } from '@/kit'
import {
  requestInterrupt,
  validateAnswer,
} from '../../../../packages/kit-agents/src/interrupts/interrupts'
import {
  type AgentDirectory,
  approversFor,
  canAnswerRun,
  canSeeRun,
} from '../../../../packages/kit-agents/src/runs/visibility'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()

const OPEN = 'rules-open' // approvers: 'requester' (the default), core
const GUARDED = 'rules-guarded' // approvers: 'admin', core
const HR = 'rules-hr' // the `hr` unit's agent, approvers: 'admin'

const agents: AgentDirectory = stubAgentDirectory({
  [OPEN]: {},
  [GUARDED]: { approvers: 'admin' },
  [HR]: { approvers: 'admin', unit: 'hr' },
})

const realtime: Realtime = { defer: () => {}, hub: null }
const noDefer = () => {}

/** The tenant of the pure rules' runs and actors. */
const PURE_TENANT = 'pure-tenant'

function actor(
  userId: string,
  role: MembershipRole | null,
  extra: Partial<Pick<RunActor, 'domainRoles' | 'grantedDomains' | 'domains'>> = {},
  tenantId = PURE_TENANT
): RunActor {
  return {
    user: { id: userId, name: 'Someone' },
    tenantId,
    isGlobalAdmin: false,
    tenantUser: role ? { role } : null,
    domainRoles: {},
    grantedDomains: [],
    domains: [],
    // The real ability the session would carry for this role.
    ability: buildAbility(
      {
        role,
        isGlobalAdmin: false,
        features: [],
        domainRoles: extra.domainRoles ?? {},
        actor: {
          kind: 'person',
          via: 'session',
          userId,
          tenantId,
          role,
          groupIds: [],
        },
      },
      kit.units
    ),
    ...extra,
  }
}

/** The same person with an ability that grants nothing: what a rewritten route must not let in. */
const powerless = (who: RunActor): RunActor => ({ ...who, ability: emptyAbility() })

/** A tenant with an owner, two members and an `hr` unit admin (a member raised by a grant). */
async function org() {
  const tenantId = (await createTestTenant(db)).id
  const person = async (role: MembershipRole) => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    return user.id
  }
  const owner = await person('owner')
  const alice = await person('member')
  const bob = await person('member')
  const hrAdmin = await person('member')
  return {
    tenantId,
    owner: actor(owner, 'owner', {}, tenantId),
    alice: actor(alice, 'member', {}, tenantId),
    bob: actor(bob, 'member', {}, tenantId),
    hrAdmin: actor(hrAdmin, 'member', { domainRoles: { hr: 'admin' } }, tenantId),
  }
}

async function runOf(
  tenantId: string,
  agentKey: string,
  requestedByUserId: string | null,
  values: { domain?: string; visibility?: 'tenant' | 'groups'; status?: 'running' } = {}
) {
  const [row] = await db
    .insert(agentRuns)
    .values({
      tenantId,
      agentKey: agentKey as AgentKey,
      input: {},
      requestedByUserId,
      status: values.status ?? 'running',
      domain: values.domain ?? (agentKey === HR ? 'hr' : 'core'),
      visibility: values.visibility ?? 'tenant',
    })
    .returning()
  if (!row) throw new Error('no run')
  return row
}

const approval: AgentInterruptSpec = { kind: 'approval', message: 'Go ahead?' }

describe('the pure rules', () => {
  const run = (agentKey: string, requestedByUserId: string | null, domain = 'core') => ({
    tenantId: PURE_TENANT,
    agentKey,
    domain,
    requestedByUserId,
    visibility: 'tenant',
  })

  it('a run is its requester’s and its unit admins’, nobody else’s', () => {
    expect(canSeeRun(actor('a', 'member'), run(OPEN, 'a'))).toBe(true)
    expect(canSeeRun(actor('b', 'member'), run(OPEN, 'a'))).toBe(false)
    expect(canSeeRun(actor('o', 'admin'), run(OPEN, 'a'))).toBe(true)
    const hrAdmin = actor('h', 'member', { domainRoles: { hr: 'admin' } })
    expect(canSeeRun(hrAdmin, run(HR, 'a', 'hr'))).toBe(true)
    expect(canSeeRun(hrAdmin, run(OPEN, 'a'))).toBe(false)
  })

  it('a groups run leaves its requester once they hold no grant in the unit', () => {
    const groupsRun = { ...run(HR, 'a', 'hr'), visibility: 'groups' }
    expect(canSeeRun(actor('a', 'member'), groupsRun)).toBe(false)
    expect(canSeeRun(actor('a', 'member', { grantedDomains: ['hr'] }), groupsRun)).toBe(true)
  })

  it('approvers default to the requester, and admin agents only answer to a run admin', () => {
    expect(approversFor(agents, OPEN)).toBe('requester')
    expect(approversFor(agents, 'no-longer-installed')).toBe('requester')
    expect(approversFor(agents, GUARDED)).toBe('admin')

    expect(canAnswerRun(actor('a', 'member'), agents, run(OPEN, 'a'))).toBe(true)
    expect(canAnswerRun(actor('a', 'member'), agents, run(GUARDED, 'a'))).toBe(false)
    expect(canAnswerRun(actor('o', 'admin'), agents, run(GUARDED, 'a'))).toBe(true)
    // A unit admin answers that unit's admin agents, and no other unit's.
    const hrAdmin = actor('h', 'member', { domainRoles: { hr: 'admin' } })
    expect(canAnswerRun(hrAdmin, agents, run(HR, 'a', 'hr'))).toBe(true)
    expect(canAnswerRun(hrAdmin, agents, run(GUARDED, 'a'))).toBe(false)
  })

  it('an agent starts only when its unit is open to the person; core always is', () => {
    const open = (domains: string[]) => {
      const who = actor('a', 'member')
      return { domains, ability: who.ability, user: who.user }
    }
    expect(() => assertMayStart({ domains: [] }, agents, OPEN)).not.toThrow()
    expect(() => assertMayStart({ domains: ['hr'] }, agents, HR)).not.toThrow()
    expect(() => assertMayStart({ domains: [] }, agents, HR)).toThrow(
      expect.objectContaining({ statusCode: 404, code: ERROR_CODES.domainUnavailable })
    )
    const listed = [{ key: OPEN }, { key: HR }]
    expect(agentsOpenTo(open([]), agents, listed)).toEqual([{ key: OPEN }])
    expect(agentsOpenTo(open(['hr']), agents, listed)).toEqual(listed)
  })

  it('validateAnswer refuses a malformed answer and an edit the ask did not offer', () => {
    const choice: AgentInterruptSpec = {
      kind: 'choice',
      message: 'Which?',
      options: [{ value: 'a', label: 'A' }],
      allowOther: false,
    }
    expect(validateAnswer(choice, 'resolved', { value: 'a' })).toEqual({ value: 'a' })
    expect(() => validateAnswer(choice, 'resolved', {})).toThrow(
      expect.objectContaining({ statusCode: 400, message: 'Invalid answer' })
    )
    // An edit on an ask that did not allow edits.
    expect(() => validateAnswer(approval, 'resolved', { editedInput: { to: 'x' } })).toThrow(
      expect.objectContaining({ statusCode: 400, message: 'Invalid answer' })
    )
    // An allowed edit is still checked against the tool's stored schema.
    const editable: AgentInterruptSpec = {
      kind: 'approval',
      message: 'Send it?',
      tool: {
        name: 'send',
        input: { to: 'a@example.com' },
        allowEdits: true,
        inputSchema: {
          type: 'object',
          properties: { to: { type: 'string' } },
          required: ['to'],
          additionalProperties: false,
        },
      },
    }
    expect(() => validateAnswer(editable, 'resolved', { editedInput: { cc: 'x' } })).toThrow(
      expect.objectContaining({ statusCode: 400, message: 'Invalid edited tool input' })
    )
    expect(validateAnswer(editable, 'resolved', { editedInput: { to: 'b@example.com' } })).toEqual({
      editedInput: { to: 'b@example.com' },
    })
    expect(validateAnswer(editable, 'cancelled', undefined)).toEqual({})
  })

  it('the stream cursor: afterSeq wins, a bad afterSeq is a 400, a bad header is ignored', () => {
    expect(resolveStreamCursor({ afterSeq: '7', lastEventId: '3' })).toBe(7)
    expect(resolveStreamCursor({ lastEventId: '3' })).toBe(3)
    expect(resolveStreamCursor({ lastEventId: 'garbage' })).toBe(0)
    expect(resolveStreamCursor({})).toBe(0)
    expect(() => resolveStreamCursor({ afterSeq: '-1' })).toThrow(
      expect.objectContaining({ statusCode: 400, message: 'Invalid cursor' })
    )
    expect(() => resolveStreamCursor({ afterSeq: 'x', lastEventId: '3' })).toThrow(
      expect.objectContaining({ statusCode: 400 })
    )
  })
})

describe('reading runs', () => {
  it('another tenant’s run and another member’s run are the same 404 as none', async () => {
    const a = await org()
    const b = await org()
    const run = await runOf(a.tenantId, OPEN, a.alice.user.id)

    await expect(requireRun({ db, tenantId: a.tenantId, auth: a.alice }, run.id)).resolves.toEqual(
      expect.objectContaining({ id: run.id })
    )
    await expect(
      requireRun({ db, tenantId: a.tenantId, auth: a.owner }, run.id)
    ).resolves.toBeDefined()
    for (const [tenantId, auth] of [
      [a.tenantId, a.bob],
      [b.tenantId, b.owner],
    ] as const) {
      await expect(requireRun({ db, tenantId, auth }, run.id)).rejects.toMatchObject({
        statusCode: 404,
        message: 'Agent run not found',
      })
    }
  })

  it('an assignee of one of its asks may read a run that is not theirs', async () => {
    const a = await org()
    const run = await runOf(a.tenantId, OPEN, a.alice.user.id)
    await requestInterrupt(db, {
      tenantId: a.tenantId,
      runId: run.id,
      key: 'ask',
      spec: { ...approval, assignees: { userIds: [a.bob.user.id], groupIds: [] } },
    })
    await expect(
      requireRun({ db, tenantId: a.tenantId, auth: a.bob }, run.id)
    ).resolves.toBeDefined()
  })

  it('the runs list holds this tenant’s runs the viewer may see, and a unit admin their unit’s', async () => {
    const a = await org()
    const b = await org()
    const own = await runOf(a.tenantId, OPEN, a.alice.user.id)
    const bobs = await runOf(a.tenantId, OPEN, a.bob.user.id)
    const hrRun = await runOf(a.tenantId, HR, a.bob.user.id)
    await runOf(b.tenantId, OPEN, b.owner.user.id)
    const ids = async (auth: RunActor) =>
      (
        await listRuns({ db, tenantId: a.tenantId, auth }, { page: 1, pageSize: 50 } as Parameters<
          typeof listRuns
        >[1])
      ).items
        .map(r => r.id)
        .sort()

    expect(await ids(a.alice)).toEqual([own.id])
    expect(await ids(a.hrAdmin)).toEqual([hrRun.id])
    expect(await ids(a.owner)).toEqual([own.id, bobs.id, hrRun.id].sort())
  })

  it('cancel and steer need a run the person can see', async () => {
    const a = await org()
    const run = await runOf(a.tenantId, OPEN, a.alice.user.id)
    const deps = (auth: RunActor) => ({
      db,
      units: testHost.units,
      contracts: testHost.contracts,
      runs: null,
      tenantId: a.tenantId,
      auth,
      realtime,
    })

    await expect(cancelRunAs({ ...deps(a.bob), defer: noDefer }, run.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(steerRun(deps(a.bob), run.id, { text: 'hi' })).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(steerRun(deps(a.alice), run.id, { text: 'hi' })).resolves.toMatchObject({
      type: 'steering',
    })
  })
})

describe('answering and the inbox', () => {
  const answer = (tenantId: string, auth: RunActor, runId: string, interruptId: string) =>
    answerInterrupt(
      { db, runs: null, tenantId, auth, agents, realtime, defer: noDefer },
      { runId, interruptId, status: 'resolved', payload: {} }
    )

  async function askOn(tenantId: string, agentKey: string, requester: string | null) {
    const run = await runOf(tenantId, agentKey, requester)
    const ask = await requestInterrupt(db, { tenantId, runId: run.id, key: 'ask', spec: approval })
    return { run, ask }
  }

  it('an admin agent’s ask is the run admins’ to answer, not the requester’s', async () => {
    const a = await org()
    const { run, ask } = await askOn(a.tenantId, GUARDED, a.alice.user.id)
    await expect(answer(a.tenantId, a.alice, run.id, ask.id)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only an administrator may answer this agent',
    })
    await expect(answer(a.tenantId, a.owner, run.id, ask.id)).resolves.toMatchObject({
      status: 'resolved',
    })
    // The compare-and-set: the second answer finds nothing pending.
    await expect(answer(a.tenantId, a.owner, run.id, ask.id)).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.interruptNotPending,
    })
  })

  it('a requester answers their own run; another member and another tenant get a 404', async () => {
    const a = await org()
    const b = await org()
    const { run, ask } = await askOn(a.tenantId, OPEN, a.alice.user.id)
    await expect(answer(a.tenantId, a.bob, run.id, ask.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(answer(b.tenantId, b.owner, run.id, ask.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(answer(a.tenantId, a.alice, run.id, ask.id)).resolves.toMatchObject({
      status: 'resolved',
    })
  })

  it('a unit admin answers their unit’s admin agents and no other unit’s', async () => {
    const a = await org()
    const hr = await askOn(a.tenantId, HR, a.alice.user.id)
    const core = await askOn(a.tenantId, GUARDED, a.alice.user.id)
    await expect(answer(a.tenantId, a.hrAdmin, core.run.id, core.ask.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(answer(a.tenantId, a.hrAdmin, hr.run.id, hr.ask.id)).resolves.toMatchObject({
      status: 'resolved',
    })
  })

  it('the inbox shows a member their own asks, read-only under an admin agent', async () => {
    const a = await org()
    const b = await org()
    const own = await askOn(a.tenantId, OPEN, a.alice.user.id)
    const guarded = await askOn(a.tenantId, GUARDED, a.alice.user.id)
    const bobs = await askOn(a.tenantId, OPEN, a.bob.user.id)
    await askOn(b.tenantId, OPEN, b.owner.user.id)
    const inbox = async (auth: RunActor, mine = false) =>
      (
        await listInterruptInbox({ db, tenantId: a.tenantId, auth, agents }, {
          page: 1,
          pageSize: 50,
          status: 'pending',
          mine,
        } as Parameters<typeof listInterruptInbox>[1])
      ).items.map(item => [item.id, item.canAnswer] as const)

    expect(await inbox(a.alice)).toEqual(
      expect.arrayContaining([
        [own.ask.id, true],
        [guarded.ask.id, false],
      ])
    )
    expect(await inbox(a.alice)).toHaveLength(2)
    expect((await inbox(a.owner)).map(([id]) => id).sort()).toEqual(
      [own.ask.id, guarded.ask.id, bobs.ask.id].sort()
    )
    // Addressed to: the owner is asked by the admin agent only; alice by her open agent only.
    expect((await inbox(a.owner, true)).map(([id]) => id)).toEqual([guarded.ask.id])
    expect((await inbox(a.alice, true)).map(([id]) => id)).toEqual([own.ask.id])
  })
  it('an ask assigned to a person in another of their tenants stays out of this tenant’s inbox', async () => {
    const a = await org()
    const b = await org()
    // Bob belongs to both tenants, and is the named assignee of an ask on a run in B.
    await linkUserToTenant(db, a.bob.user.id, b.tenantId, 'member')
    const run = await runOf(b.tenantId, OPEN, b.owner.user.id)
    const ask = await requestInterrupt(db, {
      tenantId: b.tenantId,
      runId: run.id,
      key: 'ask',
      spec: { ...approval, assignees: { userIds: [a.bob.user.id], groupIds: [] } },
    })
    const inbox = async (tenantId: string) =>
      (
        await listInterruptInbox({ db, tenantId, auth: a.bob, agents }, {
          page: 1,
          pageSize: 50,
          status: 'pending',
          mine: false,
        } as Parameters<typeof listInterruptInbox>[1])
      ).items.map(item => item.id)

    expect(await inbox(b.tenantId)).toEqual([ask.id])
    expect(await inbox(a.tenantId)).toEqual([])
  })
})

describe('each entry point asserts its own CASL action', () => {
  const forbidden = (action: string, subject: string) => ({
    statusCode: 403,
    code: ERROR_CODES.forbidden,
    message: `You do not have permission to ${action} ${subject}`,
  })
  const page = { page: 1, pageSize: 50 }

  it('every read refuses a caller without read AgentRun, before the id is even looked at', async () => {
    const a = await org()
    const run = await runOf(a.tenantId, OPEN, a.alice.user.id)
    const auth = powerless(a.alice)
    const deps = {
      db,
      units: testHost.units,
      contracts: testHost.contracts,
      tenantId: a.tenantId,
      auth,
      runs: null,
      agents,
      realtime,
      settled: { jobs: null, units: testHost.units, logger: console },
      defer: noDefer,
    }
    const refused = forbidden('read', 'AgentRun')
    // A real run id and a malformed one alike: the 403 comes before the 404 `Not found: id`.
    for (const id of [run.id, 'not-a-uuid']) {
      await expect(requireRun(deps, id)).rejects.toMatchObject(refused)
      await expect(loadRun(deps, id)).rejects.toMatchObject(refused)
      await expect(getRunRow(deps, id)).rejects.toMatchObject(refused)
      await expect(getRunDetail(deps, id)).rejects.toMatchObject(refused)
      await expect(getRunAgui(deps, id)).rejects.toMatchObject(refused)
      await expect(getRunTimeline({ ...deps, cfg: {} as never }, id)).rejects.toMatchObject(refused)
    }
    await expect(listRuns(deps, page as Parameters<typeof listRuns>[1])).rejects.toMatchObject(
      refused
    )
    await expect(
      listInterruptInbox({ ...deps, agents }, { ...page, status: 'pending' } as Parameters<
        typeof listInterruptInbox
      >[1])
    ).rejects.toMatchObject(refused)
    await expect(
      agentStats(db, { tenantId: a.tenantId, auth, agents, contracts: testHost.contracts }, 30)
    ).rejects.toMatchObject(refused)
    expect(() => agentsOpenTo(auth, agents, [{ key: OPEN }])).toThrow(
      expect.objectContaining(refused)
    )
    // Before the event check too: a forbidden caller never learns which events exist.
    expect(() => bindableAgentsOpenTo(auth, agents, testHost.units, 'no.such.event')).toThrow(
      expect.objectContaining(refused)
    )
  })

  it('a caller with the ability still gets the 404 for a malformed id', async () => {
    const a = await org()
    await expect(
      requireRun({ db, tenantId: a.tenantId, auth: a.alice }, 'not-a-uuid')
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: id' })
  })

  it('starting refuses a caller without create AgentRun, before the unit check or any row', async () => {
    const a = await org()
    const deps = {
      db,
      units: testHost.units,
      contracts: testHost.contracts,
      tenantId: a.tenantId,
      auth: powerless(a.alice),
      realtime,
      defer: noDefer,
      agents,
      // Never reached: the check comes first.
      cfg: {} as never,
      runs: null,
    }
    const refused = forbidden('create', 'AgentRun')
    // HR's unit is closed to alice, so a later check would be a 404 `domain_unavailable`.
    await expect(
      startRun(deps, { agentKey: HR as AgentKey, input: {}, strict: false })
    ).rejects.toMatchObject(refused)
    await expect(
      startRunBatch(deps, { agentKey: HR as AgentKey, inputs: [{}] })
    ).rejects.toMatchObject(refused)
  })

  it('a batch, like one run, refuses an agent whose unit is closed to a caller who may create', async () => {
    const a = await org()
    const deps = {
      db,
      units: testHost.units,
      contracts: testHost.contracts,
      tenantId: a.tenantId,
      auth: a.alice,
      realtime,
      defer: noDefer,
      agents,
      // Never reached: the unit check comes first.
      cfg: {} as never,
      runs: null,
    }
    expect(a.alice.ability.can('create', 'AgentRun')).toBe(true)
    const closed = { statusCode: 404, code: ERROR_CODES.domainUnavailable }
    await expect(
      startRun(deps, { agentKey: HR as AgentKey, input: {}, strict: false })
    ).rejects.toMatchObject(closed)
    await expect(
      startRunBatch(deps, { agentKey: HR as AgentKey, inputs: [{}] })
    ).rejects.toMatchObject(closed)
  })

  it('cancel, steer and answer refuse a caller without update AgentRun and change nothing', async () => {
    const a = await org()
    const run = await runOf(a.tenantId, OPEN, a.alice.user.id)
    const ask = await requestInterrupt(db, {
      tenantId: a.tenantId,
      runId: run.id,
      key: 'ask',
      spec: approval,
    })
    const auth = powerless(a.alice)
    const deps = {
      db,
      units: testHost.units,
      contracts: testHost.contracts,
      runs: null,
      tenantId: a.tenantId,
      auth,
      realtime,
      defer: noDefer,
      agents,
    }
    const refused = forbidden('update', 'AgentRun')

    await expect(cancelRunAs(deps, run.id)).rejects.toMatchObject(refused)
    await expect(steerRun(deps, run.id, { text: 'hi' })).rejects.toMatchObject(refused)
    await expect(
      answerInterrupt(deps, { runId: run.id, interruptId: ask.id, status: 'resolved', payload: {} })
    ).rejects.toMatchObject(refused)
    // Malformed ids: still the 403 first.
    await expect(cancelRunAs(deps, 'x')).rejects.toMatchObject(refused)
    await expect(steerRun(deps, 'x', { text: 'hi' })).rejects.toMatchObject(refused)
    await expect(
      answerInterrupt(deps, { runId: 'x', interruptId: 'y', status: 'resolved', payload: {} })
    ).rejects.toMatchObject(refused)

    const [after] = await db.select().from(agentRuns).where(eq(agentRuns.id, run.id))
    expect(after?.status).toBe('running')
    expect(after?.cancelRequestedAt).toBeNull()
  })

  it('the inventory refuses a caller without manage Group (a member), whatever else they hold', async () => {
    const a = await org()
    const base = {
      db,
      units: testHost.units,
      contracts: testHost.contracts,
      cfg: {} as never,
      env: {} as never,
      platform: { ai: null, storage: null, jobs: null },
      tenantId: a.tenantId,
      publicFunctions: [],
    }
    await expect(
      tenantInventory({ ...base, userId: a.alice.user.id, ability: a.alice.ability, agents })
    ).rejects.toMatchObject(forbidden('manage', 'Group'))
  })
})
