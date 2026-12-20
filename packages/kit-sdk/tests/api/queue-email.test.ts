/**
 * `queueEmail(ctx, email)`, a unit's one way to send a transactional email: the message lands on
 * the kit's `email_outbox` row, the queued `email.send` carries only the row's id and tenant, and a
 * deployment without `JOBS_QUEUE` throws before anything is written. `writeEmail` and
 * `enqueueEmail` split it for a cause with a transaction: the row commits with it, and the job is
 * queued only once the row is visible, so the kit's handler finds and sends it.
 */

import { loadConfig } from '@kit-app/config'
import { emailOutbox } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  RecordingSendEmail,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser, uniqueId } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { enqueueEmail, queueEmail, writeEmail } from '../../src/email'

const db = setupTestDatabase()
const SYSTEM = systemActor(KIT_UNIT_IDS.core)
const recipient = () => `sdk_${uniqueId().toLowerCase()}@example.test`

describe('queueEmail', () => {
  it('writes the outbox row and queues its id, never the message', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const to = recipient()
    const { emailId } = await queueEmail(
      { db, platform: testPlatform(env), actor: SYSTEM },
      {
        to,
        subject: 'A note',
        html: '<p>note</p>',
        reason: 'probe.note',
        tenantId: tenant.id,
      }
    )
    const { messages } = stubs(env).queue
    expect(messages).toHaveLength(1)
    expect(messages[0]?.body).toMatchObject({
      type: 'email.send',
      payload: { emailId, tenantId: tenant.id },
    })
    expect(JSON.stringify(messages[0]?.body)).not.toContain(to)
    const [row] = await db.select().from(emailOutbox).where(eq(emailOutbox.id, emailId))
    expect(row).toMatchObject({
      recipient: to,
      subject: 'A note',
      text: '',
      reason: 'probe.note',
      tenantId: tenant.id,
      status: 'pending',
    })
  })

  it('without JOBS_QUEUE it throws and writes nothing', async () => {
    const env = createTestEnv({ JOBS_QUEUE: undefined })
    const to = recipient()
    await expect(
      queueEmail(
        { db, platform: testPlatform(env), actor: SYSTEM },
        { to, subject: 'S', html: '<p>x</p>', reason: 'probe.note', tenantId: null }
      )
    ).rejects.toThrow(/JOBS_QUEUE/)
    expect(await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, to))).toHaveLength(0)
  })
})

/** Consume the queued bodies through the real consumer, the Cloudflare sender recording. */
async function consume(bodies: unknown[]) {
  const binding = new RecordingSendEmail()
  const env = createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL: binding })
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  const messages = bodies.map(body => ({
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }))
  await processJobsBatch(
    { queue: 'rocketflare-jobs', messages, ackAll: vi.fn(), retryAll: vi.fn() } as never,
    {
      env,
      config: loadConfig(env),
      logger: log as unknown as Logger,
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    }
  )
  return binding
}

describe('writeEmail, then enqueueEmail after the commit', () => {
  it('writes in the transaction, queues nothing, and the job queued after finds the row', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const platform = testPlatform(env)
    const to = recipient()
    const { messages } = stubs(env).queue
    const ref = await db.transaction(async tx => {
      const written = await writeEmail(
        { db: tx, platform, actor: SYSTEM },
        { to, subject: 'Welcome', html: '<p>hi</p>', reason: 'probe.welcome', tenantId: tenant.id }
      )
      // Inside the transaction: nothing queued, and the row not visible to anyone else yet.
      expect(messages).toHaveLength(0)
      expect(
        await db.select().from(emailOutbox).where(eq(emailOutbox.id, written.emailId))
      ).toHaveLength(0)
      return written
    })
    expect(ref).toEqual({ emailId: expect.any(String), tenantId: tenant.id })
    expect(messages).toHaveLength(0)

    await enqueueEmail({ platform, actor: SYSTEM }, ref)
    expect(messages.map(m => m.body)).toEqual([
      expect.objectContaining({
        type: 'email.send',
        payload: { emailId: ref.emailId, tenantId: tenant.id },
      }),
    ])
    expect(JSON.stringify(messages[0]?.body)).not.toContain(to)

    const sender = await consume(messages.map(m => m.body))
    expect(sender.sent).toHaveLength(1)
    const [row] = await db.select().from(emailOutbox).where(eq(emailOutbox.id, ref.emailId))
    expect(row).toMatchObject({ status: 'sent', recipient: null, reason: 'probe.welcome' })
  })

  it('a rollback takes the row with it, and nothing was queued', async () => {
    const env = createTestEnv()
    const platform = testPlatform(env)
    const to = recipient()
    await expect(
      db.transaction(async tx => {
        await writeEmail(
          { db: tx, platform, actor: SYSTEM },
          { to, subject: 'S', html: '<p>x</p>', reason: 'probe.note', tenantId: null }
        )
        throw new Error('the cause failed')
      })
    ).rejects.toThrow('the cause failed')
    expect(stubs(env).queue.messages).toHaveLength(0)
    expect(await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, to))).toHaveLength(0)
  })

  it('without JOBS_QUEUE writeEmail throws before writing, so the cause rolls back', async () => {
    const env = createTestEnv({ JOBS_QUEUE: undefined })
    const to = recipient()
    await expect(
      writeEmail(
        { db, platform: testPlatform(env), actor: SYSTEM },
        { to, subject: 'S', html: '<p>x</p>', reason: 'probe.note', tenantId: null }
      )
    ).rejects.toThrow(/JOBS_QUEUE/)
    expect(await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, to))).toHaveLength(0)
  })
})
