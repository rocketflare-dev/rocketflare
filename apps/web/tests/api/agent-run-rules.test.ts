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
 * - what an answer must look like (`validateAnswer`) and the stream cursor (`resolveStreamCursor`).
 *
 * The agent registry is passed in as a hand-built `AgentDirectory`, so nothing here depends on
 * which agents the kit ships.
 */
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import type { AgentInterruptSpec } from '@rocketflare/shared/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/shared/errors'
import { describe, expect, it } from 'vitest'
import { answerInterrupt, listInterruptInbox } from '@/api/services/agents/asks'
import { requestInterrupt, validateAnswer } from '@/api/services/agents/interrupts'
import {
  agentsOpenTo,
  assertMayStart,
  cancelRunAs,
  type RunActor,
  steerRun,
} from '@/api/services/agents/run-actions'
import { listRuns, requireRun } from '@/api/services/agents/run-reads'
import { resolveStreamCursor } from '@/api/services/agents/run-stream'
import {
  type AgentDirectory,
  approversFor,
  canAnswerRun,
  canSeeRun,
} from '@/api/services/agents/visibility'
import type { Realtime } from '@/api/services/realtime'
import { agentRuns } from '@/db/schema'
import type { MembershipRole } from '@/db/schema/tenant-users'
import { createTestTenant, createTestUser, linkUserToTenant } from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'

const db = setupTestDatabase()

const OPEN = 'rules-open' // approvers: 'requester' (the default), core
const GUARDED = 'rules-guarded' // approvers: 'admin', core
const HR = 'rules-hr' // the `hr` unit's agent, approvers: 'admin'

const agents: AgentDirectory = {
  keys: () => [OPEN, GUARDED, HR],
  approversOf: key => (key === GUARDED || key === HR ? 'admin' : undefined),
  unitOf: key => (key === HR ? 'hr' : 'core'),
}

const realtime: Realtime = { defer: () => {}, env: {} as Realtime['env'] }
const noDefer = () => {}

function actor(
  userId: string,
  role: MembershipRole | null,
  extra: Partial<Pick<RunActor, 'domainRoles' | 'grantedDomains' | 'domains'>> = {}
): RunActor {
  return {
    user: { id: userId, name: 'Someone' },
    isGlobalAdmin: false,
    tenantUser: role ? { role } : null,
    domainRoles: {},
    grantedDomains: [],
    domains: [],
    ...extra,
  }
}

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
    owner: actor(owner, 'owner'),
    alice: actor(alice, 'member'),
    bob: actor(bob, 'member'),
    hrAdmin: actor(hrAdmin, 'member', { domainRoles: { hr: 'admin' } }),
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
    expect(() => assertMayStart({ domains: [] }, agents, OPEN)).not.toThrow()
    expect(() => assertMayStart({ domains: ['hr'] }, agents, HR)).not.toThrow()
    expect(() => assertMayStart({ domains: [] }, agents, HR)).toThrow(
      expect.objectContaining({ statusCode: 404, code: ERROR_CODES.domainUnavailable })
    )
    const listed = [{ key: OPEN }, { key: HR }]
    expect(agentsOpenTo({ domains: [] }, agents, listed)).toEqual([{ key: OPEN }])
    expect(agentsOpenTo({ domains: ['hr'] }, agents, listed)).toEqual(listed)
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
    const deps = (auth: RunActor) => ({ db, env: {}, tenantId: a.tenantId, auth, realtime })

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
      { db, env: {}, tenantId, auth, agents, realtime, defer: noDefer },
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
})
