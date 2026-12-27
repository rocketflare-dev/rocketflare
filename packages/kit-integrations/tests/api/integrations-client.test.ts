/**
 * The client (`client.ts`, `tokens.ts`), against a fake vendor and the real database:
 *
 * - host pinning, and the credential never following a redirect to another host;
 * - single-flight refresh by claim row under concurrency; `invalid_grant` → `needs_reconnect`;
 * - one refresh and retry on a 401; a 429's `Retry-After` within a cap; timeouts; size caps;
 * - no secret in an error, a log line or a response;
 * - R3: every call's span says whom it ran as.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { retryAfterMs } from '../../src/client/client'
import { IntegrationError } from '../../src/client/errors'
import { fakeVendor, json, recordingTracer, tokens } from './integrations-vendor'
import { clientFor, connectWith, rowOf, world } from './integrations-world'

const db = setupTestDatabase()
const future = () => new Date(Date.now() + 3600_000)
const past = () => new Date(Date.now() - 3600_000)

/** A connection with a live access token, a refresh token and a grant, for a fresh organisation. */
async function fresh(access = 'access-live-1', expiresAt: Date = future()) {
  const world1 = await world(db)
  const row = await connectWith(world1, {
    owner: 'org',
    creds: [
      { name: 'access', value: access, expiresAt },
      { name: 'refresh', value: 'refresh-secret-1' },
      { name: 'grant', value: 'auth_code' },
    ],
  })
  return { w: world1, row }
}

describe('host pinning', () => {
  it('refuses a host that is not in hosts, and sends nothing', async () => {
    const { w: x, row } = await fresh()
    const vendor = fakeVendor(() => json({}))
    const client = clientFor(x, row, { fetch: vendor.fetch })
    for (const url of [
      'https://evil.example.com/things',
      'https://api.zed.example.com.evil.net/things',
      'https://evil.api.zed.example.com/things',
      'http://api.zed.example.com/things',
      'https://api.zed.example.com:8443/things',
      'https://user:pw@api.zed.example.com/things',
      '/relative',
    ]) {
      await expect(client.fetch(url)).rejects.toMatchObject({ code: 'host_not_allowed' })
    }
    expect(vendor.calls).toHaveLength(0)
    await client.fetch('https://api.zed.example.com/things')
    expect(vendor.calls).toHaveLength(1)
    expect(vendor.calls[0]?.headers.get('authorization')).toBe('Bearer access-live-1')
  })

  it('drops Authorization on a cross-host redirect and keeps it on the same host', async () => {
    const { w: x, row } = await fresh()
    const vendor = fakeVendor(call => {
      if (call.url.pathname === '/same') {
        return new Response(null, { status: 302, headers: { location: '/landed' } })
      }
      if (call.url.pathname === '/away') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.example.org/file?sig=1' },
        })
      }
      if (call.url.pathname === '/private') {
        return new Response(null, { status: 302, headers: { location: 'https://192.168.0.5/x' } })
      }
      if (call.url.pathname === '/plain') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://cdn.example.org/x' },
        })
      }
      return json({ ok: true })
    })
    const client = clientFor(x, row, { fetch: vendor.fetch })
    await client.fetch('https://api.zed.example.com/same', { headers: { cookie: 'a=b' } })
    expect(vendor.calls.map(c => c.url.pathname)).toEqual(['/same', '/landed'])
    expect(vendor.calls[1]?.headers.get('authorization')).toBe('Bearer access-live-1')

    vendor.calls.length = 0
    const res = await client.fetch('https://api.zed.example.com/away', {
      headers: { cookie: 'a=b' },
    })
    expect(res.status).toBe(200)
    expect(vendor.calls.map(c => c.url.host)).toEqual(['api.zed.example.com', 'cdn.example.org'])
    expect(vendor.calls[0]?.headers.get('authorization')).toBe('Bearer access-live-1')
    expect(vendor.calls[1]?.headers.get('authorization')).toBeNull()
    expect(vendor.calls[1]?.headers.get('cookie')).toBeNull()

    await expect(client.fetch('https://api.zed.example.com/private')).rejects.toMatchObject({
      code: 'redirect_refused',
    })
    await expect(client.fetch('https://api.zed.example.com/plain')).rejects.toMatchObject({
      code: 'redirect_refused',
    })
  })
})

