/**
 * Deleting an organisation deletes its runs, and for each one Postgres looks up the rows that point at it
 * by the run's id alone. Without an index led by that column each look-up reads the whole table, so
 * the delete of an organisation with a few thousand runs outlives any statement limit.
 */
import { rows } from '@rocketflare/kit-core/db/client'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { sql } from 'drizzle-orm'
import { expect, it } from 'vitest'

const db = setupTestDatabase()

it.each([
  ['agent_runs', 'parent_run_id'],
  ['ai_usage', 'agent_run_id'],
])('%s has an index led by %s', async (table, column) => {
  const found = rows<{ name: string }>(
    await db.execute(sql`
      select i.indexrelid::regclass::text as name
      from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
      where i.indrelid = ${`public.${table}`}::regclass and a.attname = ${column}`)
  )
  expect(found).not.toEqual([])
})
