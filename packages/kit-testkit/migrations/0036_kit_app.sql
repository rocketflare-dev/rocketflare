ALTER TABLE "documents" ADD COLUMN "facts_read_hash" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "facts_read_with" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "facts_queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenant_feature_overrides" ADD COLUMN "source" text DEFAULT 'platform' NOT NULL;--> statement-breakpoint
CREATE INDEX "knowledge_facts_tenant_value_ref_idx" ON "knowledge_facts" USING btree ("tenant_id","value_ref") WHERE "knowledge_facts"."value_ref" is not null;