CREATE TABLE "budget_overrides" (
	"tenant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"key" text NOT NULL,
	"daily_cost_microcents" bigint,
	"max_active_runs" integer,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_overrides_tenant_id_scope_key_pk" PRIMARY KEY("tenant_id","scope","key")
);
--> statement-breakpoint
ALTER TABLE "budget_overrides" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "domain" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
ALTER TABLE "budget_overrides" ADD CONSTRAINT "budget_overrides_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_overrides" ADD CONSTRAINT "budget_overrides_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "budget_overrides_tenant_isolation" ON "budget_overrides" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- A constant default is a catalog change, not a table rewrite: every existing row reads 'core'.
-- Only the rows billed to a run of a unit's own agent are rewritten, to that run's domain, so a
-- domain's spend today is right from the first request after the upgrade.
UPDATE "ai_usage" SET "domain" = r."domain" FROM "agent_runs" r WHERE r."id" = "ai_usage"."agent_run_id" AND r."tenant_id" = "ai_usage"."tenant_id" AND r."domain" <> 'core';
