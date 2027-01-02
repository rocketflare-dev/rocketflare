// @vitest-isolate
// Mocks the server plugin barrel to install a fixture unit, so it needs its own module registry.
/**
 * `ctx.ai.structured` — a unit's one-shot structured model call — on all three contexts that
 * carry it: a route's (`makeRequestCtx`, and the real mount through `request`), a job's
 * (`makeJobCtx`) and an event handler's (`eventCtx`). Real chain, budgets, ledger and tracer on
 * the test database; the model is scripted (`scriptPlatformChat` through the real Workers AI
 * adapter, or `scriptChatClient` in place of the resolver).
 *
 * Pinned, the refusals and failures on a route alone: the answer parsed by the schema · a reply
 * failing it twice throws `StructuredOutputError`, each request still ledgered · one `ai_usage` row
 * per request, the unit's `domain`, the actor's person, `unit_call` · the unit's daily cap and the
 * organisation's agent cap refuse before any call (429 `ai_budget_exceeded`), a unit call's spend counting
 * toward the latter · the span is a child of the active span, else a root of its own trace in the
 * tenant · `privacy: 'strict'` keeps the prompt and the answer out of the sinks and refuses
 * Workers AI · zero key is 503 `ai_not_configured` · a prompt that is not the unit's, a foreign
 * feature label, a unit turned off, another organisation's person are refused before any call ·
 * the gates' reads start together: two round trips before the call (counted, not timed).
 */

import { aiUsage, budgetOverrides, domainSettings, tenants } from '@kit-app/db/schema'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import { tenantAgentSpendToday } from '@rocketflare/kit-ai/spend/usage'
import { withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import type { RecordedSpan } from '@rocketflare/kit-core/observability/internal/recorder'
import { tracerFor } from '@rocketflare/kit-core/observability/internal/tracing'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { AiError, type AiErrorCode, isRetryableAiError, unitAi } from '@rocketflare/kit-sdk/ai'
import { eventCtx } from '@rocketflare/kit-sdk/emit'
import {
  FakeChatClient,
  AiError as FixtureAiError,
  scriptChatClient,
} from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestEnv,
  createTestSession,
  createTestTenantWithUser,
  request,
  scriptPlatformChat,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx, makeRequestCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

const UNIT = 'ai-fixture'
const PROMPT = 'ai-fixture-classify'

vi.mock('@kit-app/plugins/server', async importOriginal => {
  const actual = await importOriginal<typeof import('@kit-app/plugins/server')>()
  const { z } = await import('zod')
  const api = {
    ...(await import('@rocketflare/kit-sdk/http')),
    ...(await import('@rocketflare/kit-sdk/chat')),
    ...(await import('@rocketflare/kit-sdk/ai')),
    ...(await import('@rocketflare/kit-sdk/db')),
  }
  const router = api.createRouter()
  router.post('/classify', async c => {
    const ctx = api.requestCtx(c)
    const body = (await c.req.json()) as { text: string }
    const answer = await ctx.ai.structured({
      promptKey: 'ai-fixture-classify',
      feature: 'ai-fixture:classify',
      input: body.text,
      schema: z.object({ label: z.enum(['spam', 'ham']) }),
    })
    return c.json(answer)
  })
  const fixture = {
    shared: { id: 'ai-fixture', label: 'AI fixture', promptKeys: ['ai-fixture-classify'] },
    prompts: {
      'ai-fixture-classify': {
        key: 'ai-fixture-classify',
        title: 'Classify',
        description: 'Fixture prompt',
        variables: ['appName', 'kind'],
        defaultText: 'Classify the {{kind}} for {{appName}}.',
      },
    },
    mounts: [['/api/ai-fixture', router]],
  }
  const plugins = [...actual.serverPlugins, fixture]
  return { ...actual, SERVER_PLUGINS: plugins, serverPlugins: plugins }
})

const db = setupTestDatabase()

// `scriptChatClient` holds for the rest of the file: the strict case sets it, every other case runs
// the real resolver.
afterEach(() => overrideResolveChatForTests(null))

const schema = z.object({ label: z.enum(['spam', 'ham']) })
const call = (extra: Record<string, unknown> = {}) => ({
  promptKey: PROMPT,
  feature: `${UNIT}:classify`,
  input: 'SECRET-INPUT-42 buy now',
  vars: { kind: 'email' },
  schema,
  ...extra,
})
const answers = (label: unknown) => [
  { toolCalls: [{ id: 'c1', name: 'submit_answer', input: { label } }] },
]

/** A tracer with capture ON, whose app sink records every span. */
function recording() {
  const spans: RecordedSpan[] = []
  const cfg = {
    APP_ENV: 'development',
    APP_URL: 'http://localhost:3001',
    APP_NAME: 'Test',
    RELEASE_VERSION: 'dev',
    LANGFUSE_BASE_URL: 'https://cloud.langfuse.com',
    OBSERVABILITY_PRESET: 'generic',
    OBSERVABILITY_CAPTURE_CONTENT: true,
  } as never
  const tracer = tracerFor(cfg, {
    telemetry: { spanSink: () => async batch => void spans.push(...batch) },
    origin: { kind: 'job' },
  })
  return { tracer, spans }
}

type Ctx = 'route' | 'job' | 'event'

async function setup(envVars: Record<string, string | undefined> = {}) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const env = createTestEnv(envVars)
  const { tracer, spans } = recording()
  const actor = personActor('session', {
    userId: user.id,
    tenantId: tenant.id,
    role: 'member',
    groupIds: [],
  })
  const contexts = {
    route: () =>
      makeRequestCtx({ db, env, tenantId: tenant.id, userId: user.id, unitId: UNIT, tracer }).ai
        .structured,
    job: () => {
      const job = makeJobCtx({ db, env, unit: UNIT, tracer })
      return (<S extends z.ZodType>(o: Parameters<typeof job.ai.structured<S>>[0]) =>
        job.ai.structured({ ...o, tenantId: tenant.id })) as unknown as ReturnType<
        typeof contexts.route
      >
    },
    event: () => {
      const job = makeJobCtx({ db, env, unit: UNIT })
      return eventCtx({
        db,
        env,
        config: job.config,
        logger: job.logger as never,
        platform: job.platform,
        units: job.units,
        contracts: job.contracts,
        actor,
        tracer,
        event: { name: 'kit.test', tenantId: tenant.id, payload: {} } as never,
      }).ai.structured
    },
  }
  return { user, tenant, env, spans, tracer, contexts }
}

