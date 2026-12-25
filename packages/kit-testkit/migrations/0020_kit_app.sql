ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_kind" text;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_host" text;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_role" text;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_plugin_id" text;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_invited_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_invited_as" text;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_profile" jsonb;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD COLUMN "intent_profile_nonce_hash" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "external_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD CONSTRAINT "magic_link_tokens_intent_tenant_id_tenants_id_fk" FOREIGN KEY ("intent_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD CONSTRAINT "magic_link_tokens_intent_invited_by_user_id_users_id_fk" FOREIGN KEY ("intent_invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "magic_link_tokens_intent_idx" ON "magic_link_tokens" USING btree ("intent_tenant_id","intent_invited_by_user_id") WHERE "magic_link_tokens"."intent_kind" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "magic_link_tokens" ADD CONSTRAINT "magic_link_tokens_intent_check" CHECK (CASE "magic_link_tokens"."intent_kind"
        WHEN 'sign_in' THEN num_nulls("magic_link_tokens"."intent_host", "magic_link_tokens"."intent_tenant_id") = 0 AND num_nonnulls("magic_link_tokens"."intent_role", "magic_link_tokens"."intent_plugin_id", "magic_link_tokens"."intent_invited_by_user_id", "magic_link_tokens"."intent_invited_as", "magic_link_tokens"."intent_profile", "magic_link_tokens"."intent_profile_nonce_hash") = 0
        WHEN 'register' THEN num_nulls("magic_link_tokens"."intent_host", "magic_link_tokens"."intent_tenant_id", "magic_link_tokens"."intent_role", "magic_link_tokens"."intent_plugin_id") = 0 AND num_nonnulls("magic_link_tokens"."intent_invited_by_user_id", "magic_link_tokens"."intent_invited_as") = 0 AND ("magic_link_tokens"."intent_profile" IS NULL OR "magic_link_tokens"."intent_profile_nonce_hash" IS NOT NULL)
        WHEN 'invite' THEN num_nulls("magic_link_tokens"."intent_host", "magic_link_tokens"."intent_tenant_id", "magic_link_tokens"."intent_role", "magic_link_tokens"."intent_plugin_id", "magic_link_tokens"."intent_invited_by_user_id", "magic_link_tokens"."intent_invited_as") = 0 AND num_nonnulls("magic_link_tokens"."intent_profile", "magic_link_tokens"."intent_profile_nonce_hash") = 0
        ELSE num_nonnulls("magic_link_tokens"."intent_kind", "magic_link_tokens"."intent_host", "magic_link_tokens"."intent_tenant_id", "magic_link_tokens"."intent_role", "magic_link_tokens"."intent_plugin_id", "magic_link_tokens"."intent_invited_by_user_id", "magic_link_tokens"."intent_invited_as", "magic_link_tokens"."intent_profile", "magic_link_tokens"."intent_profile_nonce_hash") = 0
      END);