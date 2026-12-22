CREATE TABLE "integration_mcp_servers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"auth" jsonb NOT NULL,
	"ownership" text DEFAULT 'org' NOT NULL,
	"trust" text DEFAULT 'untrusted' NOT NULL,
	"tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tools_fetched_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_mcp_servers_trust_chk" CHECK ("integration_mcp_servers"."trust" IN ('trusted', 'untrusted'))
);
--> statement-breakpoint
ALTER TABLE "integration_mcp_servers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_mcp_tool_exposures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"server_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"exposed" boolean DEFAULT false NOT NULL,
	"side_effects" text,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_mcp_tool_exposures_side_effects_chk" CHECK ("integration_mcp_tool_exposures"."side_effects" IS NULL OR "integration_mcp_tool_exposures"."side_effects" IN ('read', 'write'))
);
--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_org_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"mcp_servers" text DEFAULT 'off' NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_org_settings_mcp_servers_chk" CHECK ("integration_org_settings"."mcp_servers" IN ('off', 'trusted_only', 'any'))
);
--> statement-breakpoint
ALTER TABLE "integration_org_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD COLUMN "mcp_server_id" uuid;--> statement-breakpoint
ALTER TABLE "integration_installations" ADD COLUMN "base_url" text;--> statement-breakpoint
ALTER TABLE "integration_mcp_servers" ADD CONSTRAINT "integration_mcp_servers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_mcp_servers" ADD CONSTRAINT "integration_mcp_servers_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_mcp_servers" ADD CONSTRAINT "integration_mcp_servers_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ADD CONSTRAINT "integration_mcp_tool_exposures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ADD CONSTRAINT "integration_mcp_tool_exposures_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_org_settings" ADD CONSTRAINT "integration_org_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_org_settings" ADD CONSTRAINT "integration_org_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_mcp_servers_tenant_slug_idx" ON "integration_mcp_servers" USING btree ("tenant_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_mcp_servers_tenant_id_idx" ON "integration_mcp_servers" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_mcp_tool_exposures_tool_idx" ON "integration_mcp_tool_exposures" USING btree ("tenant_id","server_id","tool_name");--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ADD CONSTRAINT "integration_mcp_tool_exposures_server_fk" FOREIGN KEY ("tenant_id","server_id") REFERENCES "public"."integration_mcp_servers"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_mcp_server_fk" FOREIGN KEY ("tenant_id","mcp_server_id") REFERENCES "public"."integration_mcp_servers"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_mcp_server_chk" CHECK (("integration_connections"."integration_id" = 'mcp') = ("integration_connections"."mcp_server_id" IS NOT NULL));--> statement-breakpoint
CREATE POLICY "integration_mcp_servers_tenant_isolation" ON "integration_mcp_servers" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_mcp_tool_exposures_tenant_isolation" ON "integration_mcp_tool_exposures" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "integration_org_settings_tenant_isolation" ON "integration_org_settings" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);