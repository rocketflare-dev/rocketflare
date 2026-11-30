ALTER TABLE "documents" ADD COLUMN "domain" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
ALTER TABLE "prompt_overrides" ADD COLUMN "domain" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
ALTER TABLE "prompt_overrides" ADD COLUMN "visibility" text DEFAULT 'tenant' NOT NULL;