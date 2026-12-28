ALTER TABLE "documents" ADD COLUMN "written_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_facts" ADD COLUMN "valid_from_set" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Until now a document was dated by when it was added, and so were the facts read from it.
UPDATE "documents" SET "written_at" = "created_at";
