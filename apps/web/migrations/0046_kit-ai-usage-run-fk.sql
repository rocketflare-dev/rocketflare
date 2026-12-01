-- kit-agents SQL supplement 'ai-usage-agent-run-fk' (src/db/schema/pkg/agents-supplements.ts).
-- drizzle-kit wrote DROP CONSTRAINT here when ai_usage stopped declaring the foreign key to
-- agent_runs; the constraint stays, owned by kit-agents, so this creates it only where missing.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_usage_agent_run_id_agent_runs_id_fk' AND conrelid = '"public"."ai_usage"'::regclass
  ) THEN
    ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk" FOREIGN KEY ("agent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;
