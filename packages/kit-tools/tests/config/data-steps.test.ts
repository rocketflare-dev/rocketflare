/**
 * The kit's data steps (`../../src/database/data-steps.mjs`): appended to a migration just
 * generated that adds what they fill, and to no other, so an app that has the column, whoever
 * filled it, is never touched. That each statement is the kit's own migration's is kit-only.
 */
import { describe, expect, it } from 'vitest'
import { appendDataSteps, DATA_STEPS } from '../../src/database/data-steps.mjs'

const WRITTEN_AT =
  'ALTER TABLE "documents" ADD COLUMN "written_at" timestamp with time zone DEFAULT now() NOT NULL;'
const FILL = 'UPDATE "documents" SET "written_at" = "created_at";'
const ids = (steps: { id: string }[]) => steps.map(s => s.id)

describe('appendDataSteps', () => {
  it('ends a migration that adds the column with the rows that fill it', () => {
    const { sql, steps } = appendDataSteps(WRITTEN_AT)
    expect(ids(steps)).toEqual(['documents-written-when-added'])
    const statements = sql.split('--> statement-breakpoint')
    expect(statements).toHaveLength(2)
    expect(statements[0]).toBe(WRITTEN_AT)
    expect(statements[1]?.trimEnd().endsWith(FILL)).toBe(true)
  })

  it('leaves a migration alone that adds nothing a step fills, or holds the step already', () => {
    for (const sql of [
      'ALTER TABLE "orders" ADD COLUMN "written_at" timestamp with time zone;',
      'ALTER TABLE "documents" ALTER COLUMN "written_at" DROP DEFAULT;',
      appendDataSteps(WRITTEN_AT).sql,
    ]) {
      expect(appendDataSteps(sql)).toEqual({ sql, steps: [] })
    }
  })

  it('keeps the steps of one migration in their releases’ order', () => {
    const sql = [
      WRITTEN_AT,
      'ALTER TABLE "documents" ADD COLUMN "facts_read_hash" text;',
      'CREATE INDEX "knowledge_facts_tenant_value_ref_idx" ON "knowledge_facts" USING btree ("tenant_id");',
    ].join('--> statement-breakpoint\n')
    expect(ids(appendDataSteps(sql).steps)).toEqual(DATA_STEPS.map(s => s.id))
  })
})
