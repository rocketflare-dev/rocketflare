/**
 * `queueEmail(ctx, email)`, a unit's one way to send a transactional email: the message lands on
 * the kit's `email_outbox` row, the queued `email.send` carries only the row's id and tenant, and a
 * deployment without `JOBS_QUEUE` throws before anything is written.
 */

import { emailOutbox } from '@kit-app/db/schema'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser, uniqueId } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { queueEmail } from '../../src/email'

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
