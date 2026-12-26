DROP INDEX "agent_runs_tenant_parent_idx";--> statement-breakpoint
DROP INDEX "ai_usage_tenant_run_idx";--> statement-breakpoint
CREATE INDEX "agent_runs_parent_idx" ON "agent_runs" USING btree ("parent_run_id") WHERE "agent_runs"."parent_run_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ai_usage_run_idx" ON "ai_usage" USING btree ("agent_run_id") WHERE "ai_usage"."agent_run_id" IS NOT NULL;