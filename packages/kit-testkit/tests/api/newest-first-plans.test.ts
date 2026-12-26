/**
 * Every newest-first list a route answers can read its page off an index. Each statement the routes
 * below send that is sorted and limited is planned again with sorting, sequential and bitmap scans
 * priced out: a plan that still sorts the whole set has no index in its order, whatever the data. It reads plans, never a clock,
 * and needs no rows. `desc(column)` over an index declared with `column.desc()` is the usual cause
 * (kit-core's `db/internal/order.ts`).
 */

import { registeredSchema } from '@kit-app/db/registered-schema'
import { kit } from '@kit-app/kit'
import { rows } from '@rocketflare/kit-core/db/client'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '../../src/fixtures/auth'
import { setupTestDatabase } from '../../src/fixtures/db'
import { request } from '../../src/fixtures/request'
import { statementRecorder } from '../../src/fixtures/statements'

const db = setupTestDatabase()
afterEach(() => vi.restoreAllMocks())

/** The path, and the table whose page it reads. */
const LISTS = [
  ['/api/activity', 'activity_events'],
  ['/api/notifications', 'notifications'],
  ['/api/agents/runs', 'agent_runs'],
  ['/api/agents/interrupts', 'agent_run_interrupts'],
  ['/api/ai/documents', 'documents'],
  ['/api/home/summary', 'agent_runs'],
  ['/api/home/summary', 'documents'],
  ['/api/feedback', 'ai_feedback'],
  ['/api/chat/conversations', 'conversations'],
] as const

interface Plan {
  'Node Type': string
  Plans?: Plan[]
}
const nodes = (p: Plan): string[] => [p['Node Type'], ...(p.Plans ?? []).flatMap(nodes)]

/** The node types of `text`'s plan when Postgres would rather do anything than sort. */
async function planOf(text: string): Promise<string[]> {
  return db.transaction(async tx => {
    await tx.execute(
      sql`set local enable_sort = off; set local enable_seqscan = off; set local enable_bitmapscan = off`
    )
    const [row] = rows<{ 'QUERY PLAN': [{ Plan: Plan }] | string }>(
      await tx.execute(sql.raw(`explain (generic_plan, format json) ${text}`))
    )
    const plan = row?.['QUERY PLAN']
    const [{ Plan: top }] = typeof plan === 'string' ? JSON.parse(plan) : (plan as [{ Plan: Plan }])
    return nodes(top)
  })
}

describe('a newest-first list', () => {
  it.each(LISTS)('%s reads its page of %s in index order', async (path, table) => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const { instrument, statements } = statementRecorder()
    vi.spyOn(kit, 'database').mockImplementation((env, config) =>
      cloudflareDatabase(env, config, registeredSchema, { instrument })
    )
    const res = await request(path, { headers: cookie })
    expect(res.status).toBe(200)
    const pages = statements.filter(
      s => s.includes(`from "${table}"`) && /order by .* desc/i.test(s) && /\blimit \$\d+/i.test(s)
    )
    expect(pages.length, `${path} sent no sorted page of ${table}`).toBeGreaterThan(0)
    for (const page of pages) expect(await planOf(page), page).not.toContain('Sort')
  })
})
