CREATE TABLE "native_sign_in_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code_hash" text NOT NULL,
	"challenge" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"session_id" uuid NOT NULL,
	"selected_tenant_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "native_sign_in_codes_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
ALTER TABLE "user_sessions" ADD COLUMN "sso_plugin_id" text;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD COLUMN "sso_connection_id" text;--> statement-breakpoint
ALTER TABLE "native_sign_in_codes" ADD CONSTRAINT "native_sign_in_codes_session_id_user_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."user_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "native_sign_in_codes" ADD CONSTRAINT "native_sign_in_codes_selected_tenant_id_tenants_id_fk" FOREIGN KEY ("selected_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "native_sign_in_codes_session_idx" ON "native_sign_in_codes" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "native_sign_in_codes_expires_idx" ON "native_sign_in_codes" USING btree ("expires_at");