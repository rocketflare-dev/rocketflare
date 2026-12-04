/**
 * The chat unit's relation parts (`@rocketflare/kit-ai/chat/relations`), spread into the shell's
 * `users` and `tenants` relations (`db/schema/relations.ts`): typed (never `never`) and read back.
 * Part of the chat feature: it leaves with it (`schema-relations.test.ts` says why each case checks
 * both).
 */
import { type ConversationRow, conversations } from '@rocketflare/kit-ai/schema'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { tenants, users } from '@/db/schema'

const db = setupTestDatabase()

describe("the chat unit's relations", () => {
  it('users and tenants read their conversations', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'admin')
    await db.insert(conversations).values({
      tenantId: tenant.id,
      userId: user.id,
      title: 'probe',
      provider: 'anthropic',
      model: 'm',
    })
    const row = await db.query.users.findFirst({
      where: eq(users.id, user.id),
      with: { conversations: true },
    })
    expectTypeOf(row?.conversations).toEqualTypeOf<ConversationRow[] | undefined>()
    expect(row?.conversations.map(c => c.title)).toEqual(['probe'])

    const org = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenant.id),
      columns: { id: true },
      with: { conversations: { columns: { title: true } } },
    })
    expect(org?.conversations).toEqual([{ title: 'probe' }])
  })
})
