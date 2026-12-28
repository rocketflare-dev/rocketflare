/**
 * The rows a kit release fills once its migration has run. An app generates its own migration
 * (`drizzle-kit generate` writes the columns and never the `UPDATE`s of the kit's migration), so
 * `pnpm db:generate` and `kit:upgrade` append them (`appendDataSteps`) to the migration that adds
 * the column or index each one belongs to.
 *
 * **It never runs twice, nor in an app that did it by hand**: a step goes only into a file just
 * generated, and only when that file makes the change the step names (`after`). An app that has the
 * column already never generates that statement again, and a migration on disk is never edited.
 *
 * A new entry: the statements of the kit's own migration, byte for byte
 * (`apps/web/tests/kit-only/data-steps.test.ts`), and `step`, the porting note's step it does, which
 * the upgrade's report then lists as done. The SQL runs at the end of a migration that may span
 * several releases, so a later release that drops a column it reads changes the entry
 * (`packages/kit-tools/tests/api/data-steps.test.ts` fails).
 */

const BREAKPOINT = '--> statement-breakpoint'

export const DATA_STEPS = Object.freeze([
  {
    id: 'facts-follow-merged-entities',
    version: '1.25.0',
    what: 'facts that name a merged or promoted entity point at where it went',
    after: /^CREATE INDEX "knowledge_facts_tenant_value_ref_idx" /m,
    step: /first two `UPDATE` statements of the kit's `apps\/web\/migrations\/0087_/,
    statements: [
      `-- A merge or a promotion used to leave the facts that NAME the entity (\`value_ref\`) pointing at it.
-- Point each at where the entity went, following a chain of merges to its end.
WITH RECURSIVE "went" AS (
  SELECT e."tenant_id", 'staging:' || e."type" || ':' || e."id" AS "origin", e."id", e."type", e."merged_into", e."promoted_type", e."promoted_id", 0 AS "depth"
  FROM "knowledge_entities" AS e
  WHERE e."merged_into" IS NOT NULL OR e."promoted_id" IS NOT NULL
  UNION ALL
  SELECT e."tenant_id", w."origin", e."id", e."type", e."merged_into", e."promoted_type", e."promoted_id", w."depth" + 1
  FROM "went" AS w
  JOIN "knowledge_entities" AS e ON e."id" = w."merged_into" AND e."tenant_id" = w."tenant_id"
  WHERE w."depth" < 50
)
UPDATE "knowledge_facts" AS f
SET "value_ref" = CASE WHEN w."promoted_id" IS NOT NULL
  THEN 'domain:' || w."promoted_type" || ':' || w."promoted_id"
  ELSE 'staging:' || w."type" || ':' || w."id" END
FROM "went" AS w
WHERE w."merged_into" IS NULL AND f."tenant_id" = w."tenant_id" AND f."value_ref" = w."origin";`,
      `-- Two sides that name one entity agree. Each leaves the other's \`conflicts_with\`, and a fact with
-- nothing left to disagree with returns to the state its confidence gives it (\`restoredStateSql\`).
UPDATE "knowledge_facts" AS f
SET "conflicts_with" = r."rest",
  "state" = CASE
    WHEN cardinality(r."rest") > 0 THEN f."state"
    WHEN f."confirmed_at" IS NOT NULL OR f."confidence" >= 0.7 THEN 'accepted'
    ELSE 'unconfirmed'
  END
FROM (
  SELECT k."id", ARRAY(
    SELECT c FROM unnest(k."conflicts_with") AS c
    WHERE NOT EXISTS (
      SELECT 1 FROM "knowledge_facts" AS o
      WHERE o."id" = c AND o."tenant_id" = k."tenant_id" AND o."value_ref" = k."value_ref"
    )
  ) AS "rest"
  FROM "knowledge_facts" AS k
  WHERE k."state" = 'conflicting' AND k."value_ref" IS NOT NULL
) AS r
WHERE f."id" = r."id" AND cardinality(r."rest") < cardinality(f."conflicts_with");`,
    ],
  },
  {
    id: 'documents-with-facts-are-read',
    version: '1.25.0',
    what: 'documents that hold facts are marked as read',
    after: /^ALTER TABLE "documents" ADD COLUMN "facts_read_hash" /m,
    step: /copy the last `UPDATE` of the kit's `apps\/web\/migrations\/0087_/,
    statements: [
      `-- A document that has facts was read. One that was read and held none counts as unread, and a reading
-- of it finds the same.
UPDATE "documents" AS d SET "facts_read_hash" = coalesce(d."content_hash", '')
WHERE EXISTS (SELECT 1 FROM "knowledge_facts" AS f WHERE f."document_id" = d."id" AND f."tenant_id" = d."tenant_id");`,
    ],
  },
  {
    id: 'documents-written-when-added',
    version: '1.25.0',
    what: 'stored documents are dated by the day they were added',
    after: /^ALTER TABLE "documents" ADD COLUMN "written_at" /m,
    step: /copy the `UPDATE` at the end of the kit's `apps\/web\/migrations\/0088_/,
    statements: [
      `-- Until now a document was dated by when it was added, and so were the facts read from it.
UPDATE "documents" SET "written_at" = "created_at";`,
    ],
  },
])

/** `sql`, a migration just generated, with the statements of each step it calls for appended: `{ sql, steps }`. */
export function appendDataSteps(sql) {
  const steps = DATA_STEPS.filter(
    s => s.after.test(sql) && !s.statements.every(statement => sql.includes(statement))
  )
  if (steps.length === 0) return { sql, steps: [] }
  const appended = steps.flatMap(s => s.statements).join(`${BREAKPOINT}\n`)
  return { sql: `${sql.trimEnd()}${BREAKPOINT}\n${appended}\n`, steps }
}
