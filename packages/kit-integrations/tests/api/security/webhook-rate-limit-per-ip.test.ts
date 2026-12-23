/**
 * The public webhook routes answer before anyone is known, so one client IP is bounded across
 * every target as well as per target: each delivery counts against one per-IP bucket before its id
 * is looked up, and ids that resolve to nothing cannot each open a fresh allowance.
 *
 * The limiter here allows a hundredth of each limit it is asked for, so the bound shows in a few
 * dozen deliveries; the keys and the limits are the service's own.
 */
import type { RateLimiter } from '@rocketflare/kit-core/platform/types'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { describe, expect, it } from 'vitest'
import { type ReceiveWebhookEnv, receiveWebhook } from '../../../src/webhooks-receive'
import { KEY } from '../integrations-fixture'

const db = setupTestDatabase()
const SCALE = 100

/** Counts per key, allowing a hundredth of each limit it is asked for. */
function scaledLimiter(): RateLimiter {
  const counts = new Map<string, number>()
  return {
    async check(key, options) {
      const n = (counts.get(key) ?? 0) + 1
      counts.set(key, n)
      const allowed = n <= Math.ceil(options.max / SCALE)
      return { allowed, remaining: 0, retryAfterSeconds: allowed ? 0 : options.windowSeconds }
    },
  }
}

function serviceEnv(limiter: RateLimiter): ReceiveWebhookEnv {
  const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
  return {
    db: db as never,
    cfg: testHost.config(env) as never,
    host: testHost,
    limiter,
    jobs: testPlatform(env).jobs,
    logger: { info: () => {}, warn: () => {} },
  }
}

/** One delivery to an endpoint id nobody holds, from `ip`: its status, thrown or answered. */
async function toUnknownEndpoint(env: ReceiveWebhookEnv, ip: string): Promise<number> {
  const id = crypto.randomUUID()
  const request = new Request(`https://app.example.com/api/hooks/integrations/e/${id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  try {
    return (await receiveWebhook(env, { mode: 'endpoint', id }, { request, ip })).status
  } catch (err) {
    return (err as { statusCode: number }).statusCode
  }
}

describe('the webhook rate limit per client IP', () => {
  it('refuses one IP sending to ever-new unknown ids once its own bound is spent', async () => {
    const env = serviceEnv(scaledLimiter())
    const statuses: number[] = []
    // Far more deliveries than one target's allowance, each to an id never used before.
    for (let i = 0; i < 60; i++) statuses.push(await toUnknownEndpoint(env, '203.0.113.50'))
    const firstRefusal = statuses.indexOf(429)
    expect(firstRefusal).toBeGreaterThan(0)
    expect(statuses.slice(0, firstRefusal).every(s => s === 404)).toBe(true)
    expect(statuses.slice(firstRefusal).every(s => s === 429)).toBe(true)
    // Another address is not held back by it.
    expect(await toUnknownEndpoint(env, '203.0.113.51')).toBe(404)
  })
})
