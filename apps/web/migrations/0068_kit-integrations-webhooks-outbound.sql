CREATE TABLE "integration_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"integration_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"key" text NOT NULL,
	"event_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_status_code" integer,
	"last_error" text,
	"digest" text,
	"next_retry_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_deliveries_status_chk" CHECK ("integration_deliveries"."status" IN ('pending', 'sent', 'failed')),
	CONSTRAINT "integration_deliveries_attempts_chk" CHECK ("integration_deliveries"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "integration_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_outbound_state" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"integration_id" text NOT NULL,
	"key" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"disabled_reason" text,
	"disabled_at" timestamp with time zone,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_outbound_state_failures_chk" CHECK ("integration_outbound_state"."consecutive_failures" >= 0)
);
--> statement-breakpoint
ALTER TABLE "integration_outbound_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_inbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"integration_id" text NOT NULL,
	"endpoint_id" uuid,
	"connection_id" uuid,
	"delivery_id" text NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"failure_reason" text,
	"event_ids" uuid[] DEFAULT '{}' NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "integration_inbox_status_chk" CHECK ("integration_inbox"."status" IN ('received', 'processed', 'failed')),
	CONSTRAINT "integration_inbox_endpoint_connection_chk" CHECK ("integration_inbox"."endpoint_id" IS NULL OR "integration_inbox"."connection_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "integration_inbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"integration_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"secret_enc" text NOT NULL,
	"secret_kid" text,
	"previous_secret_enc" text,
	"previous_secret_kid" text,
	"previous_secret_valid_until" timestamp with time zone,
	"subscription_id" text,
	"subscription_expires_at" timestamp with time zone,
	"subscription_started_at" timestamp with time zone,
	"claimed_by" text,
	"claim_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "integration_webhook_endpoints_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "integration_webhook_endpoints_previous_chk" CHECK (("integration_webhook_endpoints"."previous_secret_enc" IS NULL) = ("integration_webhook_endpoints"."previous_secret_valid_until" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "integration_webhook_endpoints" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration_deliveries" ADD CONSTRAINT "integration_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_deliveries" ADD CONSTRAINT "integration_deliveries_connection_fk" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "public"."integration_connections"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_outbound_state" ADD CONSTRAINT "integration_outbound_state_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_outbound_state" ADD CONSTRAINT "integration_outbound_state_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_inbox" ADD CONSTRAINT "integration_inbox_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_inbox" ADD CONSTRAINT "integration_inbox_endpoint_fk" FOREIGN KEY ("tenant_id","endpoint_id") REFERENCES "public"."integration_webhook_endpoints"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_inbox" ADD CONSTRAINT "integration_inbox_connection_fk" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "public"."integration_connections"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_webhook_endpoints" ADD CONSTRAINT "integration_webhook_endpoints_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_webhook_endpoints" ADD CONSTRAINT "integration_webhook_endpoints_connection_fk" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "public"."integration_connections"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_deliveries_event_idx" ON "integration_deliveries" USING btree ("tenant_id","connection_id","key","event_id");--> statement-breakpoint
CREATE INDEX "integration_deliveries_integration_idx" ON "integration_deliveries" USING btree ("tenant_id","integration_id","created_at");--> statement-breakpoint
CREATE INDEX "integration_deliveries_connection_idx" ON "integration_deliveries" USING btree ("tenant_id","connection_id","created_at");--> statement-breakpoint
CREATE INDEX "integration_deliveries_retry_idx" ON "integration_deliveries" USING btree ("tenant_id","next_retry_at") WHERE "integration_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "integration_outbound_state_key_idx" ON "integration_outbound_state" USING btree ("tenant_id","integration_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_inbox_endpoint_delivery_idx" ON "integration_inbox" USING btree ("tenant_id","endpoint_id","delivery_id") WHERE "integration_inbox"."endpoint_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_inbox_app_delivery_idx" ON "integration_inbox" USING btree ("tenant_id","integration_id","delivery_id") WHERE "integration_inbox"."endpoint_id" IS NULL;--> statement-breakpoint
CREATE INDEX "integration_inbox_integration_idx" ON "integration_inbox" USING btree ("tenant_id","integration_id","received_at");--> statement-breakpoint
CREATE INDEX "integration_inbox_connection_idx" ON "integration_inbox" USING btree ("tenant_id","connection_id","received_at");--> statement-breakpoint
CREATE INDEX "integration_inbox_received_idx" ON "integration_inbox" USING btree ("tenant_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_webhook_endpoints_connection_idx" ON "integration_webhook_endpoints" USING btree ("tenant_id","connection_id");--> statement-breakpoint
CREATE INDEX "integration_webhook_endpoints_expiry_idx" ON "integration_webhook_endpoints" USING btree ("tenant_id","subscription_expires_at") WHERE "integration_webhook_endpoints"."subscription_expires_at" IS NOT NULL;--> statement-breakpoint
CREATE POLICY "integration_deliveries_tenant_isolation" ON "integration_deliveries" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_outbound_state_tenant_isolation" ON "integration_outbound_state" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_inbox_tenant_isolation" ON "integration_inbox" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_webhook_endpoints_tenant_isolation" ON "integration_webhook_endpoints" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);