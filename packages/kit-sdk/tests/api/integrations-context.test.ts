// @vitest-fixture-agents
/**
 * `ctx.integrations` on the contexts a plugin or domain is handed, and `actAs` carried from an
 * event trigger through the run row into the connection a call uses:
 *
 * - R1 a plugin never builds a client: a tool, an agent run, an event handler and a job each get
 *   `ctx.integrations.client(...)`, and whose credential acts is the context's, never an argument;
 * - R3 who it ran as is captured, on the audit row and the span, through the context's client too;
 * - R4 it flows through the same place: a call a plugin's own tool makes with the context client is
 *   noted on that tool's one `tool.called` row, and an event-started run's trigger carries `actAs`
 *   on the run row and the activity row, then into the tool's resolution under the consent table.
 */
import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { activityEvents, agentRuns, auditEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AgentContext, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import { auditedTools } from '@rocketflare/kit-agents/governance/audit'
import { agentTriggerSubscribers } from '@rocketflare/kit-agents/runs/internal/triggers'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { withToolPerson } from '@rocketflare/kit-ai/tool-loop/internal/tool-person'
import { readOnlyDatabase } from '@rocketflare/kit-core/db/internal/read-only'
import type { DeliveredEvent } from '@rocketflare/kit-core/events/internal/types'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import type {
  SpanAttributes,
  SpanParams,
  TraceHandle,
  Tracer,
} from '@rocketflare/kit-core/observability/internal/tracer'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { grantActAsAs } from '@rocketflare/kit-integrations/client/acting'
import { NotConnectedError } from '@rocketflare/kit-integrations/client/errors'
import { createConnectionAs } from '@rocketflare/kit-integrations/connections'
import { apiKeyAuth, defineIntegration, oauth2Auth } from '@rocketflare/kit-integrations/define'
import { updateInstallationAs } from '@rocketflare/kit-integrations/installations'
import { putCredential } from '@rocketflare/kit-integrations/internal/credentials'
import { startConnectionAs } from '@rocketflare/kit-integrations/management'
import type { IntegrationUnit } from '@rocketflare/kit-integrations/registry'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { agentCtx, defineTool, toolCtx } from '../../src/ai'
import { backgroundMethods } from '../../src/jobs'

const KEY = 'sdk-integrations-key-sdk-integrations-key-0123456789'
const cfg = {
  ...loadConfig(createTestEnv({ FEATURES_ENABLED: 'integrations' })),
  OAUTH_ENCRYPTION_KEY: KEY,
  RENEWED_ID: 'renewed-client',
  RENEWED_SECRET: 'notasecret',
}
const db = setupTestDatabase()
const TRIGGER_EVENT = 'fixture-act-as.happened'
const original = AGENTS[FIXTURE_AGENT]

/** Two API-key integrations of this file's own: `shared` (a person or the organisation), `solo` (a person only). */
const apiKey = (id: string, ownership: 'both' | 'user') =>
  defineIntegration({
    id,
    title: id === 'solo' ? 'Solo' : 'Shared',
    description: 'A fixture.',
    hosts: [`api.${id}.example.com`],
    auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
    ownership,
  })
/** Its access token runs out, and the kit fetches the next. */
const renewed = defineIntegration({
  id: 'renewed',
  title: 'Renewed',
  description: 'A fixture.',
  hosts: ['api.renewed.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://api.renewed.example.com/authorize',
      tokenUrl: 'https://api.renewed.example.com/token',
      scopes: ['read'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'RENEWED_ID', clientSecretKey: 'RENEWED_SECRET' },
    }),
  ],
  ownership: 'both',
})
const units = [
  {
    id: 'sdk-fixture-ints',
    kind: 'plugin',
    integrations: [apiKey('shared', 'both'), apiKey('solo', 'user'), renewed],
  },
] as unknown as readonly IntegrationUnit[]
const unit = units[0] as never

