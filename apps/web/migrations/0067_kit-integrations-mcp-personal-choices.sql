CREATE TABLE "integration_mcp_connection_tool_choices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"approval" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_mcp_connection_tool_choices_approval_chk" CHECK ("integration_mcp_connection_tool_choices"."approval" IN ('ask', 'off'))
);
--> statement-breakpoint
ALTER TABLE "integration_mcp_connection_tool_choices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration_mcp_connection_tool_choices" ADD CONSTRAINT "integration_mcp_connection_tool_choices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_mcp_connection_tool_choices" ADD CONSTRAINT "integration_mcp_connection_tool_choices_connection_fk" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "public"."integration_connections"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_mcp_connection_tool_choices_tool_idx" ON "integration_mcp_connection_tool_choices" USING btree ("tenant_id","connection_id","tool_name");--> statement-breakpoint
CREATE POLICY "integration_mcp_connection_tool_choices_tenant_isolation" ON "integration_mcp_connection_tool_choices" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);