const usageOf = (tenantId: string) =>
  db.select().from(aiUsage).where(eq(aiUsage.tenantId, tenantId))

describe.each<Ctx>(['route', 'job', 'event'])('ctx.ai.structured on a %s', kind => {
  it('answers the parsed object, ledgered to the unit and the organisation as a unit call', async () => {
    const s = await setup()
    const calls = scriptPlatformChat(s.env, answers('spam'))
    const structured = s.contexts[kind]()
    await expect(structured(call())).resolves.toEqual({ label: 'spam' })
    expect(calls).toHaveLength(1)
    // The unit's prompt, rendered with the call's vars, is the system prompt.
    expect(JSON.stringify(calls[0]?.messages)).toContain('Classify the email for')
    const rows = await usageOf(s.tenant.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      domain: UNIT,
      feature: `${UNIT}:classify`,
      unitCall: true,
      agentRunId: null,
      provider: 'workers_ai',
      // A person on a route and an event delivered for one; a job acts as its unit.
      userId: kind === 'job' ? null : s.user.id,
    })
  })

  it("the unit's daily cap refuses before any call", async () => {
    const s = await setup()
    const calls = scriptPlatformChat(s.env, answers('ham'))
    await db.insert(budgetOverrides).values({
      tenantId: s.tenant.id,
      scope: 'domain',
      key: UNIT,
      dailyCostMicrocents: 1,
    })
    await db.insert(aiUsage).values({
      tenantId: s.tenant.id,
      feature: `${UNIT}:classify`,
      provider: 'anthropic',
      model: 'm',
      domain: UNIT,
      unitCall: true,
      costMicrocents: 5,
    })
    await expect(s.contexts[kind]()(call())).rejects.toMatchObject({
      statusCode: 429,
      code: 'ai_budget_exceeded',
    })
    expect(calls).toHaveLength(0)
  })

  it("a unit call's spend counts toward the organisation's agent cap", async () => {
    const s = await setup({ AGENT_TENANT_DAILY_COST_USD: '0.0001' })
    const calls = scriptPlatformChat(s.env, answers('ham'))
    await db.insert(aiUsage).values({
      tenantId: s.tenant.id,
      feature: 'other:x',
      provider: 'anthropic',
      model: 'm',
      domain: 'other',
      unitCall: true,
      costMicrocents: 1_000_000,
    })
    await expect(s.contexts[kind]()(call())).rejects.toMatchObject({
      statusCode: 429,
      code: 'ai_budget_exceeded',
    })
    expect(calls).toHaveLength(0)
  })

  it('the span is a root of its own trace in the organisation, or a child of the active span', async () => {
    const s = await setup()
    scriptPlatformChat(s.env, [...answers('ham'), ...answers('ham')])
    const structured = s.contexts[kind]()
    await structured(call())
    const parent = s.tracer.startTrace({ name: 'handler', spanName: 'handler' })
    await withActiveSpan(parent, () => structured(call()))
    parent.end()
    await s.tracer.flush()

    const own = s.spans.filter(x => x.name === `structured ${UNIT}:classify`)
    expect(own).toHaveLength(2)
    const [alone, nested] = own
    expect(alone).toMatchObject({ root: true, tenantId: s.tenant.id })
    const root = s.spans.find(x => x.name === 'handler')
    expect(nested).toMatchObject({
      root: false,
      traceId: root?.traceId,
      parentSpanId: root?.spanId,
    })
    expect(nested?.attributes).toMatchObject({ 'rocketflare.domain': UNIT })
    // The model call is a generation under the structured span.
    const llm = s.spans.filter(x => x.kind === 'llm')
    expect(llm.map(x => x.parentSpanId).sort()).toEqual(own.map(x => x.spanId).sort())
    expect(JSON.stringify(alone?.content)).toContain('SECRET-INPUT-42')
  })

  it('strict: the prompt and the answer reach no sink, and Workers AI is refused', async () => {
    const s = await setup()
    const calls = scriptPlatformChat(s.env, answers('ham'))
    await expect(s.contexts[kind]()(call({ privacy: 'strict' }))).rejects.toMatchObject({
      statusCode: 503,
      code: 'ai_not_configured',
      details: { reason: 'strict_privacy' },
    })
    expect(calls).toHaveLength(0)

    const client = new FakeChatClient([
      { toolUses: [{ name: 'submit_answer', input: { label: 'ham' } }] },
    ])
    scriptChatClient(() => client)
    await expect(s.contexts[kind]()(call({ privacy: 'strict' }))).resolves.toEqual({ label: 'ham' })
    expect(client.calls[0]?.privacy).toBe('strict')
    await s.tracer.flush()
    const text = JSON.stringify(s.spans)
    expect(s.spans.length).toBeGreaterThan(0)
    expect(text).not.toContain('SECRET-INPUT-42')
    expect(text).not.toContain('Classify the email')
    expect(s.spans.every(x => x.content === null)).toBe(true)
  })
})