interface Call {
  url: URL
  headers: Headers
}
const network = globalThis.fetch
/** A `fetch` that records each call to a vendor and answers 200. */
function fakeVendor() {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    // Under `neon` the run's own database is on the same `fetch`.
    if (!new URL(String(input)).hostname.endsWith('.example.com')) return network(input, init)
    calls.push({ url: new URL(String(input)), headers: new Headers(init?.headers) })
    return new Response('{}', { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { fetch: fetchImpl, calls }
}

interface RecordedSpan {
  name: string
  attributes: SpanAttributes
}
/** A tracer that keeps every span and its attributes. */
function recordingTracer() {
  const spans: RecordedSpan[] = []
  const handle = (): TraceHandle => ({
    id: 't',
    traceId: 't',
    spanId: String(spans.length),
    span(params: SpanParams) {
      const record: RecordedSpan = { name: params.name, attributes: { ...params.attributes } }
      spans.push(record)
      return {
        ...handle(),
        setAttributes: (more: SpanAttributes) => Object.assign(record.attributes, more),
        end: () => {},
      }
    },
    generation() {},
    toolCall() {},
    setAttributes() {},
    end() {},
  })
  const tracer: Tracer = { enabled: true, startTrace: () => handle(), flush: async () => {} }
  return { tracer, spans }
}

type Db = Parameters<typeof createTestTenant>[0]
async function world(database: Db) {
  const tenant = await createTestTenant(database)
  const admin = await createTestUser(database)
  const member = await createTestUser(database)
  const member2 = await createTestUser(database)
  await linkUserToTenant(database, admin.id, tenant.id, 'admin')
  await linkUserToTenant(database, member.id, tenant.id, 'member')
  await linkUserToTenant(database, member2.id, tenant.id, 'member')
  return { db: database, tenant, people: { admin, member, member2 } }
}
type World = Awaited<ReturnType<typeof world>>

function scopeIn(w: World, who: keyof World['people']) {
  const role = who === 'admin' ? 'admin' : 'member'
  const user = w.people[who]
  const actor = {
    kind: 'person',
    via: 'session',
    userId: user.id,
    tenantId: w.tenant.id,
    role,
    groupIds: [],
  } as const
  const auth = {
    user,
    tenantId: w.tenant.id,
    tenantUser: { role },
    tenant: w.tenant,
    session: { id: 'test-session' },
    accessRequestStatus: null,
    ability: buildAbility(
      {
        role: role as never,
        isGlobalAdmin: false,
        features: ['integrations'],
        domainRoles: {},
        actor: actor as never,
      },
      kit.units as never
    ),
    actor,
    isGlobalAdmin: false,
    features: ['integrations'],
    groups: [],
    domainRoles: {},
  } as unknown as AuthContext
  return {
    db: w.db as never,
    cfg: cfg as never,
    units,
    auth,
    defer: (fn: () => Promise<unknown>) => void fn(),
  }
}

/** An installation turned on, and a connection holding `key` for the organisation or a person. */
async function connect(
  w: World,
  integration: 'shared' | 'solo',
  owner: 'org' | 'user',
  key: string,
  who?: keyof World['people']
) {
  const person = who ?? (owner === 'org' ? 'admin' : 'member')
  await updateInstallationAs(scopeIn(w, 'admin'), integration, { enabled: true })
  const made = await startConnectionAs(scopeIn(w, person), integration, {
    method: 'api_key',
    owner,
    fields: { key },
  })
  if (made.kind !== 'connected') throw new Error('not connected')
  return made.connection
}

beforeAll(() => {
  // The units a run builds its tools and contexts from: the fixture integrations join them.
  ;(kit.units as unknown[]).push(unit)
})
afterAll(() => {
  const at = (kit.units as unknown[]).indexOf(unit)
  if (at >= 0) (kit.units as unknown[]).splice(at, 1)
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
  vi.unstubAllGlobals()
})

const personOf = (w: World, who: keyof World['people']) =>
  personActor('runRequester', {
    userId: w.people[who].id,
    tenantId: w.tenant.id,
    role: 'member',
    groupIds: [],
  })

function toolContext(
  w: World,
  who: keyof World['people'] | null,
  extra: Partial<AgentToolContext> = {}
): AgentToolContext {
  const userId = who ? w.people[who].id : null
  return {
    db: w.db as never,
    cfg: cfg as never,
    env: {},
    platform: {} as never,
    units: [...kit.units] as never,
    contracts: kit.contracts,
    scope: { tenantId: w.tenant.id, userId, groupIds: [], bypass: true },
    actor: who ? personOf(w, who) : systemActor('sdk-fixture-ints'),
    features: ['integrations'],
    ...(userId ? { requester: { userId, role: 'member', isAdmin: false, groups: [] } } : {}),
    ...extra,
  } as AgentToolContext
}

const logger = {
  error() {},
  warn() {},
  info() {},
  debug() {},
  child() {
    return this
  },
} as never

describe('R1 a plugin never builds a client: the context hands one, as the context’s own actor', () => {
  it('R1 a tool’s context resolves the requester’s own connection, else the organisation’s, and says not_connected with a hint', async () => {
    const w = await world(db)
    await connect(w, 'shared', 'org', 'org-token')
    await connect(w, 'shared', 'user', 'member-token', 'member')
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)

    const mine = await toolCtx(toolContext(w, 'member')).integrations.client({
      integration: 'shared',
    })
    expect(mine.actingAs).toBe('person')
    await mine.fetch('https://api.shared.example.com/things')
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer member-token')

    // A colleague with no connection of their own falls back to the organisation's.
    const colleague = await toolCtx(toolContext(w, 'member2')).integrations.client({
      integration: 'shared',
    })
    await colleague.fetch('https://api.shared.example.com/things')
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer org-token')

    // `mine` is a person-only integration: no fallback, a hint worded for a person, nothing called.
    await updateInstallationAs(scopeIn(w, 'admin'), 'solo', { enabled: true })
    const calls = vendor.calls.length
    const ctx = toolCtx(toolContext(w, 'member2'))
    await expect(ctx.integrations.client({ integration: 'solo' })).rejects.toBeInstanceOf(
      NotConnectedError
    )
    expect(await ctx.integrations.resolveConnection({ integration: 'solo' })).toMatchObject({
      ok: false,
      error: 'not_connected',
      hint: expect.stringContaining('their own Solo account'),
    })
    expect(vendor.calls).toHaveLength(calls)
  })

  it('R1 with the integrations flag off, ctx.integrations.client refuses and calls nothing, though the connection exists', async () => {
    const w = await world(db)
    await connect(w, 'shared', 'org', 'org-token')
    await connect(w, 'shared', 'user', 'member-token', 'member')
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)

    const off = toolCtx(toolContext(w, 'member', { features: [] }))
    await expect(off.integrations.client({ integration: 'shared' })).rejects.toBeInstanceOf(
      NotConnectedError
    )
    expect(await off.integrations.resolveConnection({ integration: 'shared' })).toMatchObject({
      ok: false,
      error: 'not_connected',
      hint: expect.stringContaining('not turned on'),
    })
    expect(vendor.calls).toHaveLength(0)

    // The same context with the flag on is served, so the refusal was the flag's.
    const on = await toolCtx(toolContext(w, 'member')).integrations.client({
      integration: 'shared',
    })
    await on.fetch('https://api.shared.example.com/things')
    expect(vendor.calls).toHaveLength(1)
  })

  it('R1 a job and an event handler have only the organisation’s connection, never a person’s, and the actor is theirs', async () => {
    const w = await world(db)
    await connect(w, 'shared', 'user', 'member-token', 'member')
    const base = {
      db: w.db,
      config: cfg,
      logger,
      env: {},
      platform: {},
      units: kit.units,
      contracts: kit.contracts,
      actor: systemActor('sdk-fixture-ints'),
    }
    const job = backgroundMethods(base as never).integrations
    // A person's token is never borrowed silently.
    await expect(
      job.client({ tenantId: w.tenant.id, integration: 'shared' })
    ).rejects.toBeInstanceOf(NotConnectedError)
    await connect(w, 'shared', 'org', 'org-token')
    const client = await job.client({ tenantId: w.tenant.id, integration: 'shared' })
    expect(client.actingAs).toBe('system:sdk-fixture-ints')
    // Another organisation's connection is not reachable by naming it.
    const other = await world(db)
    await expect(
      job.client({ tenantId: other.tenant.id, integration: 'shared' })
    ).rejects.toBeInstanceOf(NotConnectedError)
  })
})

