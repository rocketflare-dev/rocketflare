CREATE TABLE "integration_daily_counters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"day" date NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	"last_call_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "integration_daily_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"notified_state" text,
	"notified_at" timestamp with time zone,
	"expiry_notice_days" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration_daily_counters" ADD CONSTRAINT "integration_daily_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_daily_counters" ADD CONSTRAINT "integration_daily_counters_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_notices" ADD CONSTRAINT "integration_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_daily_counters_connection_day_idx" ON "integration_daily_counters" USING btree ("connection_id","day");--> statement-breakpoint
CREATE INDEX "integration_daily_counters_tenant_day_idx" ON "integration_daily_counters" USING btree ("tenant_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_notices_subject_idx" ON "integration_notices" USING btree ("tenant_id","subject");--> statement-breakpoint
CREATE POLICY "integration_daily_counters_tenant_isolation" ON "integration_daily_counters" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_notices_tenant_isolation" ON "integration_notices" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);