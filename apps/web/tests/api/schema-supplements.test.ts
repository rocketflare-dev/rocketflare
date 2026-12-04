/**
 * The SQL supplements (`db/schema/pkg/agents-supplements.ts`): schema a table definition cannot
 * declare, which drizzle-kit therefore never generates and would never notice missing. So nothing
 * but this file proves each one is in the migration history and in the migrated database. Today the
 * one supplement is the `ai_usage.agent_run_id` → `agent_runs.id` foreign key: kit-ai's table no
 * longer declares it because `agent_runs` is kit-agents'.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { rows } from '@rocketflare/kit-core/db/client'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { agentRuns, aiUsage } from '@/db/schema'
import {
  AGENTS_SQL_SUPPLEMENTS,
  AI_USAGE_AGENT_RUN_FK,
} from '../../../../packages/kit-agents/src/supplements'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'

const db = setupTestDatabase()
const MIGRATIONS = path.resolve(import.meta.dirname, '../../migrations')

describe('SQL supplements', () => {
  it('each one is a migration in the journal, verbatim', () => {
    const migrations = readdirSync(MIGRATIONS)
      .filter(f => f.endsWith('.sql'))
      .map(f => readFileSync(path.join(MIGRATIONS, f), 'utf8'))
    for (const supplement of AGENTS_SQL_SUPPLEMENTS) {
      expect(
        migrations.some(text => text.includes(supplement.sql)),
        `${supplement.name}: paste its sql into a \`pnpm db:generate --custom\` migration`
      ).toBe(true)
    }
  })

  it('the migrated database holds the ai_usage → agent_runs foreign key, ON DELETE SET NULL', async () => {
    const found = rows<{ table: string; definition: string; onDelete: string }>(
      await db.execute(sql`
        SELECT conrelid::regclass::text AS "table", pg_get_constraintdef(oid) AS definition,
               confdeltype::text AS "onDelete"
        FROM pg_constraint WHERE conname = ${AI_USAGE_AGENT_RUN_FK}`)
    )
    expect(found).toEqual([
      {
        table: 'ai_usage',
        definition: 'FOREIGN KEY (agent_run_id) REFERENCES agent_runs(id) ON DELETE SET NULL',
        onDelete: 'n',
      },
    ])
  })

  it('each one runs again on a database that has it, changing nothing', async () => {
    for (const supplement of AGENTS_SQL_SUPPLEMENTS) await db.execute(sql.raw(supplement.sql))
    const count = rows<{ n: number }>(
      await db.execute(
        sql`SELECT count(*)::int AS n FROM pg_constraint WHERE conname = ${AI_USAGE_AGENT_RUN_FK}`
      )
    )
    expect(count).toEqual([{ n: 1 }])
  })

  it('deleting a run keeps its usage rows and clears their run id', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'admin')
    const [run] = await db
      .insert(agentRuns)
      .values({ tenantId: tenant.id, agentKey: 'supplement-probe' as AgentKey, input: {} })
      .returning()
    if (!run) throw new Error('no run')
    const [usage] = await db
      .insert(aiUsage)
      .values({
        tenantId: tenant.id,
        agentRunId: run.id,
        feature: 'agent',
        provider: 'anthropic',
        model: 'm',
      })
      .returning()
    if (!usage) throw new Error('no usage')
    await db.delete(agentRuns).where(eq(agentRuns.id, run.id))
    const [after] = await db.select().from(aiUsage).where(eq(aiUsage.id, usage.id))
    expect(after?.agentRunId).toBeNull()
  })
})