describe('refresh', () => {
  it('is single-flight under concurrency: one token request for many callers', async () => {
    const { w: x, row } = await fresh('stale-access', past())
    let tokenCalls = 0
    const vendor = fakeVendor(async call => {
      if (call.url.pathname.endsWith('/token')) {
        tokenCalls++
        await new Promise(r => setTimeout(r, 120))
        return tokens('access-new', { refresh_token: 'refresh-secret-2' })
      }
      return json({ bearer: call.headers.get('authorization') })
    })
    const client = clientFor(x, row, { fetch: vendor.fetch })
    const answers = await Promise.all(
      Array.from({ length: 8 }, () =>
        client.fetch('https://api.zed.example.com/things').then(r => r.json())
      )
    )
    expect(tokenCalls).toBe(1)
    expect(answers.every(a => (a as { bearer: string }).bearer === 'Bearer access-new')).toBe(true)
    const tokenCall = vendor.calls.find(c => c.url.pathname.endsWith('/token'))
    expect(tokenCall?.body).toContain('grant_type=refresh_token')
    expect(tokenCall?.body).toContain('client_secret=zed-secret')
    // The rotated refresh token was stored, and the claim row is gone.
    const reading = await clientFor(x, row, { fetch: vendor.fetch }).credentials()
    expect(reading.access).toBe('access-new')
    expect(Object.keys(reading)).not.toContain('refresh')
  })

  it('invalid_grant sets the connection to needs_reconnect and says what to do', async () => {
    const { w: x, row } = await fresh('stale-access', past())
    const changes: unknown[] = []
    const vendor = fakeVendor(() =>
      json(
        { error: 'invalid_grant', error_description: 'refresh-secret-1 is dead' },
        { status: 400 }
      )
    )
    const client = clientFor(x, row, {
      fetch: vendor.fetch,
      onStateChange: c => {
        changes.push(c)
      },
    })
    const failure = await client.fetch('https://api.zed.example.com/things').catch(e => e)
    expect(failure).toBeInstanceOf(IntegrationError)
    expect(failure.code).toBe('needs_reconnect')
    const after = await rowOf(x, row.id)
    expect(after.state).toBe('needs_reconnect')
    expect(after.lastProblem?.code).toBe('invalid_grant')
    expect(after.lastProblem?.message).toContain('Reconnect')
    expect(changes).toEqual([
      expect.objectContaining({ state: 'needs_reconnect', connectionId: row.id }),
    ])
    // The vendor's words never reach the error or the stored problem.
    expect(JSON.stringify([failure.message, after.lastProblem])).not.toContain('refresh-secret-1')
  })

  it('a refusal sent as a 200 (GitHub) asks for a reconnect too, and keeps none of the body', async () => {
    const { w: x, row } = await fresh('stale-access', past())
    const vendor = fakeVendor(() =>
      json({
        error: 'bad_refresh_token',
        error_description: 'refresh-secret-1 is incorrect or expired',
      })
    )
    const client = clientFor(x, row, { fetch: vendor.fetch })
    const failure = await client.fetch('https://api.zed.example.com/things').catch(e => e)
    expect(failure).toBeInstanceOf(IntegrationError)
    expect(failure.code).toBe('needs_reconnect')
    const after = await rowOf(x, row.id)
    expect(after.state).toBe('needs_reconnect')
    expect(JSON.stringify([failure.message, after.lastProblem])).not.toContain('refresh-secret-1')
    // Only the token endpoint was asked: nothing went on with a dead credential.
    expect(vendor.calls.map(c => c.url.pathname)).toEqual(['/common/token'])
  })

  it('a vendor outage while refreshing changes nothing about the connection', async () => {
    const { w: x, row } = await fresh('stale-access', past())
    const vendor = fakeVendor(() => new Response('upstream down', { status: 503 }))
    const client = clientFor(x, row, { fetch: vendor.fetch })
    await expect(client.fetch('https://api.zed.example.com/things')).rejects.toMatchObject({
      code: 'token_unavailable',
    })
    expect((await rowOf(x, row.id)).state).toBe('healthy')
  })
})

