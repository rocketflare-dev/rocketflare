/**
 * Whose credential acts, and the tools built on it (`acting.ts`, `tools.ts`):
 *
 * - a requester's own connection, the organisation's as the fallback only for `both` (a model's tool
 *   only where it is shared: `integrations-sharing.test.ts`), none at all
 *   for a user-only integration; no requester uses the organisation's only; `actAs` needs the
 *   person's own recorded consent;
 * - a member leaving ends their connections;
 * - R1: a provider's declaration alone yields namespaced, gated, egress-answered tools;
 * - R3: who a call ran as is captured on the audit row and the span;
 * - R4: one thread: the run's `tool.called` row is enriched (no second row), chat/MCP write the same
 *   row with `runId` null, and the run's `tool.end` event carries the same facts.
 */
import {
  activityEvents,
  auditEvents,
  integrationActAsConsents,
  integrationConnections,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { auditedTools } from '@rocketflare/kit-agents/governance/audit'
import { takeToolNotes } from '@rocketflare/kit-agents/governance/internal/tool-notes'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { unitChatCardProblem } from '@rocketflare/kit-contracts/ai/chat'
import { withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { grantActAsAs, resolveConnection, revokeActAsAs } from '../../src/client/acting'
import { integrationTools } from '../../src/client/tools'
import { kitIntegrationsUnit } from '../../src/unit'
import { unlinkUserFromTenant } from './integrations-membership'
import { fakeVendor, json, recordingTracer, toolUnits } from './integrations-vendor'
import { cfgZ, connectWith, scopeIn, turnOn, type World, world } from './integrations-world'

const db = setupTestDatabase()
const live = [
  { name: 'access', value: 'access-live', expiresAt: new Date(Date.now() + 3600_000) },
  { name: 'grant', value: 'auth_code' },
]
const tenantOf = (w: World) => w.tenant.id
const ask = (
  w: World,
  integrationId: string,
  who: keyof World['people'] | null,
  extra: object = {}
) =>
  resolveConnection(
    { db: w.db as never, units: toolUnits },
    {
      tenantId: tenantOf(w),
      actor: systemActor('fixture-zed'),
      integrationId,
      requesterUserId: who ? w.people[who].id : null,
      ...extra,
    }
  )

describe('whose credential acts', () => {
  it('a requester uses their own connection, else the organisation’s where the integration allows it', async () => {
    const w = await world(db)
    const org = await connectWith(w, { owner: 'org', creds: live })
    const own = await connectWith(w, { owner: 'user', who: 'member', creds: live })

    const mine = await ask(w, 'zed', 'member')
    expect(mine).toMatchObject({
      ok: true,
      row: { id: own.id },
      acting: { actingAs: 'person', userId: w.people.member.id },
    })
    // A colleague without their own falls back to the organisation (zed is `both`).
    const colleague = await ask(w, 'zed', 'member2')
    expect(colleague).toMatchObject({
      ok: true,
      row: { id: org.id },
      acting: { actingAs: 'person' },
    })
  })

  it('a user-only integration has no fallback: not_connected with a hint, and never another person’s token', async () => {
    const w = await world(db)
    await connectWith(w, {
      integrationId: 'mine',
      owner: 'user',
      who: 'member',
      creds: [{ name: 'token', value: 't1' }],
    })
    const other = await ask(w, 'mine', 'member2')
    expect(other).toMatchObject({ ok: false, error: 'not_connected' })
    expect((other as { hint: string }).hint).toContain('their own Mine account')
    expect(await ask(w, 'mine', 'member')).toMatchObject({ ok: true })
  })

  it('no requester uses the organisation’s connection only, never a person’s', async () => {
    const w = await world(db)
    await connectWith(w, { owner: 'user', who: 'member', creds: live })
    const none = await ask(w, 'zed', null)
    expect(none).toMatchObject({ ok: false, error: 'not_connected' })
    const org = await connectWith(w, { owner: 'org', creds: live })
    expect(await ask(w, 'zed', null)).toMatchObject({
      ok: true,
      row: { id: org.id },
      acting: { userId: null, actingAs: 'system:fixture-zed' },
    })
    // A user-only integration answers not_connected without a requester, whoever holds a connection.
    await connectWith(w, {
      integrationId: 'mine',
      owner: 'user',
      who: 'member',
      creds: [{ name: 'token', value: 't' }],
    })
    expect(await ask(w, 'mine', null)).toMatchObject({ ok: false })
  })

  it('actAs needs the person’s own recorded consent, which only they can give, and is audited', async () => {
    const w = await world(db)
    const own = await connectWith(w, { owner: 'user', who: 'member', creds: live })
    const actAs = { userId: w.people.member.id, triggerKey: 'agent:digest' }
    const refused = await ask(w, 'zed', null, { actAs })
    expect(refused).toMatchObject({ ok: false, error: 'not_connected' })
    expect((refused as { hint: string }).hint).toContain('act as a person')

    // A consent is given for oneself: there is no way to give it for someone else.
    const pending: Promise<unknown>[] = []
    await grantActAsAs(scopeIn(w, 'member', pending), {
      integrationId: 'zed',
      triggerKey: 'agent:digest',
    })
    const allowed = await ask(w, 'zed', null, { actAs })
    expect(allowed).toMatchObject({
      ok: true,
      row: { id: own.id },
      acting: { userId: w.people.member.id, actingAs: `act_as:${w.people.member.id}` },
    })
    // Consent to one trigger is not consent to another.
    expect(
      await ask(w, 'zed', null, { actAs: { ...actAs, triggerKey: 'agent:other' } })
    ).toMatchObject({ ok: false })
    // Another person's consent does not cover this one.
    expect(
      await ask(w, 'zed', null, {
        actAs: { userId: w.people.member2.id, triggerKey: 'agent:digest' },
      })
    ).toMatchObject({ ok: false })

    const audit = await db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.tenantId, tenantOf(w)), eq(auditEvents.type, 'integration.act_as_set'))
      )
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      actorUserId: w.people.member.id,
      data: { integrationId: 'zed', triggerKey: 'agent:digest', granted: true },
    })

    await revokeActAsAs(scopeIn(w, 'member'), { integrationId: 'zed', triggerKey: 'agent:digest' })
    expect(await ask(w, 'zed', null, { actAs })).toMatchObject({ ok: false })
    expect(
      await db
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.tenantId, tenantOf(w)), eq(auditEvents.type, 'integration.act_as_set'))
        )
    ).toHaveLength(2)
  })

  it('a connection that needs a reconnect is not used, and the hint says so', async () => {
    const w = await world(db)
    const org = await connectWith(w, { owner: 'org', creds: live })
    await db
      .update(integrationConnections)
      .set({ state: 'needs_reconnect' })
      .where(eq(integrationConnections.id, org.id))
    const res = await ask(w, 'zed', 'member')
    expect(res).toMatchObject({ ok: false })
    expect((res as { hint: string }).hint).toContain('reconnected')
  })

  it('a member leaving ends their connections and consents; the organisation’s they made need a reconnect', async () => {
    const w = await world(db)
    const orgByMember = await connectWith(w, { owner: 'org', who: 'admin', creds: live })
    await db
      .update(integrationConnections)
      .set({ createdByUserId: w.people.member.id })
      .where(eq(integrationConnections.id, orgByMember.id))
    const own = await connectWith(w, { owner: 'user', who: 'member', creds: live })
    await grantActAsAs(scopeIn(w, 'member'), { integrationId: 'zed' })
    await db.transaction(async tx => {
      await kitIntegrationsUnit.hooks.onMembershipEnded(
        tx as never,
        { userId: w.people.member.id, tenantId: w.tenant.id, reason: 'removed' } as never
      )
      await unlinkUserFromTenant(tx as unknown as typeof db, w.people.member.id, w.tenant.id)
    })
    const left = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, w.tenant.id))
    expect(left.find(r => r.id === own.id)).toBeUndefined()
    expect(left.find(r => r.id === orgByMember.id)).toMatchObject({ state: 'needs_reconnect' })
    expect(
      await db
        .select()
        .from(integrationActAsConsents)
        .where(eq(integrationActAsConsents.tenantId, w.tenant.id))
    ).toHaveLength(0)
  })
})

