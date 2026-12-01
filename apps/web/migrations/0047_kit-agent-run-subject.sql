ALTER TABLE "agent_runs" ADD COLUMN "subject_type" text;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "subject_id" text;--> statement-breakpoint
CREATE INDEX "agent_runs_tenant_subject_idx" ON "agent_runs" USING btree ("tenant_id","subject_type","subject_id") WHERE "agent_runs"."subject_type" IS NOT NULL;