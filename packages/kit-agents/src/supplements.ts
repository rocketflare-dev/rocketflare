/**
 * kit-agents' SQL supplements: schema the drizzle table definitions cannot declare, which kit-agents
 * keeps in the database itself (`@rocketflare/kit-core/db/supplements` says what one may be and
 * how an author writes it). `pnpm db:migrate` applies them after the migrations on every run,
 * because `./schema.ts` exports them into the app's schema barrel.
 *
 * One today: the foreign key from `ai_usage.agent_run_id` to `agent_runs.id`. `ai_usage` is
 * kit-ai's table and `agent_runs` kit-agents', a package above it, so kit-ai's table definition may
 * not import `agentRuns` to write `.references()`. The constraint is unchanged (same name, column
 * and `ON DELETE SET NULL`); only its declaration moved here. drizzle-kit no longer knows it, so it
 * never generates SQL for it; the migration that took it out of drizzle's snapshot
 * (`migrations/0046_kit-ai-usage-run-fk.sql`) runs this same statement instead of dropping it.
 */
import { sqlSupplements } from '@rocketflare/kit-core/db/supplements'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/internal/kit-unit-ids'

/** The constraint's name: drizzle-kit's own, as `.references()` generated it. */
export const AI_USAGE_AGENT_RUN_FK = 'ai_usage_agent_run_id_agent_runs_id_fk'

export const AGENTS_SQL_SUPPLEMENTS = sqlSupplements(KIT_UNIT_IDS.agents, [
  {
    name: 'ai-usage-agent-run-fk',
    sql: `DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = '${AI_USAGE_AGENT_RUN_FK}' AND conrelid = '"public"."ai_usage"'::regclass
  ) THEN
    ALTER TABLE "ai_usage" ADD CONSTRAINT "${AI_USAGE_AGENT_RUN_FK}" FOREIGN KEY ("agent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;`,
  },
])
