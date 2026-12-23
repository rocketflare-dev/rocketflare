/**
 * Verifying a Standard Webhooks request costs one MAC per secret, whatever the
 * `webhook-signature` header holds: each `v1,` entry is compared with that one MAC, and a header
 * of more than `MAX_SIGNATURE_ENTRIES` entries is refused before any is computed. A valid
 * signature still verifies wherever it sits among the entries (a sender mid-rotation sends two),
 * and a receiver holding two secrets during a rotation, as kit-integrations' does, accepts a
 * request signed with either.
 */

import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { uniqueId } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_SIGNATURE_ENTRIES,
  newStandardWebhookSecret,
  signStandardWebhook,
  verifyStandardWebhook,
} from '../../../src/identity/idp/internal/standard-webhooks'

vi.stubEnv('TENANCY_MODE', 'multi')

setupTestDatabase()

const SECRET = newStandardWebhookSecret()
const OLD_SECRET = newStandardWebhookSecret()

const eventsEnv = () =>
  createTestEnv({
    OIDC_ISSUER: 'https://idp.test/realms/entries',
    OIDC_CLIENT_ID: 'client',
    OIDC_CLIENT_SECRET: 'dummy-oidc-secret',
    OIDC_MANAGED_TENANCY: 'true',
    IDENTITY_WEBHOOK_SECRET: SECRET,
  } as never)

/** An event of a type the receiver ignores (204 once it verifies), and its id. */
function eventBody() {
  const id = `evt_${uniqueId()}`
  const body = JSON.stringify({
    id,
    type: 'entries.unknown',
    occurredAt: new Date().toISOString(),
    data: {},
  })
  return { id, body }
}

/** Counts every MAC Web Crypto computes from here on. */
function countMacs() {
  const sign = vi.spyOn(crypto.subtle, 'sign')
  const verify = vi.spyOn(crypto.subtle, 'verify')
  return () => sign.mock.calls.length + verify.mock.calls.length
}

afterEach(() => vi.restoreAllMocks())

async function post(id: string, body: string, signature: string) {
  return request(
    '/api/identity/events',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': String(Math.floor(Date.now() / 1000)),
        'webhook-signature': signature,
      },
      body,
    },
    { env: eventsEnv() }
  )
}

describe('Standard Webhooks verification work per request', () => {
  it('computes at most one MAC for a header of the most entries allowed', async () => {
    const { id, body } = eventBody()
    const signature = Array.from({ length: MAX_SIGNATURE_ENTRIES }, () => 'v1,AAAA').join(' ')
    const macs = countMacs()
    const res = await post(id, body, signature)
    expect(res.status).toBe(401)
    expect(macs()).toBeLessThanOrEqual(1)
  })

  it('refuses a header of more entries without computing any MAC', async () => {
    const { id, body } = eventBody()
    const signature = Array.from({ length: 500 }, () => 'v1,AAAA').join(' ')
    const macs = countMacs()
    const res = await post(id, body, signature)
    expect(res.status).toBe(401)
    expect(macs()).toBe(0)
  })

  it('accepts a valid signature in second place, as a sender mid-rotation sends it', async () => {
    const { id, body } = eventBody()
    const timestamp = new Date()
    const old = await signStandardWebhook(OLD_SECRET, { id, body, timestamp })
    const current = await signStandardWebhook(SECRET, { id, body, timestamp })
    const signature = `${old['webhook-signature']} ${current['webhook-signature']}`
    const macs = countMacs()
    const res = await post(id, body, signature)
    expect(res.status).toBe(204)
    expect(macs()).toBeLessThanOrEqual(1)
  })

  it('verifies against either of two secrets the receiver holds, one MAC each', async () => {
    const id = `msg_${uniqueId()}`
    const body = '{"ok":true}'
    const signed = await signStandardWebhook(SECRET, { id, body })
    const headers = {
      id: signed['webhook-id'],
      timestamp: signed['webhook-timestamp'],
      signature: signed['webhook-signature'],
    }
    const macs = countMacs()
    const results: boolean[] = []
    for (const secret of [OLD_SECRET, SECRET]) {
      results.push(await verifyStandardWebhook(secret, headers, body))
    }
    expect(results).toEqual([false, true])
    expect(macs()).toBeLessThanOrEqual(2)
    expect(await verifyStandardWebhook(SECRET, headers, `${body} `)).toBe(false)
  })
})
