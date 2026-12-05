ALTER TABLE "audit_events" ADD COLUMN "actor_kind" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_unit" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_via" text;--> statement-breakpoint
ALTER TABLE "activity_events" ADD COLUMN "actor_kind" text;--> statement-breakpoint
ALTER TABLE "activity_events" ADD COLUMN "actor_unit" text;--> statement-breakpoint
ALTER TABLE "activity_events" ADD COLUMN "actor_via" text;