// One function answers all three contexts, so a refusal that reads neither the actor nor the tracer is
// asked of a route alone.
describe('ctx.ai.structured: refusals and failures', () => {
  it('a reply failing the schema twice throws StructuredOutputError, each request ledgered', async () => {
    const s = await setup()
    scriptPlatformChat(s.env, [...answers('maybe'), ...answers('maybe')])
    const err = await s.contexts
      .route()(call())
      .catch(e => e)
    expect(err?.name).toBe('StructuredOutputError')
    expect(await usageOf(s.tenant.id)).toHaveLength(2)
  })

  it('a provider failure throws the AiError a unit tells apart from a bad answer', async () => {
    const s = await setup()
    for (const [code, retry] of [
      ['rate_limit', true],
      ['unavailable', true],
      ['auth', false],
    ] as const) {
      scriptChatClient(
        () =>
          new FakeChatClient([{ error: new FixtureAiError(code, 'anthropic_compatible', 'down') }])
      )
      const err = await s.contexts
        .route()(call())
        .catch(e => e)
      expect(err).toBeInstanceOf(AiError)
      expect((err as AiError).code satisfies AiErrorCode).toBe(code)
      expect(isRetryableAiError(err)).toBe(retry)
    }
    expect(isRetryableAiError(new Error('not a provider'))).toBe(false)
  })

  it('requireConfigured refuses the platform model; a suspended organisation is refused', async () => {
    const s = await setup()
    const calls = scriptPlatformChat(s.env, answers('ham'))
    await expect(s.contexts.route()(call({ requireConfigured: true }))).rejects.toMatchObject({
      statusCode: 503,
      details: { reason: 'require_configured' },
    })
    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, s.tenant.id))
    await expect(s.contexts.route()(call())).rejects.toMatchObject({
      statusCode: 403,
      code: 'tenant_suspended',
    })
    expect(calls).toHaveLength(0)
  })

  it('no provider at all is the zero-key 503', async () => {
    const s = await setup({ AI: undefined })
    await expect(s.contexts.route()(call())).rejects.toMatchObject({
      statusCode: 503,
      code: 'ai_not_configured',
    })
    expect(await usageOf(s.tenant.id)).toHaveLength(0)
  })

  it('refuses a prompt no unit owns, a foreign feature, and a unit turned off — before any call', async () => {
    const s = await setup()
    const calls = scriptPlatformChat(s.env, answers('ham'))
    const structured = s.contexts.route()
    await expect(structured(call({ promptKey: 'chat' }))).rejects.toThrow(/not registered/)
    await expect(structured(call({ feature: 'guide:ask' }))).rejects.toThrow(/must be/)
    await db.insert(domainSettings).values({ tenantId: s.tenant.id, domain: UNIT, enabled: false })
    await expect(structured(call())).rejects.toMatchObject({
      statusCode: 404,
      code: 'domain_unavailable',
    })
    expect(calls).toHaveLength(0)
  })
})

