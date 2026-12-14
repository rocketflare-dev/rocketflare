/**
 * The relay (#389) on Cloudflare: the gate of `POST /__internal/dispatch` (`withInternalDispatch`,
 * the Worker's `fetch` as `worker.ts` exports it) and the relay's client (`cloudflareDispatch`).
 *
 * The gate admits a request only with the secret header equal to `INTERNAL_DISPATCH_SECRET` AND the
 * relay's own host, `DISPATCH_HOST`, whether or not it carries `request.cf` (a queue consumer's
 * self-call does, #418); every refusal is answered by the app exactly as an unknown path is. An admitted
 * request runs the job or the tick here and answers its verdict. The client is `null` without the
 * `SELF` binding or the secret (the work then runs in-process), and a non-2xx answer rejects, which
 * the consumer turns into a retry.
 */

import { app } from '@kit-app/api/index'
import { loadConfig } from '@kit-app/config'
import { emailOutbox } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { writeOutboxEmail } from '@rocketflare/kit-core/email/internal/outbox'
import {
  apiPrefixes,
  isApiPath,
  workerFirstPatternsOf,
} from '@rocketflare/kit-core/http/api-prefixes'
import { processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import { buildJobEnvelope } from '@rocketflare/kit-core/jobs/internal/producer'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq, ne } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import {
  cloudflareDispatch,
  DISPATCH_HOST,
  DISPATCH_PATH,
  DISPATCH_SECRET_HEADER,
  withInternalDispatch,
} from '../../src/dispatch'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
  waitOnExecutionContext,
} from '../../src/testing/internal/bindings'

const db = setupTestDatabase()

const SECRET = 'dispatch_notasecret_0000000000000000000000000000'

/** The Worker's `fetch`, exactly as `worker.ts` exports it. */
const workerFetch = withInternalDispatch(kit, app.fetch)

function envWith(overrides: Partial<TestEnv> = {}): TestEnv {
  return createTestEnv({ INTERNAL_DISPATCH_SECRET: SECRET, ...overrides })
}

function post(
  body: unknown,
  {
    secret = SECRET as string | null,
    cf = false,
    host = DISPATCH_HOST,
    path = DISPATCH_PATH,
    method = 'POST',
  } = {}
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (secret !== null) headers[DISPATCH_SECRET_HEADER] = secret
  const request = new Request(`https://${host}${path}`, {
    method,
    headers,
    ...(method === 'POST' && { body: JSON.stringify(body) }),
  })
  if (cf) Object.defineProperty(request, 'cf', { value: { colo: 'LHR' } })
  return request
}

async function send(request: Request, env: TestEnv = envWith()) {
  const ctx = createExecutionContext()
  const res = await workerFetch(request, env, ctx)
  await waitOnExecutionContext(ctx)
  return { status: res.status, body: await res.text() }
}

/** What the app answers a path that does not exist: every refusal must look exactly like it. */
async function unknownPath(env: TestEnv = envWith()) {
  return send(post({}, { secret: null, path: '/__internal/nothing-here' }), env)
}

/** An `email.send` over its outbox row; `rows()` is the row once a send settled it. */
async function emailJob() {
  const { tenant } = await createTestTenantWithUser(db, 'owner')
  const { emailId } = await writeOutboxEmail(db, {
    to: 'relay@example.test',
    subject: 'Relay',
    html: '<p>relay</p>',
    text: 'relay',
    reason: 'relay-test',
    tenantId: tenant.id,
  })
  const envelope = buildJobEnvelope({
    type: 'email.send',
    payload: { emailId, tenantId: tenant.id },
  })
  const rows = () =>
    db
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.id, emailId), ne(emailOutbox.status, 'pending')))
  return { envelope, rows }
}