// ---- the tools ---------------------------------------------------------------------------------

function toolCtx(w: World, who: keyof World['people'] | null): AgentToolContext {
  const userId = who ? w.people[who].id : null
  const ability = who ? scopeIn(w, who).auth.ability : null
  return {
    db: w.db as never,
    cfg: cfgZ as never,
    env: {},
    platform: {} as never,
    units: toolUnits as never,
    contracts: kit.contracts,
    scope: { tenantId: tenantOf(w), userId, groupIds: [], bypass: true },
    actor: userId
      ? personActor('runRequester', { userId, tenantId: tenantOf(w), role: 'member', groupIds: [] })
      : systemActor('fixture-zed'),
    features: ['integrations'],
    // The requester's grant, as a chat or a run hands it: tools follow the ability.
    ...(ability ? { can: (action, subject) => ability.can(action, subject) } : {}),
    ...(userId ? { requester: { userId, role: 'member', isAdmin: false, groups: [] } } : {}),
  } as AgentToolContext
}

async function build(w: World, who: keyof World['people'] | null, env = {}) {
  const tools = await integrationTools(toolCtx(w, who), env)
  const byName = (n: string) => tools.find(t => t.name === n) as Tool
  return { tools, byName }
}

describe('R1 a provider declares tools and gets the rest', () => {
  it('R1 a declared tool is namespaced, egress-answered and, when it writes, gated for approval', async () => {
    const w = await world(db)
    await connectWith(w, { owner: 'user', creds: live })
    const { tools, byName } = await build(w, 'member')
    expect(tools.map(t => t.name).sort()).toEqual(['zed_create_thing', 'zed_list_things'])
    expect(byName('zed_list_things')).toMatchObject({
      egress: true,
      egressAccepted: 'the organisation connected Zed',
    })
    expect(byName('zed_list_things').requiresApproval).toBeUndefined()
    expect(byName('zed_create_thing')).toMatchObject({ sideEffects: true, requiresApproval: true })
  })

  it('R1 an integration the organisation has not turned on, or a tenant without the flag, offers no tool', async () => {
    const w = await world(db)
    expect((await build(w, 'member')).tools).toEqual([])
    await turnOn(w, 'zed')
    expect((await build(w, 'member')).tools.length).toBe(2)
    const off = await integrationTools({ ...toolCtx(w, 'member'), features: [] })
    expect(off).toEqual([])
  })

  it('R1 answers not_connected with a hint, without running the handler, when nobody may act', async () => {
    const w = await world(db)
    await turnOn(w, 'mine')
    const vendor = fakeVendor(() => json({}))
    const { byName } = await build(w, 'member', { fetch: vendor.fetch })
    const result = JSON.parse(
      await (byName('mine_notes').handler as (i: unknown) => Promise<string>)({})
    )
    expect(result).toMatchObject({ error: 'not_connected' })
    expect(result.hint).toContain('their own Mine account')
    expect(vendor.calls).toHaveLength(0)
  })

  it('R1 a not_connected answer makes the Connect card in its unit’s namespace, and nothing else does', async () => {
    const w = await world(db)
    await turnOn(w, 'mine')
    const { byName } = await build(w, 'member')
    const tool = byName('mine_notes')
    const cards = tool.cards?.(JSON.stringify({ error: 'not_connected', hint: 'x' }), {}) ?? []
    expect(cards).toHaveLength(1)
    const card = cards[0] as { name: string; value: unknown }
    expect(card.value).toEqual({ integrationId: 'mine' })
    expect(card.name.endsWith('.connect-integration')).toBe(true)
    expect(unitChatCardProblem(card.name.split('.')[0] as string, card.name)).toBeNull()
    expect(tool.cards?.(JSON.stringify({ things: [] }), {})).toEqual([])
    expect(tool.cards?.('not json, says not_connected', {})).toEqual([])
  })
})