describe('R3 who it ran as is captured on the context client’s span and the tool’s audit row', () => {
  it('R3 a tool that uses ctx.integrations says integration, connection, owner and who on its one tool.called row and on the span (R4: the same thread)', async () => {
    const w = await world(db)
    const own = await connect(w, 'shared', 'user', 'member-token', 'member')
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)
    const ctx = toolContext(w, 'member')
    // A plugin's own tool: no integration tool, just the context's client.
    const own_tool = defineTool({
      name: 'sync_things',
      description: 'Sync things',
      schema: z.object({}),
      egress: true,
      handler: async () => {
        const client = await toolCtx(ctx).integrations.client({ integration: 'shared' })
        const res = await client.fetch('https://api.shared.example.com/things')
        return JSON.stringify({ status: res.status })
      },
    })
    const runId = crypto.randomUUID()
    const [audited] = auditedTools([own_tool as Tool], {
      db: db as never,
      tenantId: w.tenant.id,
      runId,
      agentKey: 'digest',
      domain: 'sdk-fixture-ints',
      actorUserId: w.people.member.id,
      actor: personOf(w, 'member'),
      approvals: new Map(),
      fullArgs: false,
      logger,
    }) as [Tool]
    const parent = recordingTracer()
    const root = parent.tracer.startTrace({ name: 'run' })
    const out = await withActiveSpan(
      root,
      () => audited.handler?.({}, { toolCallId: 'ctx-1' }) as Promise<string>
    )
    expect(JSON.parse(out)).toEqual({ status: 200 })
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, w.tenant.id), eq(auditEvents.type, 'tool.called')))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      runId,
      data: {
        tool: 'sync_things',
        integration: 'shared',
        connectionId: own.id,
        connectionOwner: `user:${w.people.member.id}`,
        actingAs: 'person',
      },
    })
    const span = parent.spans.find(s => s.name === 'integration.fetch shared')
    expect(span?.attributes).toMatchObject({
      'rocketflare.tenant_id': w.tenant.id,
      'user.id': w.people.member.id,
      'rocketflare.run_id': runId,
      'rocketflare.integration.connection_id': own.id,
      'rocketflare.integration.acting_as': 'person',
    })
  })

  it('R3 a tool run on behalf of an actAs person says act_as:<id> on its audit row and span, under that person’s consent only', async () => {
    const w = await world(db)
    const own = await connect(w, 'shared', 'user', 'member-token', 'member')
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)
    const ctx = toolContext(w, null, {
      actAs: { userId: w.people.member.id, triggerKey: 'digest' },
    })
    const tool = defineTool({
      name: 'sync_things',
      description: 'Sync',
      schema: z.object({}),
      egress: true,
      handler: async () => {
        try {
          const client = await toolCtx(ctx).integrations.client({ integration: 'shared' })
          await client.fetch('https://api.shared.example.com/things')
          return JSON.stringify({ actingAs: client.actingAs })
        } catch (error) {
          if (error instanceof NotConnectedError) return JSON.stringify({ error: 'not_connected' })
          throw error
        }
      },
    })
    const run = async (callId: string) => {
      const [audited] = auditedTools([tool as Tool], {
        db: db as never,
        tenantId: w.tenant.id,
        runId: crypto.randomUUID(),
        agentKey: 'digest',
        domain: 'sdk-fixture-ints',
        actorUserId: null,
        actor: systemActor('sdk-fixture-ints'),
        approvals: new Map(),
        fullArgs: false,
        logger,
      }) as [Tool]
      const parent = recordingTracer()
      const root = parent.tracer.startTrace({ name: 'run' })
      const out = await withActiveSpan(
        root,
        () => audited.handler?.({}, { toolCallId: callId }) as Promise<string>
      )
      return { out: JSON.parse(out), spans: parent.spans }
    }

    // Without the person's consent the call is refused before any request, whatever they hold.
    const refused = await run('no-consent')
    expect(refused.out).toEqual({ error: 'not_connected' })
    expect(vendor.calls).toHaveLength(0)

    await grantActAsAs(scopeIn(w, 'member'), { integrationId: 'shared', triggerKey: 'digest' })
    const allowed = await run('consent')
    expect(allowed.out).toEqual({ actingAs: `act_as:${w.people.member.id}` })
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer member-token')
    const span = allowed.spans.find(s => s.name === 'integration.fetch shared')
    expect(span?.attributes).toMatchObject({
      'user.id': w.people.member.id,
      'rocketflare.integration.connection_id': own.id,
      'rocketflare.integration.acting_as': `act_as:${w.people.member.id}`,
    })
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, w.tenant.id), eq(auditEvents.type, 'tool.called')))
    expect(rows.map(r => (r.data as { actingAs: unknown }).actingAs).sort()).toEqual([
      `act_as:${w.people.member.id}`,
      null,
    ])
  })
})

