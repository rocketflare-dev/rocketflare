ALTER TABLE "integration_mcp_servers" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ADD COLUMN "approval" text DEFAULT 'ask' NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_mcp_tool_exposures" ADD CONSTRAINT "integration_mcp_tool_exposures_approval_chk" CHECK ("integration_mcp_tool_exposures"."approval" IN ('allow', 'ask', 'off'));--> statement-breakpoint
-- Each tool gets one choice (allow, ask, off) in place of the server's trust and the tool's switch,
-- mapped so that nothing an organisation offered changes on upgrade. A listed tool nobody decided on
-- was not offered: it gets a row, off. Then: not exposed is off; exposed on an untrusted server
-- under `trusted_only` was not offered either, off; exposed on a trusted server and reading (the
-- admin's override, else the server's readOnlyHint) ran freely, allow; anything else asked, ask.
INSERT INTO "integration_mcp_tool_exposures" ("tenant_id", "server_id", "tool_name", "exposed", "approval")
SELECT s."tenant_id", s."id", t->>'name', false, 'off'
FROM "integration_mcp_servers" s CROSS JOIN LATERAL jsonb_array_elements(s."tools") AS t
WHERE jsonb_typeof(t->'name') = 'string'
ON CONFLICT ("tenant_id", "server_id", "tool_name") DO NOTHING;--> statement-breakpoint
UPDATE "integration_mcp_tool_exposures" AS e SET "approval" = CASE
  WHEN NOT e."exposed" THEN 'off'
  WHEN s."trust" <> 'trusted' AND o."mcp_servers" = 'trusted_only' THEN 'off'
  WHEN s."trust" = 'trusted' AND COALESCE(
    e."side_effects",
    CASE WHEN EXISTS (
      SELECT 1 FROM jsonb_array_elements(s."tools") AS t
      WHERE t->>'name' = e."tool_name" AND t->'readOnlyHint' = 'true'::jsonb
    ) THEN 'read' ELSE 'write' END
  ) = 'read' THEN 'allow'
  ELSE 'ask'
END
FROM "integration_mcp_servers" AS s
LEFT JOIN "integration_org_settings" AS o ON o."tenant_id" = s."tenant_id"
WHERE s."tenant_id" = e."tenant_id" AND s."id" = e."server_id";--> statement-breakpoint
-- `trusted_only` now means "on, every tool asks first". An organisation that chose it kept its
-- trusted servers' reads running freely, so it moves to `any`: its untrusted servers are off above.
UPDATE "integration_org_settings" SET "mcp_servers" = 'any' WHERE "mcp_servers" = 'trusted_only';
