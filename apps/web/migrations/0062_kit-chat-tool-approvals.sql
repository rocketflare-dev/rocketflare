CREATE TABLE "chat_tool_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"tool_call_id" text NOT NULL,
	"tool_name" text NOT NULL,
	"unit" text NOT NULL,
	"reason" text NOT NULL,
	"message" text NOT NULL,
	"input" jsonb NOT NULL,
	"input_digest" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"answered_by_user_id" uuid,
	"failed" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_tool_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_tool_approvals" ADD CONSTRAINT "chat_tool_approvals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_tool_approvals" ADD CONSTRAINT "chat_tool_approvals_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_tool_approvals" ADD CONSTRAINT "chat_tool_approvals_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_tool_approvals" ADD CONSTRAINT "chat_tool_approvals_answered_by_user_id_users_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_tool_approvals_conversation_call_idx" ON "chat_tool_approvals" USING btree ("conversation_id","tool_call_id");--> statement-breakpoint
CREATE INDEX "chat_tool_approvals_tenant_conversation_idx" ON "chat_tool_approvals" USING btree ("tenant_id","conversation_id","status");--> statement-breakpoint
CREATE POLICY "chat_tool_approvals_tenant_isolation" ON "chat_tool_approvals" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);