describe('R3 who it ran as is always captured', () => {
  it('R3 a run’s call is on the audit row (integration, connection, owner, acting as) and on the span, and tool.end', async () => {
    const w = await world(db)
    const own = await connectWith(w, { owner: 'user', who: 'member', creds: live })
    const vendor = fakeVendor(() => json({}))
    const { tracer, spans } = recordingTracer()
    const { tools } = await build(w, 'member', { fetch: vendor.fetch, tracer })
    const runId = crypto.randomUUID()
    const [audited] = auditedTools(
      tools.filter(t => t.name === 'zed_list_things'),
      {
        db: db as never,
        tenantId: tenantOf(w),
        runId,
        agentKey: 'digest',
        domain: 'fixture-zed',
        actorUserId: w.people.member.id,
        actor: personActor('runRequester', {
          userId: w.people.member.id,
          tenantId: tenantOf(w),
          role: 'member',
          groupIds: [],
        }),
        approvals: new Map(),
        fullArgs: false,
        logger: {
          error() {},
          warn() {},
          info() {},
          debug() {},
          child() {
            return this
          },
        } as never,
      }
    ) as [Tool]
    const parent = recordingTracer()
    const root = parent.tracer.startTrace({ name: 'run' })
    const result = await withActiveSpan(
      root,
      () => audited.handler?.({}, { toolCallId: 'call-1' }) as Promise<string>
    )
    expect(JSON.parse(result)).toEqual({ status: 200, actingAs: 'person' })

    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantOf(w)), eq(auditEvents.type, 'tool.called')))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      runId,
      actorUserId: w.people.member.id,
      data: {
        tool: 'zed_list_things',
        integration: 'zed',
        connectionId: own.id,
        connectionOwner: `user:${w.people.member.id}`,
        actingAs: 'person',
        outcome: 'ok',
      },
    })
    // The outbound call's span, a child of the run's, carries the same, plus the run.
    const span = parent.spans.find(s => s.name === 'integration.fetch zed')
    expect(span?.attributes).toMatchObject({
      'rocketflare.tenant_id': tenantOf(w),
      'user.id': w.people.member.id,
      'rocketflare.run_id': runId,
      'rocketflare.integration.id': 'zed',
      'rocketflare.integration.connection_id': own.id,
      'rocketflare.integration.connection_owner': `user:${w.people.member.id}`,
      'rocketflare.integration.acting_as': 'person',
    })
    // The run's timeline event gets the same facts.
    expect(takeToolNotes('call-1')).toMatchObject({
      integration: 'zed',
      connectionId: own.id,
      actingAs: 'person',
    })
    void spans
  })

  it('R3 a system run (no requester) acts as its unit on the organisation’s connection and says so', async () => {
    const w = await world(db)
    const org = await connectWith(w, { owner: 'org', creds: live })
    const vendor = fakeVendor(() => json({}))
    const { byName } = await build(w, null, { fetch: vendor.fetch })
    const out = await byName('zed_list_things').handler?.({}, { toolCallId: 'sys-1' })
    expect(JSON.parse(out as string)).toEqual({ status: 200, actingAs: 'system:fixture-zed' })
    const [row] = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantOf(w)), eq(auditEvents.type, 'tool.called')))
    expect(row).toMatchObject({
      actorKind: 'system',
      actorUnit: 'fixture-zed',
      data: { connectionId: org.id, connectionOwner: 'org', actingAs: 'system:fixture-zed' },
    })
  })
})