describe('R4 an event-started run carries actAs from the trigger to the connection a call uses', () => {
  const event = (tenantId: string, userId: string): DeliveredEvent =>
    ({
      id: crypto.randomUUID(),
      tenantId,
      name: TRIGGER_EVENT,
      payload: { userId },
    }) as never

  /** Install the agent: triggered by the event, naming the payload's person (or nobody). */
  function defineAgent(actAs: boolean) {
    AGENTS[FIXTURE_AGENT] = {
      meta: {
        ...original.meta,
        inputSchema: z.any(),
        outputSchema: z.any(),
        exclusive: false,
      },
      run: async (ctx: AgentContext) => {
        const c = agentCtx(ctx)
        try {
          const client = await c.integrations.client({ integration: 'shared' })
          const res = await client.fetch('https://api.shared.example.com/things')
          return { actingAs: client.actingAs, status: res.status, actAs: ctx.actAs ?? null }
        } catch (error) {
          if (error instanceof NotConnectedError) return { error: 'not_connected' }
          throw error
        }
      },
      triggers: [
        {
          event: TRIGGER_EVENT as never,
          input: () => ({ text: 'go' }),
          ...(actAs && { actAs: (p: unknown) => (p as { userId: string }).userId }),
        },
      ],
    } as AnyAgentDefinition
  }

  async function deliverAndRun(w: World, personId: string) {
    const env = createTestEnv({ OAUTH_ENCRYPTION_KEY: KEY, FEATURES_ENABLED: 'integrations' })
    const subscriber = agentTriggerSubscribers(agentDirectory).find(
      s => s.id === `trigger:${FIXTURE_AGENT}:0`
    )
    await subscriber?.deliver(event(w.tenant.id, personId), {
      db,
      config: loadConfig(env),
      logger,
      platform: testPlatform(env),
      units: testHost.units,
      contracts: testHost.contracts,
      actor: systemActor('kit:agents'),
    } as never)
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.tenantId, w.tenant.id), eq(agentRuns.agentKey, FIXTURE_AGENT)))
    const { step } = createFakeWorkflowStep()
    class Workflow extends createAgentRunWorkflow(kit) {}
    const outcome = await new Workflow(createExecutionContext(), env).run(
      {
        payload: { runId: run?.id ?? '', tenantId: w.tenant.id },
        timestamp: new Date(),
        instanceId: run?.id ?? '',
        workflowName: 'w',
      },
      step as never
    )
    const [after] = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, run?.id ?? ''))
    return { run: after, outcome }
  }

  it('R4 with consent the run acts as that person on their own connection, and the run and activity rows say so', async () => {
    const w = await world(db)
    await connect(w, 'shared', 'org', 'org-token')
    await connect(w, 'shared', 'user', 'member-token', 'member')
    await grantActAsAs(scopeIn(w, 'member'), { integrationId: 'shared', triggerKey: FIXTURE_AGENT })
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)
    defineAgent(true)
    const { run, outcome } = await deliverAndRun(w, w.people.member.id)
    expect(outcome.status).toBe('succeeded')
    // Not a requester: the run is a system run that acts as the person under their consent.
    expect(run).toMatchObject({ requestedByUserId: null, actAsUserId: w.people.member.id })
    expect(run?.output).toEqual({
      actingAs: `act_as:${w.people.member.id}`,
      status: 200,
      actAs: { userId: w.people.member.id, triggerKey: FIXTURE_AGENT },
    })
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer member-token')
    const [activity] = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'agent_run.requested')
        )
      )
    expect(activity?.metadata).toMatchObject({ via: 'event', actAs: w.people.member.id })
  })

  it('R4 without consent the call answers not_connected, and nothing is sent, though the person holds a connection', async () => {
    const w = await world(db)
    await connect(w, 'shared', 'org', 'org-token')
    await connect(w, 'shared', 'user', 'member-token', 'member')
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)
    defineAgent(true)
    const { run } = await deliverAndRun(w, w.people.member.id)
    expect(run?.actAsUserId).toBe(w.people.member.id)
    expect(run?.output).toEqual({ error: 'not_connected' })
    expect(vendor.calls).toHaveLength(0)
  })

  it('R4 with consent but no connection of their own it falls back to the organisation’s, still saying act_as', async () => {
    const w = await world(db)
    await connect(w, 'shared', 'org', 'org-token')
    await grantActAsAs(scopeIn(w, 'member'), { integrationId: 'shared', triggerKey: '*' })
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)
    defineAgent(true)
    const { run } = await deliverAndRun(w, w.people.member.id)
    expect(run?.output).toMatchObject({ actingAs: `act_as:${w.people.member.id}`, status: 200 })
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer org-token')
  })

  it('R4 a trigger that names nobody is the unit acting on the organisation’s connection, never a person’s', async () => {
    const w = await world(db)
    await connect(w, 'shared', 'org', 'org-token')
    await connect(w, 'shared', 'user', 'member-token', 'member')
    await grantActAsAs(scopeIn(w, 'member'), { integrationId: 'shared' })
    const vendor = fakeVendor()
    vi.stubGlobal('fetch', vendor.fetch)
    defineAgent(false)
    const { run } = await deliverAndRun(w, w.people.member.id)
    expect(run?.actAsUserId).toBeNull()
    expect(run?.output).toMatchObject({ actingAs: expect.stringMatching(/^system:/), actAs: null })
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer org-token')
  })
})

