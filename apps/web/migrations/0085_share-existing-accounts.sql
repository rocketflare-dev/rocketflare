-- Agents use the organisation's account for a person with none of their own only where an admin shares
-- it, and a new integration starts unshared. One turned on before this rule already lent it, so it is
-- marked shared and nothing stops working. The database does not know which integrations take either
-- kind of account: the mark says nothing on one that takes a single kind.
UPDATE "integration_installations"
SET "policy" = "policy" || '{"shareOrganisationAccount": true}'::jsonb
WHERE "integration_id" <> 'mcp' AND NOT ("policy" ? 'shareOrganisationAccount');--> statement-breakpoint
UPDATE "integration_mcp_servers" SET "share_organisation_account" = true WHERE "ownership" = 'both';