describe('R4 one thread: the same row, whichever door', () => {
  it('R4 chat and MCP, which have no run, write the same tool.called row with runId null, before the call', async () => {
    const w = await world(db)
    const org = await connectWith(w, { owner: 'org', creds: live })
    await turnOn(w, 'zed', { shareOrganisationAccount: true })
    const vendor = fakeVendor(() => json({}))
    const { byName } = await build(w, 'member', { fetch: vendor.fetch })
    await byName('zed_list_things').handler?.({}, { toolCallId: 'chat-1' })
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantOf(w)), eq(auditEvents.type, 'tool.called')))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      runId: null,
      actorUserId: w.people.member.id,
      data: {
        tool: 'zed_list_things',
        toolCallId: 'chat-1',
        integration: 'zed',
        connectionId: org.id,
        connectionOwner: 'org',
        actingAs: 'person',
        sideEffects: false,
        outcome: 'ok',
      },
    })
    expect(rows[0]?.data.resultDigest).toMatch(/^sha256:/)
    // No second audit row of another type for the same call.
    expect(
      await db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.tenantId, tenantOf(w)))
    ).toHaveLength(1)
  })

  it('R4 a call whose row cannot be written does not run', async () => {
    const w = await world(db)
    await connectWith(w, { owner: 'org', creds: live })
    await turnOn(w, 'zed', { shareOrganisationAccount: true })
    const vendor = fakeVendor(() => json({}))
    const ctx = toolCtx(w, 'member')
    const broken = {
      ...ctx,
      db: new Proxy(ctx.db as object, {
        get(target, prop) {
          if (prop === 'insert') {
            return (table: unknown) => {
              if ((table as object) === auditEvents) throw new Error('audit down')
              return (target as never as { insert: (t: unknown) => unknown }).insert(table)
            }
          }
          const value = Reflect.get(target, prop)
          return typeof value === 'function' ? value.bind(target) : value
        },
      }),
    } as AgentToolContext
    const tools = await integrationTools(broken, { fetch: vendor.fetch })
    await expect(
      tools.find(t => t.name === 'zed_list_things')?.handler?.({}, { toolCallId: 'x' })
    ).rejects.toThrow('did not run')
    expect(vendor.calls).toHaveLength(0)
  })
})

describe('the audit and activity of connecting', () => {
  it('records nothing of a credential', async () => {
    const w = await world(db)
    await connectWith(w, { owner: 'org', creds: live })
    const text = JSON.stringify([
      await db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.tenantId, tenantOf(w))),
      await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.tenantId, tenantOf(w))),
    ])
    expect(text).not.toContain('access-live')
  })
})
