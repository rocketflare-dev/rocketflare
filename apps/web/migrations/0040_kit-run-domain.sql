ALTER TABLE "agent_runs" ADD COLUMN "domain" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "domain" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
-- A constant default is a catalog change, not a table rewrite, so both columns are instant on any
-- size of table and every existing row reads 'core' — right for every conversation and every
-- built-in agent. A unit's agent key is '<unit id>.<name>' (a unit id holds no dot), so its runs
-- take the prefix; only those rows are rewritten.
UPDATE "agent_runs" SET "domain" = split_part("agent_key", '.', 1) WHERE strpos("agent_key", '.') > 0;
