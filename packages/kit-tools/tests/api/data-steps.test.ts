/**
 * Every data step's SQL reads today's schema: an app that skipped releases runs it at the end of one
 * migration that made them all. `EXPLAIN` plans a statement, names a column that is gone, and
 * changes no row.
 */
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { DATA_STEPS } from '../../src/database/data-steps.mjs'

const db = setupTestDatabase()

describe('the kit’s data steps', () => {
  it.each(
    DATA_STEPS.flatMap(s => s.statements.map((text, i) => ({ name: `${s.id} ${i + 1}`, text })))
  )('$name reads the schema as it is', async ({ text }) => {
    await expect(db.execute(sql.raw(`EXPLAIN ${text}`))).resolves.toBeDefined()
  })
})