describe('ctx.ai.structured: who and where', () => {
  it("the organisation's agent spend counts unit calls, never chat or streamChat rows (runs: domain-budgets)", async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const row = { tenantId: tenant.id, provider: 'anthropic' as const, model: 'm' }
    await db.insert(aiUsage).values([
      { ...row, feature: 'chat', costMicrocents: 1 },
      { ...row, feature: `${UNIT}:ask`, domain: UNIT, costMicrocents: 10 },
      { ...row, feature: `${UNIT}:classify`, domain: UNIT, unitCall: true, costMicrocents: 100 },
    ])
    await expect(tenantAgentSpendToday(db, tenant.id)).resolves.toBe(100)
  })

  it("a route answers only its own unit's prompts", async () => {
    const s = await setup()
    const ctx = makeRequestCtx({ db, env: s.env, tenantId: s.tenant.id, unitId: 'example-feature' })
    await expect(ctx.ai.structured(call())).rejects.toThrow(
      /ai-fixture unit's, not the example-feature/
    )
  })

  it('an event delivered for a person of another organisation is refused', async () => {
    const s = await setup()
    const other = await createTestTenantWithUser(db, 'member')
    const calls = scriptPlatformChat(s.env, answers('ham'))
    const job = makeJobCtx({ db, env: s.env, unit: UNIT })
    const structured = eventCtx({
      db,
      env: s.env,
      config: job.config,
      logger: job.logger as never,
      platform: job.platform,
      units: job.units,
      contracts: job.contracts,
      actor: personActor('session', {
        userId: other.user.id,
        tenantId: other.tenant.id,
        role: 'member',
        groupIds: [],
      }),
      event: { name: 'kit.test', tenantId: s.tenant.id, payload: {} } as never,
    }).ai.structured
    await expect(structured(call())).rejects.toMatchObject({ statusCode: 403 })
    expect(calls).toHaveLength(0)
  })

  it('through the real mount: the signed-in person, ledgered to the unit', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const env = createTestEnv()
    scriptPlatformChat(env, answers('spam'))
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request(
      '/api/ai-fixture/classify',
      { method: 'POST', headers: cookie },
      { env, json: { text: 'buy now' } }
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ label: 'spam' })
    const [row] = await db
      .select()
      .from(aiUsage)
      .where(and(eq(aiUsage.tenantId, tenant.id), eq(aiUsage.domain, UNIT)))
    expect(row).toMatchObject({ userId: user.id, unitCall: true })
  })
})

