/**
 * The run-domain migration's backfill (`agent_runs.domain`): the checkout's migrations carry the
 * statement, and as shipped it maps a `<unit>.<name>` key to the unit and leaves every other row
 * `core`. Moved from `packages/kit-agents/tests/api/agent-run-domains.test.ts` (kit 1.6): it reads
 * the checkout's `apps/web/migrations/`, which the fixture app does not have.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { inArray, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { agentRuns } from '@/db/schema'

const db = setupTestDatabase()

const BACKFILL = 'UPDATE "agent_runs" SET "domain" = split_part('

describe('the migration backfill', () => {
  it("maps a '<unit>.<name>' key to the unit and leaves every other row core", async () => {
    // Found by its text, not by file name: a copy never takes the kit's migration files, it
    // generates its own and hand-ports this statement into it (`docs/upgrades/`, run-domain).
    const dir = fileURLToPath(new URL('../../../migrations/', import.meta.url))
    const update = readdirSync(dir)
      .filter(name => name.endsWith('.sql'))
      .sort()
      .flatMap(name => readFileSync(`${dir}${name}`, 'utf8').split('\n'))
      .find(line => line.startsWith(BACKFILL))
    expect(
      update,
      `no migration carries the run-domain backfill (a line starting ${BACKFILL}): hand-port it from the kit's 0040_kit-run-domain.sql`
    ).toBeDefined()

    const tenantId = (await createTestTenant(db)).id
    const keys = ['acme-hr.leave-review', 'plain-key', 'acme-crm.refresh']
    const rows = await db
      .insert(agentRuns)
      .values(keys.map(key => ({ tenantId, agentKey: key as AgentKey, input: {} })))
      .returning({ id: agentRuns.id })
    const ids = rows.map(r => r.id)
    // The statement as shipped, narrowed to these rows so the shared database is untouched.
    await db.execute(
      sql.raw(`${update?.replace(/;$/, '')} AND "id" IN (${ids.map(id => `'${id}'`).join(', ')})`)
    )
    const after = await db
      .select({ agentKey: agentRuns.agentKey, domain: agentRuns.domain })
      .from(agentRuns)
      .where(inArray(agentRuns.id, ids))
    expect(Object.fromEntries(after.map(r => [r.agentKey, r.domain]))).toEqual({
      'acme-hr.leave-review': 'acme-hr',
      'plain-key': 'core',
      'acme-crm.refresh': 'acme-crm',
    })
  })
})
