/**
 * KV rate limiting + operation lock against the in-memory KV: the 11th request in a minute
 * is 429 with Retry-After; no binding → no limit; the lock refuses a concurrent second caller.
 */

import {
  createTestEnv,
  MemoryKV,
  testLocks,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { uniqueId } from '@rocketflare/kit-testkit/fixtures/auth'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { operationLock } from '../../src/http/middleware/rate-limit'

describe('authRateLimit on /auth/magic-link/request', () => {
  it('allows 10 per minute per IP, then 429 rate_limited with Retry-After', async () => {
    const env = createTestEnv() // ONE env = one KV shared by every request below
    const headers = { 'cf-connecting-ip': '203.0.113.7' }
    const body = { json: { email: `rl_${uniqueId().toLowerCase()}@example.test` }, env }
    for (let i = 0; i < 10; i++) {
      const res = await request('/auth/magic-link/request', { method: 'POST', headers }, body)
      expect(res.status, `request ${i + 1}`).toBe(202)
    }
    const blocked = await request('/auth/magic-link/request', { method: 'POST', headers }, body)
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await json(blocked)).toMatchObject({ statusCode: 429, code: 'rate_limited' })
    // a different IP is unaffected
    const other = await request(
      '/auth/magic-link/request',
      { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.8' } },
      body
    )
    expect(other.status).toBe(202)
  })

  it('stays closed when the store fails: no sign-in mail, no session', async () => {
    // A count that cannot be written refuses the mail alone: a burst must not fill an inbox.
    for (const [broken, paths] of [
      ['get', ['/auth/magic-link/request', '/auth/dev-login']],
      ['put', ['/auth/magic-link/request']],
    ] as const) {
      const kv = new MemoryKV()
      kv[broken] = async () => {
        throw new Error('KV failed: 429 Too Many Requests')
      }
      const env = createTestEnv({ RATE_LIMIT_KV: kv as unknown as KVNamespace })
      const json = { email: `closed_${uniqueId().toLowerCase()}@example.test` }
      for (const path of paths) {
        const res = await request(path, { method: 'POST' }, { json, env })
        expect(res.status, `${path}, ${broken}`).toBe(500)
        expect(res.headers.get('set-cookie')).toBeNull()
      }
    }
  })

  it('goes on when KV will not count a request: a burst is not a 500', async () => {
    const kv = new MemoryKV()
    kv.put = async () => {
      throw new Error('KV PUT failed: 429 Too Many Requests')
    }
    const env = createTestEnv({ RATE_LIMIT_KV: kv as unknown as KVNamespace })
    const json = { email: `burst_${uniqueId().toLowerCase()}@example.test` }
    expect((await request('/auth/dev-login', { method: 'POST' }, { json, env })).status).toBe(200)
  })

  it('is a no-op without the KV binding', async () => {
    const env = createTestEnv({ RATE_LIMIT_KV: undefined })
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    // Nothing is counted, so the order cannot matter: the twelve sign-ins are sent together.
    const answers = await Promise.all(
      Array.from(
        { length: 12 },
        async () =>
          (
            await request(
              '/auth/dev-login',
              { method: 'POST', headers },
              { json: { email: `nolimit_${uniqueId().toLowerCase()}@example.test` }, env }
            )
          ).status
      )
    )
    expect(answers).toEqual(Array(12).fill(200))
  })

  it('also guards dev-login and OAuth start', async () => {
    const env = createTestEnv()
    const headers = { 'cf-connecting-ip': '203.0.113.10' }
    for (let i = 0; i < 10; i++) await request('/auth/google', { headers }, { env })
    expect((await request('/auth/google', { headers }, { env })).status).toBe(429)
    expect(
      (
        await request(
          '/auth/dev-login',
          { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.11' } },
          { json: { email: 'x' }, env }
        )
      ).status
    ).toBe(400)
  })
})

describe('operationLock', () => {
  it('runs fn, refuses a concurrent caller with 409, releases afterwards, and works without KV', async () => {
    const kv = new MemoryKV()
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const first = operationLock(testLocks(kv), 'tenant:x', async () => {
      await gate
      return 'first'
    })
    await new Promise(r => setTimeout(r, 5))
    await expect(
      operationLock(testLocks(kv), 'tenant:x', async () => 'second')
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'operation_in_progress',
    })
    release()
    expect(await first).toBe('first')
    expect(await operationLock(testLocks(kv), 'tenant:x', async () => 'third')).toBe('third')
    expect(await operationLock(null, 'tenant:x', async () => 'nokv')).toBe('nokv')
    // a throwing fn still releases the lock
    await expect(
      operationLock(testLocks(kv), 'tenant:y', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(await kv.get('op_lock:tenant:y')).toBeNull()
  })
})