describe('ctx.ai.structured with images', () => {
  /** A 1×1 PNG: a receipt photo, only smaller. */
  const PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const receipt = { type: 'image' as const, mediaType: 'image/png' as const, data: PNG }

  it('the model reads the input, then the images; the trace keeps their type and size only', async () => {
    const s = await setup()
    const client = new FakeChatClient([
      { toolUses: [{ name: 'submit_answer', input: { label: 'ham' } }] },
    ])
    scriptChatClient(() => client)
    await expect(s.contexts.route()(call({ images: [receipt] }))).resolves.toEqual({
      label: 'ham',
    })
    expect(client.calls[0]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'SECRET-INPUT-42 buy now' }, receipt] },
    ])
    await s.tracer.flush()
    const text = JSON.stringify(s.spans)
    expect(text).not.toContain(PNG.slice(0, 24))
    expect(text).toContain('"mediaType":"image/png","bytes":70')
    expect(s.spans.find(x => x.name === `structured ${UNIT}:classify`)?.attributes).toMatchObject({
      'rocketflare.images': 1,
    })
  })

  it('a model that reads no image, or a bad image, is a 400 before any call or ledger row', async () => {
    const s = await setup()
    // The platform's Workers AI chat model reads no image.
    const calls = scriptPlatformChat(s.env, answers('ham'))
    await expect(s.contexts.route()(call({ images: [receipt] }))).rejects.toMatchObject({
      statusCode: 400,
      code: 'validation_failed',
      details: [{ path: ['images'], code: 'model' }],
    })
    await expect(
      s.contexts.route()(
        call({ images: [{ type: 'image', url: 'https://169.254.169.254/latest/meta-data' }] })
      )
    ).rejects.toMatchObject({ statusCode: 400, details: [{ code: 'url' }] })
    expect(calls).toHaveLength(0)
    expect(await usageOf(s.tenant.id)).toHaveLength(0)
  })
})

describe('ctx.ai.structured: its reads before the call', () => {
  it('starts every gate’s read together, judged in order after (counted, not timed)', async () => {
    const s = await setup()
    scriptPlatformChat(s.env, answers('ham'))
    const { loadConfig } = await import('@kit-app/config')
    const { registeredSchema } = await import('@kit-app/db/registered-schema')
    const { cloudflareDatabase } = await import('@rocketflare/kit-platform-cloudflare/database')
    const { roundTrips, statementRecorder } = await import(
      '@rocketflare/kit-testkit/fixtures/statements'
    )
    const { instrument, timeline } = statementRecorder()
    const handle = cloudflareDatabase(s.env, loadConfig(s.env), registeredSchema, { instrument })
    try {
      // The route's call (`unitAi`, what `requestCtx(c).ai` is), on the recorded client.
      const job = makeJobCtx({ db, env: s.env, unit: UNIT })
      const { structured } = unitAi(
        {
          db: handle.db as typeof db,
          config: job.config,
          platform: job.platform,
          units: job.units,
          tracer: s.tracer,
          actor: personActor('session', {
            userId: s.user.id,
            tenantId: s.tenant.id,
            role: 'member',
            groupIds: [],
          }),
          unitId: UNIT,
        },
        s.tenant.id
      )
      await expect(structured(call())).resolves.toEqual({ label: 'ham' })
    } finally {
      await handle.close()
    }
    const firstWrite = timeline.findIndex(t => /^(insert|update|delete)/i.test(t.text))
    // The organisation, the unit's settings, its cap, the model; then the prompt (it shows the
    // organisation's name).
    expect(roundTrips(timeline.slice(0, firstWrite))).toBe(2)
  })
})
