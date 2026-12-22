CREATE TABLE "integration_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"installation_id" uuid NOT NULL,
	"integration_id" text NOT NULL,
	"owner_type" text NOT NULL,
	"owner_user_id" uuid,
	"slot" text DEFAULT 'default' NOT NULL,
	"label" text NOT NULL,
	"external_account_id" text,
	"state" text DEFAULT 'healthy' NOT NULL,
	"scopes" text[] DEFAULT '{}' NOT NULL,
	"last_problem" jsonb,
	"health_checked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"credential_expires_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_connections_owner_chk" CHECK (("integration_connections"."owner_type" = 'org' AND "integration_connections"."owner_user_id" IS NULL) OR ("integration_connections"."owner_type" = 'user' AND "integration_connections"."owner_user_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "integration_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"name" text NOT NULL,
	"value_enc" text NOT NULL,
	"kid" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_credentials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_installations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"integration_id" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"app_mode" text DEFAULT 'operator' NOT NULL,
	"own_app_client_id" text,
	"own_app_secret_enc" text,
	"own_app_secret_expires_at" timestamp with time zone,
	"external_tenant_id" text,
	"policy" jsonb NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_installations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_refresh_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"claimed_by" text NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_refresh_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_installation_id_integration_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "public"."integration_installations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_membership_fk" FOREIGN KEY ("tenant_id","owner_user_id") REFERENCES "public"."tenant_users"("tenant_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_credentials" ADD CONSTRAINT "integration_credentials_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_credentials" ADD CONSTRAINT "integration_credentials_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_installations" ADD CONSTRAINT "integration_installations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_installations" ADD CONSTRAINT "integration_installations_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_refresh_claims" ADD CONSTRAINT "integration_refresh_claims_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_refresh_claims" ADD CONSTRAINT "integration_refresh_claims_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_connections_tenant_id_idx" ON "integration_connections" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_connections_owner_slot_idx" ON "integration_connections" USING btree ("tenant_id","integration_id","owner_type",coalesce("owner_user_id"::text, ''),"slot");--> statement-breakpoint
CREATE INDEX "integration_connections_installation_idx" ON "integration_connections" USING btree ("tenant_id","installation_id");--> statement-breakpoint
CREATE INDEX "integration_connections_owner_idx" ON "integration_connections" USING btree ("tenant_id","owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_credentials_connection_name_idx" ON "integration_credentials" USING btree ("connection_id","name");--> statement-breakpoint
CREATE INDEX "integration_credentials_tenant_idx" ON "integration_credentials" USING btree ("tenant_id","connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_installations_tenant_integration_idx" ON "integration_installations" USING btree ("tenant_id","integration_id");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_installations_external_tenant_idx" ON "integration_installations" USING btree ("integration_id","external_tenant_id") WHERE "integration_installations"."external_tenant_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_refresh_claims_connection_idx" ON "integration_refresh_claims" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "integration_refresh_claims_tenant_idx" ON "integration_refresh_claims" USING btree ("tenant_id","expires_at");--> statement-breakpoint
CREATE POLICY "integration_connections_tenant_isolation" ON "integration_connections" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_credentials_tenant_isolation" ON "integration_credentials" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_installations_tenant_isolation" ON "integration_installations" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_refresh_claims_tenant_isolation" ON "integration_refresh_claims" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);