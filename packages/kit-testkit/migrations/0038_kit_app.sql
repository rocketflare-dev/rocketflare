ALTER TABLE "knowledge_facts" ADD COLUMN "set_by" uuid;--> statement-breakpoint
ALTER TABLE "knowledge_facts" ADD COLUMN "decision" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge_facts" ADD CONSTRAINT "knowledge_facts_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;