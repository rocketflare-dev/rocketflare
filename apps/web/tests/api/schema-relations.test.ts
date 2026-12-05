/**
 * Relations that cross a kit package line, read through `db.query … with:`. Each kit package
 * exports the fields it adds to a table another package owns as a part (`db/schema/pkg/*-relations.ts`),
 * and the shell's `relations.ts` spreads the parts into its one `relations()` call per table. A
 * mistake there is silent: a second `relations()` for one table merges at run time but drops `with:`
 * from the result TYPE, and a field missing at run time comes back `undefined`, not an error. So
 * each case checks the type (`expectTypeOf`) AND the row the database returns.
 */
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { eq } from 'drizzle-orm'
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  type AgentRunRow,
  type AiUsageRow,
  agentRuns,
  aiUsage,
  type ConversationRow,
  conversations,
  type DocumentRow,
  documents,
  type FileRow,
  files,
  type Tenant,
  tenants,
  type User,
  type UserSession,
  users,
} from '@/db/schema'
import { createTestTenantWithUser } from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'

const db = setupTestDatabase()
const PROBE = 'schema-relations-probe' as AgentKey

async function seed() {
  const { tenant, user } = await createTestTenantWithUser(db, 'admin')
  const [run] = await db
    .insert(agentRuns)
    .values({ tenantId: tenant.id, agentKey: PROBE, input: {}, requestedByUserId: user.id })
    .returning()
  if (!run) throw new Error('no run')
  await db.insert(aiUsage).values({
    tenantId: tenant.id,
    userId: user.id,
    agentRunId: run.id,
    feature: 'agent',
    provider: 'anthropic',
    model: 'm',
  })
  await db.insert(conversations).values({
    tenantId: tenant.id,
    userId: user.id,
    title: 'probe',
    provider: 'anthropic',
    model: 'm',
  })
  return { tenant, user, run }
}

describe('relations across kit packages', () => {
  it('a core table reads the kit-ai and kit-agents fields spread into its relations', async () => {
    const { user, run } = await seed()
    const row = await db.query.users.findFirst({
      where: eq(users.id, user.id),
      with: { agentRuns: true, conversations: true, sessions: true },
    })
    // kit-agents' part, kit-ai's part and kit-core's own field, all typed (never `never`).
    expectTypeOf(row?.agentRuns).toEqualTypeOf<AgentRunRow[] | undefined>()
    expectTypeOf(row?.conversations).toEqualTypeOf<ConversationRow[] | undefined>()
    expectTypeOf(row?.sessions).toEqualTypeOf<UserSession[] | undefined>()
    expectTypeOf(row?.email).toEqualTypeOf<User['email'] | undefined>()
    expect(row?.agentRuns.map(r => r.id)).toEqual([run.id])
    expect(row?.conversations.map(c => c.title)).toEqual(['probe'])
    expect(row?.sessions).toEqual([])
  })

  it('tenants read their kit-ai usage and kit-agents runs beside their core settings', async () => {
    const { tenant, run } = await seed()
    const row = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenant.id),
      with: { aiUsage: true, agentRuns: { columns: { id: true } }, settings: true },
    })
    expectTypeOf(row?.aiUsage).toEqualTypeOf<AiUsageRow[] | undefined>()
    expectTypeOf(row?.agentRuns).toEqualTypeOf<{ id: string }[] | undefined>()
    expect(row?.aiUsage.map(u => u.agentRunId)).toEqual([run.id])
    expect(row?.agentRuns).toEqual([{ id: run.id }])
  })

  it('a kit-agents table reads its kit-core owner, and kit-ai usage reads its kit-agents run', async () => {
    const { tenant, user, run } = await seed()
    const usage = await db.query.aiUsage.findFirst({
      where: eq(aiUsage.agentRunId, run.id),
      with: { agentRun: true, tenant: true, user: true },
    })
    expectTypeOf(usage?.agentRun).toEqualTypeOf<AgentRunRow | null | undefined>()
    expectTypeOf(usage?.tenant).toEqualTypeOf<Tenant | undefined>()
    expect(usage?.agentRun?.id).toBe(run.id)
    expect(usage?.tenant.id).toBe(tenant.id)
    expect(usage?.user?.id).toBe(user.id)

    const runRow = await db.query.agentRuns.findFirst({
      where: eq(agentRuns.id, run.id),
      with: { tenant: true },
    })
    expectTypeOf(runRow?.tenant).toEqualTypeOf<Tenant | undefined>()
    expect(runRow?.tenant.id).toBe(tenant.id)
  })

  it('a kit-ai document reads its kit-core file, and core owners read their files back', async () => {
    const { tenant, user } = await seed()
    const [file] = await db
      .insert(files)
      .values({
        tenantId: tenant.id,
        ownerUserId: user.id,
        scope: 'documents',
        key: `tenants/${tenant.id}/documents/${crypto.randomUUID()}-probe.txt`,
        filename: 'probe.txt',
        contentType: 'text/plain',
        sizeBytes: 5,
      })
      .returning()
    if (!file) throw new Error('no file')
    const [doc] = await db
      .insert(documents)
      .values({
        tenantId: tenant.id,
        ownerUserId: user.id,
        title: 'probe',
        contentType: 'text/plain',
        sizeBytes: 5,
        fileId: file.id,
      })
      .returning()
    if (!doc) throw new Error('no document')

    // kit-ai's `documents` reaching kit-core's `files` through its own `one()`.
    const row = await db.query.documents.findFirst({
      where: eq(documents.id, doc.id),
      columns: { id: true },
      with: { file: true, owner: { columns: { id: true } } },
    })
    expectTypeOf(row?.file).toEqualTypeOf<FileRow | null | undefined>()
    expectTypeOf(row?.owner).toEqualTypeOf<{ id: string } | null | undefined>()
    expect(row?.file?.id).toBe(file.id)
    expect(row?.owner?.id).toBe(user.id)

    // kit-core's part on `users` and `tenants` carries `files`, beside kit-ai's `documents`.
    const owner = await db.query.users.findFirst({
      where: eq(users.id, user.id),
      columns: { id: true },
      with: { files: { columns: { id: true } }, documents: { columns: { id: true } } },
    })
    expectTypeOf(owner?.files).toEqualTypeOf<{ id: string }[] | undefined>()
    expectTypeOf(owner?.documents).toEqualTypeOf<Pick<DocumentRow, 'id'>[] | undefined>()
    expect(owner?.files).toEqual([{ id: file.id }])
    expect(owner?.documents).toEqual([{ id: doc.id }])

    const org = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenant.id),
      columns: { id: true },
      with: { files: { columns: { id: true } } },
    })
    expectTypeOf(org?.files).toEqualTypeOf<{ id: string }[] | undefined>()
    expect(org?.files).toEqual([{ id: file.id }])
  })
})