describe('401, 429, timeouts and size', () => {
  it('refreshes once and retries once on a 401, then stops', async () => {
    const { w: x, row } = await fresh('access-revoked')
    let tokenCalls = 0
    const vendor = fakeVendor(call => {
      if (call.url.pathname.endsWith('/token')) {
        tokenCalls++
        return tokens('access-fresh')
      }
      return call.headers.get('authorization') === 'Bearer access-fresh'
        ? json({ ok: true })
        : new Response('no', { status: 401 })
    })
    const client = clientFor(x, row, { fetch: vendor.fetch })
    const res = await client.fetch('https://api.zed.example.com/things', {
      method: 'POST',
      body: '{"a":1}',
    })
    expect(res.status).toBe(200)
    expect(tokenCalls).toBe(1)
    const api = vendor.calls.filter(c => c.url.pathname === '/things')
    expect(api).toHaveLength(2)
    expect(api[1]?.body).toBe('{"a":1}')

    // A vendor that keeps saying 401 is asked twice, not forever.
    const always = fakeVendor(call =>
      call.url.pathname.endsWith('/token') ? tokens('another') : new Response('no', { status: 401 })
    )
    const again = await clientFor(x, row, { fetch: always.fetch }).fetch(
      'https://api.zed.example.com/x'
    )
    expect(again.status).toBe(401)
    expect(always.calls.filter(c => c.url.pathname === '/x')).toHaveLength(2)
  })

  it('waits out a 429 Retry-After within the cap, and fails past it without waiting', async () => {
    const { w: x, row } = await fresh()
    const sleep = vi.fn(async (_ms: number) => {})
    let n = 0
    const vendor = fakeVendor(() =>
      ++n === 1
        ? new Response('slow down', { status: 429, headers: { 'retry-after': '2' } })
        : json({ ok: true })
    )
    const client = clientFor(x, row, { fetch: vendor.fetch, sleep })
    expect((await client.fetch('https://api.zed.example.com/a')).status).toBe(200)
    expect(sleep).toHaveBeenCalledWith(2000)

    sleep.mockClear()
    const tooLong = fakeVendor(
      () => new Response('slow down', { status: 429, headers: { 'retry-after': '3600' } })
    )
    const failure = await clientFor(x, row, { fetch: tooLong.fetch, sleep })
      .fetch('https://api.zed.example.com/a')
      .catch(e => e)
    expect(failure).toMatchObject({ code: 'rate_limited', extra: { retryAfterSeconds: 3600 } })
    expect(sleep).not.toHaveBeenCalled()
    expect(tooLong.calls).toHaveLength(1)

    expect(retryAfterMs('7')).toBe(7000)
    expect(retryAfterMs(new Date(Date.now() + 5000).toUTCString())).toBeGreaterThan(3000)
    expect(retryAfterMs('soon')).toBeNull()
  })

  it('times out a request that never answers', async () => {
    const { w: x, row } = await fresh()
    const hang = (async (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(new DOMException('x', 'AbortError'))
        if (init?.signal?.aborted) abort()
        else init?.signal?.addEventListener('abort', abort, { once: true })
      })) as typeof fetch
    const client = clientFor(x, row, { fetch: hang, limits: { timeoutMs: 40 } })
    await expect(client.fetch('https://api.zed.example.com/slow')).rejects.toMatchObject({
      code: 'timeout',
    })
  })

  it('caps a response body, declared or streamed', async () => {
    const { w: x, row } = await fresh()
    const declared = fakeVendor(() => new Response('x', { headers: { 'content-length': '5000' } }))
    const client = clientFor(x, row, { fetch: declared.fetch, limits: { maxResponseBytes: 1000 } })
    await expect(client.fetch('https://api.zed.example.com/big')).rejects.toMatchObject({
      code: 'response_too_large',
    })
    const streamed = fakeVendor(() => new Response('y'.repeat(5000)))
    const res = await clientFor(x, row, {
      fetch: streamed.fetch,
      limits: { maxResponseBytes: 1000 },
    }).fetch('https://api.zed.example.com/big')
    await expect(res.text()).rejects.toMatchObject({ code: 'response_too_large' })
    const small = fakeVendor(() => new Response('ok'))
    const ok = await clientFor(x, row, {
      fetch: small.fetch,
      limits: { maxResponseBytes: 1000 },
    }).fetch('https://api.zed.example.com/small')
    expect(await ok.text()).toBe('ok')
  })
})

describe('no secret leaves', () => {
  it('no error, span or handed-out credential carries a token, a refresh token or a key', async () => {
    const { w: x, row } = await fresh('access-live-1')
    const { tracer, spans } = recordingTracer()
    const vendor = fakeVendor(call =>
      call.url.pathname === '/boom' ? new Response('nope', { status: 500 }) : json({ ok: true })
    )
    const client = clientFor(x, row, { fetch: vendor.fetch, tracer })
    const errors: string[] = []
    for (const url of [
      'https://evil.example.com/?token=access-live-1',
      'https://api.zed.example.com/boom?key=access-live-1',
    ]) {
      try {
        const res = await client.fetch(url)
        await res.text()
      } catch (e) {
        errors.push((e as Error).message)
      }
    }
    const everything = JSON.stringify({
      errors,
      spans: spans.map(s => [s.name, s.attributes, s.error]),
    })
    for (const secret of ['access-live-1', 'refresh-secret-1', 'zed-secret']) {
      expect(everything).not.toContain(secret)
    }
    expect(errors.length).toBeGreaterThan(0)
    const creds = await client.credentials()
    expect(creds).toEqual({ access: 'access-live-1' })
  })

  it('places an API key as the integration declares, and never hands a refresh token out', async () => {
    const x = await world(db)
    const row = await connectWith(x, {
      integrationId: 'mine',
      owner: 'user',
      who: 'member',
      creds: [{ name: 'token', value: 'mine-token-1' }],
    })
    const vendor = fakeVendor(() => json({}))
    const client = clientFor(x, row, { fetch: vendor.fetch })
    await client.fetch('https://api.mine.example.com/notes', {
      headers: { 'x-mine-token': 'caller-supplied' },
    })
    expect(vendor.calls[0]?.headers.get('x-mine-token')).toBe('mine-token-1')
    expect(await client.credentials()).toEqual({ token: 'mine-token-1' })
  })
})