describe('while an approval card is made (`Tool.approvalCard`)', () => {
  it('reads through a connection, its token refreshed and kept, and sends nothing else', async () => {
    const w = await world(db)
    await updateInstallationAs(scopeIn(w, 'admin'), 'renewed', { enabled: true })
    const { id: connectionId } = await createConnectionAs(scopeIn(w, 'admin'), {
      integrationId: 'renewed',
      owner: 'org',
      label: 'Renewed',
    })
    const past = new Date(Date.now() - 1000)
    for (const credential of [
      { name: 'access', value: 'stale-fake', expiresAt: past },
      { name: 'refresh', value: 'refresh-fake' },
      { name: 'grant', value: 'auth_code' },
    ]) {
      await putCredential(
        w.db as never,
        cfg as never,
        { tenantId: w.tenant.id, connectionId },
        credential
      )
    }
    const sent: string[] = []
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const { pathname } = new URL(String(input))
      sent.push(`${init?.method ?? 'GET'} ${pathname}`)
      return pathname === '/token'
        ? Response.json({ access_token: 'next-fake', token_type: 'bearer', expires_in: 3600 })
        : Response.json({ bearer: new Headers(init?.headers).get('authorization') })
    })

    const auth = scopeIn(w, 'member').auth
    const reading = withToolPerson(
      toolContext(w, 'member', { db: readOnlyDatabase(w.db as never) }),
      {
        auth,
        platform: {} as never,
        logger,
        tracer: recordingTracer().tracer,
        defer: () => {},
        readOnly: true,
        records: w.db,
      }
    )
    const { integrations } = toolCtx(reading)
    const client = await integrations.client({ integration: 'renewed' })
    const url = 'https://api.renewed.example.com/things'
    expect(await (await client.fetch(url)).json()).toEqual({ bearer: 'Bearer next-fake' })
    expect(sent).toEqual(['POST /token', 'GET /things'])
    expect((await client.credentials()).access).toBe('next-fake')

    const refused = { code: 'read_only_connection' }
    for (const method of ['POST', 'put', 'DELETE']) {
      await expect(client.fetch(url, { method })).rejects.toMatchObject(refused)
      const viaSdk = client.sdk(({ fetch: send }) => send(url, { method }))
      await expect(viaSdk).rejects.toMatchObject(refused)
    }
    await expect(integrations.mcp('renewed').callTool('write')).rejects.toMatchObject(refused)
    expect(sent).toHaveLength(2)
  })
})
