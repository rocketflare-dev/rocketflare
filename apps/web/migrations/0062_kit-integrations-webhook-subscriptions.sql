DROP INDEX "integration_webhook_endpoints_connection_idx";--> statement-breakpoint
ALTER TABLE "integration_webhook_endpoints" ADD COLUMN "subscription_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integration_webhook_endpoints" ADD COLUMN "claimed_by" text;--> statement-breakpoint
ALTER TABLE "integration_webhook_endpoints" ADD COLUMN "claim_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_webhook_endpoints_connection_idx" ON "integration_webhook_endpoints" USING btree ("tenant_id","connection_id");