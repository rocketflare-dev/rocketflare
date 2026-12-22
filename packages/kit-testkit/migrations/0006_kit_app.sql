CREATE TABLE "integration_act_as_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"integration_id" text NOT NULL,
	"trigger_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_act_as_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration_act_as_consents" ADD CONSTRAINT "integration_act_as_consents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_act_as_consents" ADD CONSTRAINT "integration_act_as_consents_membership_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."tenant_users"("tenant_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_act_as_consents_unique_idx" ON "integration_act_as_consents" USING btree ("tenant_id","user_id","integration_id","trigger_key");--> statement-breakpoint
CREATE POLICY "integration_act_as_consents_tenant_isolation" ON "integration_act_as_consents" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);