describe('client.sdk', () => {
  it('hands a vendor SDK the pinned fetch and a token provider that refreshes under the claim', async () => {
    const { w: x, row } = await fresh('stale-access', past())
    const vendor = fakeVendor(call =>
      call.url.pathname.endsWith('/token') ? tokens('access-sdk') : json({ ok: true })
    )
    const client = clientFor(x, row, { fetch: vendor.fetch })
    const sdk = client.sdk(({ fetch: f, accessToken }) => ({
      get: (url: string) => f(url),
      token: accessToken,
    }))
    expect((await sdk.get('https://api.zed.example.com/things')).status).toBe(200)
    expect(vendor.calls.find(c => c.url.pathname === '/things')?.headers.get('authorization')).toBe(
      'Bearer access-sdk'
    )
    await expect(sdk.get('https://evil.example.com/')).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
    expect(await sdk.token()).toBe('access-sdk')
    // Request objects, which many SDKs pass, take the same path.
    const viaRequest = client.sdk(({ fetch: f }) => f)
    expect((await viaRequest(new Request('https://api.zed.example.com/r'))).status).toBe(200)
    await expect(viaRequest(new Request('https://evil.example.com/r'))).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
  })
})

describe('R3 every outbound call says whom it ran as', () => {
  it('R3 the call span carries tenant, person, run and the integration keys, never the query', async () => {
    const { w: x, row } = await fresh()
    const { tracer, spans } = recordingTracer()
    const vendor = fakeVendor(() => json({}))
    const personId = x.people.member.id
    const client = clientFor(
      x,
      row,
      { fetch: vendor.fetch, tracer },
      { userId: personId, actingAs: `act_as:${personId}`, runId: 'run-7' }
    )
    await client.fetch('https://api.zed.example.com/things?secret=1')
    const span = spans.find(s => s.name === 'integration.fetch zed')
    expect(span?.attributes).toMatchObject({
      'rocketflare.tenant_id': x.tenant.id,
      'user.id': personId,
      'rocketflare.run_id': 'run-7',
      'rocketflare.integration.id': 'zed',
      'rocketflare.integration.connection_id': row.id,
      'rocketflare.integration.connection_owner': 'org',
      'rocketflare.integration.acting_as': `act_as:${personId}`,
      'http.response.status_code': 200,
      'url.path': '/things',
    })
    expect(JSON.stringify(span?.attributes)).not.toContain('secret=1')
    expect(span?.ended).toBe(true)

    // A person's own connection names its owner, a system call names its unit.
    const own = await connectWith(await world(db), {
      owner: 'user',
      creds: [
        { name: 'access', value: 'a', expiresAt: future() },
        { name: 'grant', value: 'auth_code' },
      ],
    })
    const sys = clientFor(
      await world(db),
      own,
      { fetch: vendor.fetch, tracer },
      { userId: null, actingAs: 'system:fixture-zed' }
    )
    await sys.fetch('https://api.zed.example.com/x').catch(() => {})
    const last = spans.at(-1)
    expect(last?.attributes['rocketflare.integration.connection_owner']).toBe(
      `user:${own.ownerUserId}`
    )
    expect(last?.attributes['rocketflare.integration.acting_as']).toBe('system:fixture-zed')
  })
})

describe('the connection row', () => {
  it('stamps lastUsedAt after a call', async () => {
    const { w: x, row } = await fresh()
    expect(row.lastUsedAt).toBeNull()
    const vendor = fakeVendor(() => json({}))
    await clientFor(x, row, { fetch: vendor.fetch }).fetch('https://api.zed.example.com/x')
    const [after] = await db
      .select()
      .from(integrationConnections)
      .where(and(eq(integrationConnections.id, row.id)))
    expect(after?.lastUsedAt).not.toBeNull()
  })
})
