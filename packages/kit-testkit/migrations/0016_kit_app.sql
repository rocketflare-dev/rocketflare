ALTER TABLE "integration_mcp_servers" DROP CONSTRAINT "integration_mcp_servers_trust_chk";--> statement-breakpoint
ALTER TABLE "integration_mcp_servers" DROP COLUMN "trust";--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" DROP COLUMN "exposed";