ALTER TABLE "documents" ADD COLUMN "facts_read_hash" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "facts_read_with" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "facts_queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenant_feature_overrides" ADD COLUMN "source" text DEFAULT 'platform' NOT NULL;--> statement-breakpoint
CREATE INDEX "knowledge_facts_tenant_value_ref_idx" ON "knowledge_facts" USING btree ("tenant_id","value_ref") WHERE "knowledge_facts"."value_ref" is not null;--> statement-breakpoint
-- A merge or a promotion used to leave the facts that NAME the entity (`value_ref`) pointing at it.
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
WHERE w."merged_into" IS NULL AND f."tenant_id" = w."tenant_id" AND f."value_ref" = w."origin";--> statement-breakpoint
-- Two sides that name one entity agree. Each leaves the other's `conflicts_with`, and a fact with
-- nothing left to disagree with returns to the state its confidence gives it (`restoredStateSql`).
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
WHERE f."id" = r."id" AND cardinality(r."rest") < cardinality(f."conflicts_with");--> statement-breakpoint
-- A document that has facts was read. One that was read and held none counts as unread, and a reading
-- of it finds the same.
UPDATE "documents" AS d SET "facts_read_hash" = coalesce(d."content_hash", '')
WHERE EXISTS (SELECT 1 FROM "knowledge_facts" AS f WHERE f."document_id" = d."id" AND f."tenant_id" = d."tenant_id");
