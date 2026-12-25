CREATE TABLE "chat_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stop_requested_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "chat_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "context_kind" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "context_ref" jsonb;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "context_key" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "context_hint" jsonb;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "stop_reason" text;--> statement-breakpoint
ALTER TABLE "chat_runs" ADD CONSTRAINT "chat_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_runs" ADD CONSTRAINT "chat_runs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_runs_tenant_conversation_idx" ON "chat_runs" USING btree ("tenant_id","conversation_id");--> statement-breakpoint
CREATE POLICY "chat_runs_tenant_isolation" ON "chat_runs" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);