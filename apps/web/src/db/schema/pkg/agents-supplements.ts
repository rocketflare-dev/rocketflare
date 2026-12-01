/**
 * kit-agents' SQL supplements: schema the drizzle table definitions cannot declare, which kit-agents
 * keeps in the database itself.
 *
 * One today: the foreign key from `ai_usage.agent_run_id` to `agent_runs.id`. `ai_usage` is
 * kit-ai's table and `agent_runs` kit-agents', a package above it, so kit-ai's table definition may
 * not import `agentRuns` to write `.references()`. The constraint is unchanged (same name, column
 * and `ON DELETE SET NULL`); only its declaration moved here. drizzle-kit no longer knows it, so it
 * never generates SQL for it, and the migration that took it out of drizzle's snapshot
 * (`migrations/0046_kit-ai-usage-run-fk.sql`) runs exactly this statement instead of dropping it.
 *
 * Each `sql` is idempotent: it creates the object only where it is missing, so it runs unchanged on
 * a database that has it (every database migrated before the move) and on one that does not.
 * `tests/api/schema-supplements.test.ts` checks the migrated database holds each one.
 */

/** The constraint's name: drizzle-kit's own, as `.references()` generated it. */
export const AI_USAGE_AGENT_RUN_FK = 'ai_usage_agent_run_id_agent_runs_id_fk'

export interface SqlSupplement {
  /** Stable name, as a migration would carry it. */
  readonly name: string
  readonly sql: string
}

export const AGENTS_SQL_SUPPLEMENTS: readonly SqlSupplement[] = [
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
]
