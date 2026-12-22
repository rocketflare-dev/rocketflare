ALTER TABLE "integration_mcp_servers" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ADD COLUMN "approval" text DEFAULT 'ask' NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ADD CONSTRAINT "integration_mcp_tool_exposures_approval_chk" CHECK ("integration_mcp_tool_exposures"."approval" IN ('allow', 'ask', 'off'));