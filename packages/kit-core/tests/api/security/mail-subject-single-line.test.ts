/** A mail subject is one line, for a new organisation name and for one stored before the rule. */

import { loadConfig } from '@kit-app/config'
import { tenants } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  createTestEnv,
  RecordingSendEmail,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { processJobsBatch } from '../../../src/jobs/internal/consumer'
import type { Logger } from '../../../src/observability/logger'

const db = setupTestDatabase()
const TWO_LINES = 'Acme\r\nSecond line'

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

async function owned() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  return { tenant, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)) }
}

async function deliverQueuedEmail(env: ReturnType<typeof createTestEnv>) {
  const jobs = stubs(env).queue.messages.filter(
    m => (m.body as { type: string }).type === 'email.send'
  )
  expect(jobs).toHaveLength(1)
  const message = {
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body: jobs[0]?.body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }
  const batch = {
    queue: 'rocketflare-jobs',
    messages: [message],
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  } as unknown as MessageBatch<unknown>
  await processJobsBatch(batch, {
    env,
    config: loadConfig(env),
    logger: fakeLogger(),
    platform: testPlatform(env),
    units: kit.units,
    contracts: kit.contracts,
    createDb: () => ({ db, close: async () => {} }),
  })
}

describe('organisation names and mail subjects are single-line', () => {
  it.each([
    ['a line break', TWO_LINES],
    ['a tab', 'Acme\tLtd'],
    ['a NUL', 'Acme\u0000Ltd'],
    ['a Unicode line separator', 'Acme\u2028Ltd'],
  ])('refuses renaming an organisation to a name with %s', async (_label, name) => {
    const { cookie } = await owned()
    const res = await request(
      '/api/tenant',
      { method: 'PATCH', headers: cookie },
      { json: { name } }
    )
    expect(res.status).toBe(400)
  })

  it('refuses creating an organisation whose name has a line break', async () => {
    const { cookie } = await owned()
    const res = await request(
      '/api/tenants',
      { method: 'POST', headers: cookie },
      { json: { name: TWO_LINES } }
    )
    expect(res.status).toBe(400)
  })

  it('sends an invitation for an already-stored two-line name with a one-line subject', async () => {
    const { tenant, cookie } = await owned()
    await db.update(tenants).set({ name: TWO_LINES }).where(eq(tenants.id, tenant.id))
    const binding = new RecordingSendEmail()
    const env = createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL: binding })

    const invited = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { env, json: { email: `mail_${uniqueId().toLowerCase()}@example.test` } }
    )
    expect(invited.status).toBeLessThan(300)
    await deliverQueuedEmail(env)

    expect(binding.sent).toHaveLength(1)
    expect(binding.sent[0]?.subject).toBe("You've been invited to Acme Second line")
  })
})