describe('POST /__internal/dispatch: the gate', () => {
  it('an unknown path answers a 404 (the reference every refusal is held to)', async () => {
    expect((await unknownPath()).status).toBe(404)
  })

  it('no secret header: answered as an unknown path, and nothing runs', async () => {
    const { envelope, rows } = await emailJob()
    const res = await send(post({ kind: 'job', envelope, attempts: 1 }, { secret: null }))
    expect(res).toEqual(await unknownPath())
    expect(await rows()).toHaveLength(0)
  })

  it('a wrong secret: answered as an unknown path, and nothing runs', async () => {
    const { envelope, rows } = await emailJob()
    for (const secret of ['wrong', `${SECRET}x`, SECRET.slice(0, -1), '']) {
      const res = await send(post({ kind: 'job', envelope, attempts: 1 }, { secret }))
      expect(res, secret).toEqual(await unknownPath())
    }
    expect(await rows()).toHaveLength(0)
  })

  it('the right secret on a routed hostname: answered as an unknown path, with or without cf', async () => {
    const { envelope, rows } = await emailJob()
    for (const cf of [true, false]) {
      const res = await send(
        post({ kind: 'job', envelope, attempts: 1 }, { cf, host: 'app.example.com' })
      )
      expect(res, `cf: ${cf}`).toEqual(await unknownPath())
    }
    expect(await rows()).toHaveLength(0)
  })

  it("admitted with cf: a queue consumer's self-call carries it, and runs", async () => {
    const { envelope, rows } = await emailJob()
    const res = await send(post({ kind: 'job', envelope, attempts: 1 }, { cf: true }))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ack: true })
    expect(await rows()).toHaveLength(1)
  })

  it('no secret configured: nothing is admitted, whatever the header', async () => {
    const env = createTestEnv()
    const { envelope, rows } = await emailJob()
    for (const secret of ['', 'undefined', SECRET]) {
      const res = await send(post({ kind: 'job', envelope, attempts: 1 }, { secret }), env)
      expect(res, secret).toEqual(await unknownPath(env))
    }
    expect(await rows()).toHaveLength(0)
  })

  it('a GET with the secret is not the route', async () => {
    const res = await send(post(null, { method: 'GET' }))
    expect(res).toEqual(await send(post(null, { method: 'GET', path: '/__internal/nothing-here' })))
  })

  it('admitted, a job runs here and its verdict is the answer', async () => {
    const { envelope, rows } = await emailJob()
    const res = await send(post({ kind: 'job', envelope, attempts: 1 }))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ack: true })
    expect(await rows()).toHaveLength(1)
  })

  it('admitted, a poison envelope answers ack', async () => {
    const res = await send(post({ kind: 'job', envelope: { type: 'nope' }, attempts: 2 }))
    expect(JSON.parse(res.body)).toEqual({ ack: true })
  })

  it('admitted, a cron tick runs here and answers its report', async () => {
    const res = await send(post({ kind: 'cron', cron: '7 7 7 7 7', scheduledTime: Date.now() }))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ tasks: 0, failed: 0 })
  })

  it('admitted, a body the relay never sends is a 400', async () => {
    for (const body of [
      { kind: 'job' },
      { kind: 'job', envelope: {}, attempts: 0 },
      { kind: 'x' },
    ]) {
      expect((await send(post(body))).status, JSON.stringify(body)).toBe(400)
    }
  })
})

describe('POST /__internal/dispatch: the routing (#418)', () => {
  // The asset router answers a POST it owns with 405 before the Worker's `fetch` runs.
  const reaches = (pattern: string, pathname: string) =>
    pattern === pathname || (pattern.endsWith('/*') && pathname.startsWith(pattern.slice(0, -1)))

  it('run_worker_first sends the route and its neighbours to the Worker', () => {
    const patterns = workerFirstPatternsOf(kit.units)
    expect(patterns.some(p => reaches(p, DISPATCH_PATH))).toBe(true)
    expect(patterns.some(p => reaches(p, '/__internal/nothing-here'))).toBe(true)
  })

  it('is not an API prefix: a refusal gets the catch-all answer, not a JSON 404 naming the path', () => {
    expect(isApiPath(apiPrefixes(kit.units), DISPATCH_PATH)).toBe(false)
  })
})

describe('cloudflareDispatch: the relay client', () => {
  it('is null without the SELF binding or without the secret: the work runs in-process', () => {
    const self = { fetch: vi.fn() } as unknown as Fetcher
    expect(cloudflareDispatch({}, { INTERNAL_DISPATCH_SECRET: SECRET })).toBeNull()
    expect(cloudflareDispatch({ SELF: self }, { INTERNAL_DISPATCH_SECRET: undefined })).toBeNull()
    expect(cloudflareDispatch({ SELF: self }, { INTERNAL_DISPATCH_SECRET: SECRET })).not.toBeNull()
    // The test env has no SELF, so the app's platform runs everything in-process.
    expect(testPlatform(envWith()).dispatch).toBeNull()
  })

  it('end to end: the consumer relays each message through SELF to the route, which runs it', async () => {
    const seen: { url: string; headers: Headers }[] = []
    const env: TestEnv = envWith()
    env.SELF = {
      fetch: async (input: RequestInfo, init?: RequestInit) => {
        const request = new Request(input, init)
        seen.push({ url: request.url, headers: request.headers })
        return workerFetch(request, env, createExecutionContext())
      },
    } as unknown as Fetcher
    const platform = kit.platform(env, loadConfig(env))
    expect(platform.dispatch).not.toBeNull()

    const { envelope, rows } = await emailJob()
    const message = {
      id: crypto.randomUUID(),
      body: envelope,
      attempts: 1,
      ack: vi.fn(),
      retry: vi.fn(),
    }
    const createDb = vi.fn()
    await processJobsBatch(
      { queue: 'rocketflare-jobs', messages: [message], ackAll: vi.fn() },
      {
        env,
        config: loadConfig(env),
        logger: loggerFor(loadConfig(env), { handler: 'queue' }),
        platform,
        units: kit.units,
        contracts: kit.contracts,
        createDb,
      }
    )
    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(await rows()).toHaveLength(1)
    // The consumer opened no handle of its own: the route did the work.
    expect(createDb).not.toHaveBeenCalled()
    expect(seen).toHaveLength(1)
    expect(new URL(seen[0]?.url ?? '').pathname).toBe(DISPATCH_PATH)
    expect(seen[0]?.headers.get(DISPATCH_SECRET_HEADER)).toBe(SECRET)
  })

  it('an answer that is not 2xx rejects, which the consumer retries', async () => {
    const self = {
      fetch: async () => new Response('Not Found', { status: 404 }),
    } as unknown as Fetcher
    const relay = cloudflareDispatch({ SELF: self }, { INTERNAL_DISPATCH_SECRET: SECRET })
    await expect(relay?.job({}, 1)).rejects.toThrow(/answered 404/)
    await expect(relay?.cron('0 4 * * *', 0)).rejects.toThrow(/answered 404/)
  })
})
