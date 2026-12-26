/**
 * Every newest-first list a route answers can read its page off an index. Each statement the routes
 * below send that is sorted and limited is planned again with sorting, sequential and bitmap scans
 * priced out: a plan that still sorts the whole set has no index in its order, whatever the data. It reads plans, never a clock,
 * and needs no rows. Both with row-level security on, planned as the app role with its policies, and off. `desc(column)` over an index declared with `column.desc()` is the usual cause
 * (kit-core's `db/internal/order.ts`).
 */

import { registeredSchema } from '@kit-app/db/registered-schema'
import { kit } from '@kit-app/kit'
import { rows } from '@rocketflare/kit-core/db/client'
import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
  // Oldest first, and as long.
  ['/api/members', 'tenant_users'],
] as const

interface Plan {
  'Node Type': string
  Plans?: Plan[]
}
const nodes = (p: Plan): string[] => [p['Node Type'], ...(p.Plans ?? []).flatMap(nodes)]

/** The node types of `text`'s plan when Postgres would rather do anything than sort. */
async function planOf(text: string, scopedTo: string | null): Promise<string[]> {
  return db.transaction(async tx => {
    await tx.execute(
      sql`set local enable_sort = off; set local enable_seqscan = off; set local enable_bitmapscan = off`
    )
    if (scopedTo) {
      await tx.execute(sql`select set_config('app.tenant_id', ${scopedTo}, true)`)
      await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
    }
    const [row] = rows<{ 'QUERY PLAN': [{ Plan: Plan }] | string }>(
      await tx.execute(sql.raw(`explain (generic_plan, format json) ${text}`))
    )
    const plan = row?.['QUERY PLAN']
    const [{ Plan: top }] = typeof plan === 'string' ? JSON.parse(plan) : (plan as [{ Plan: Plan }])
    return nodes(top)
  })
}

describe.each(['enforce', 'off'])('a list’s first page, row-level security %s', mode => {
  it.each(LISTS)('%s reads its page of %s in index order', async (path, table) => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const { instrument, statements } = statementRecorder()
    vi.spyOn(kit, 'database').mockImplementation((env, config) =>
      cloudflareDatabase(env, config, registeredSchema, { instrument })
    )
    const env = createTestEnv({ TENANT_SCOPE_MODE: mode })
    const res = await request(path, { headers: cookie }, { env })
    expect(res.status).toBe(200)
    const pages = statements.filter(
      s => s.includes(`from "${table}"`) && /order by /i.test(s) && /\blimit \$\d+/i.test(s)
    )
    expect(pages.length, `${path} sent no sorted page of ${table}`).toBeGreaterThan(0)
    for (const page of pages) {
      expect(await planOf(page, mode === 'enforce' ? tenant.id : null), page).not.toContain('Sort')
    }
  })
})
