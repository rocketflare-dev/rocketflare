/**
 * `agent_runs` — one row per agent run: the durable claim record behind `AGENT_RUN_WORKFLOW`.
 * A row is inserted `queued` BEFORE the Workflow instance is created (id = run id); the `claim`
 * step flips it to `running` with `UPDATE … WHERE status IN ('queued','running') RETURNING` — the
 * row IS the idempotency gate, so a retried step re-claims and a settled row is a no-op.
 * `agent_runs_active_exclusive_idx` (partial unique on `(tenant_id, agent_key, concurrency_key)`
 * while active, for rows WITH a key) is the **exclusive** guarantee: a second enqueue into the same
 * slot while one is queued/running fails at the database, never in memory. `concurrency_key` is
 * the slot — `''` for an `exclusive` agent (one per tenant), a caller's key to narrow it (one
 * active run per key), NULL for a non-exclusive run (no slot: any number may be active at once).
 * `cancelRequestedAt` is the cooperative cancel flag the run polls between turns.
 * `input`/`output` are jsonb so a retry re-reads the payload from the row, not a message, and
 * `checkpoint` is where a retried step picks the tool loop back up instead of replaying it.
 */

import type { RowVisibility } from '@rocketflare/kit-contracts/org/domain-grants'
import type { AgentKey, AgentRunStatus } from '@rocketflare/kit-contracts/registry/agents'
import { ACTIVE_RUN_STATUSES } from '@rocketflare/kit-contracts/registry/agents'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { relations, sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/** Mirrors `agentRunStatusSchema` in `@rocketflare/shared/ai/agents`; text so a new state is no migration. */
export const AGENT_RUN_STATUS_VALUES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'awaiting_input',
] as const satisfies readonly AgentRunStatus[]

/**
 * `'queued', 'running', 'awaiting_input'` as SQL literals, derived from the shared list rather than
 * typed out, so the index predicate and `ACTIVE_RUN_STATUSES` cannot drift. `sql.raw` because this
 * renders into DDL: a bound parameter is not a thing a partial index predicate can hold.
 */
const ACTIVE_STATUS_LITERALS = ACTIVE_RUN_STATUSES.map(status => `'${status}'`).join(', ')

export const agentRuns = pgTable(
  'agent_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** Text, not an enum: a new agent gains run history without a schema change. */
    agentKey: text('agent_key').$type<AgentKey>().notNull(),
    status: text('status', { enum: AGENT_RUN_STATUS_VALUES }).notNull().default('queued'),
    input: jsonb('input').notNull(),
    output: jsonb('output'),
    /** Failure message when `failed`. NULL on a cancel — that is a status, not a message. */
    error: text('error'),
    /**
     * What the run has durably done so far (`ctx.committed(value)`), kept whatever the run's end:
     * a failed or cancelled run carries it, so a page can say what was saved before it failed.
     * One value, replaced by each call while the run is active; NULL when nothing was recorded.
     */
    committed: jsonb('committed'),
    requestedByUserId: uuid('requested_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** The Workflow instance id (deterministic = the run id). Unique so a probe maps back 1:1. */
    instanceId: text('instance_id').unique(),
    /** Execute attempts started; the Workflow step retry re-claims and increments it. */
    attempt: integer('attempt').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** Cooperative cancel flag: set by the route, read by the run between turns. */
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    /**
     * Resume point for a retried `execute` step: the tool loop's transcript, turns spent and tokens
     * billed so far (`ToolLoopCheckpoint`). Scratch space, not a record — every terminal settle
     * clears it, and a row that fails to parse on read starts the run fresh rather than failing it.
     * Untyped on purpose: it is internal runtime state with no kit-contracts contract, and
     * `db/schema` must not import from `api/services`. Validated in `runs/internal/runs.ts`.
     */
    checkpoint: jsonb('checkpoint'),
    /**
     * The run's OTLP trace id — derived from the run id (`traceIdForRun`), so every Workflow
     * step lands in one trace without carrying anything; stored so a reader need not know the rule.
     */
    traceId: text('trace_id'),
    /**
     * The exclusive SLOT this run holds while active, written by `enqueueRun` because a partial
     * index can only read the row it indexes: `''` = the whole tenant (an `exclusive` agent),
     * `<caller key>` = one active run per key, NULL = none (runs freely).
     */
    concurrencyKey: text('concurrency_key'),
    /** The `POST /runs/batch` call that created the row — `GET /runs?batchId=`. */
    batchId: uuid('batch_id'),
    /**
     * The plugin event that started the run, by name and `plugin_events` id — NULL for a run
     * a person or a job started. A plain uuid with NO foreign key: the event row is pruned after
     * `EVENTS_RETENTION_DAYS`, and the run's record of what started it must outlive it.
     */
    triggerEvent: text('trigger_event'),
    triggerEventId: uuid('trigger_event_id'),
    /**
     * A person submitted `input` through `POST /api/agents/runs` (or `/runs/batch`), so the URLs in
     * it are theirs — `ToolCtx.requesterUrls`. False for a run a plugin or an event started, whose
     * input may carry text from an email, a page or a webhook.
     */
    inputFromRequester: boolean('input_from_requester').notNull().default(false),
    /**
     * The agent's `meta.version` this run executes under — set at enqueue, moved forward when a
     * resume finds a newer one and the agent's `onVersionChange` lets it continue.
     */
    agentVersion: integer('agent_version').notNull().default(1),
    /** The Worker deployment (`[version_metadata]` id) the run last executed on; NULL without it. */
    workerVersionId: text('worker_version_id'),
    /**
     * The run that spawned this one (`ctx.spawn`). A child is reached through its parent — it is
     * left out of the runs list — and goes with it.
     */
    parentRunId: uuid('parent_run_id').references((): AnyPgColumn => agentRuns.id, {
      onDelete: 'cascade',
    }),
    /**
     * A per-run cap that overrides the agent's `meta.budget` where it is LOWER: a child's share of
     * what its parent had left when it was spawned. NULL for every other run.
     */
    budget: jsonb('budget').$type<{ maxTokens?: number; maxCostUsd?: number }>(),
    /**
     * The unit that owns the agent — `core` for a built-in agent, else the plugin's or domain's id —
     * stamped at enqueue from the registry, never re-derived on read, so a run keeps the domain it
     * started in. Who may see a run beyond its requester is an admin IN this unit
     * (`isAdminLevel(auth, run.domain)`). Defaulted so a fixture that inserts a run needs nothing.
     */
    domain: text('domain').notNull().default('core'),
    /**
     * `tenant` | `groups` — stamped at creation from the unit's access mode in this organisation
     * (`@rocketflare/kit-core/org/internal/domain-settings`), never re-derived, so restricting or
     * opening a unit later never changes who sees an old run. `groups`: the requester sees it only
     * while they hold a grant in `domain` (admins as before). Defaulted so a fixture that inserts
     * one needs nothing.
     */
    visibility: text('visibility').$type<RowVisibility>().notNull().default('tenant'),
    /**
     * The record the run is ABOUT (`runSubjectSchema`): a unit's entity name (`example-sales:leads`)
     * and the app's own key for the record — opaque text, not a uuid. Both NULL for a run about
     * nothing. A label: it grants nothing, and every read of it goes through the run's visibility.
     */
    /**
     * The person an event-started run acts AS on integrations (`AgentEventTrigger.actAs`). The run
     * stays a system run; this grants no access, and an integration call uses the person's own
     * connection only under their recorded consent (`integration_act_as_consents`). NULL: nobody.
     */
    actAsUserId: uuid('act_as_user_id').references(() => users.id, { onDelete: 'set null' }),
    subjectType: text('subject_type'),
    subjectId: text('subject_id'),
    ...timestamps(),
  },
  table => [
    index('agent_runs_tenant_agent_status_idx').on(table.tenantId, table.agentKey, table.status),
    index('agent_runs_tenant_created_idx').on(table.tenantId, table.createdAt.desc()),
    // The EXCLUSIVE guarantee: at most one active run per (tenant, agent, slot), by the
    // database. A row with no slot (NULL `concurrency_key`, a non-exclusive agent — one person's
    // conversation, where two people at once is the normal case) is outside it.
    // The predicate is `ACTIVE_RUN_STATUSES`, which INCLUDES `awaiting_input`: a run parked on a
    // human is still *the* active run for that agent, and a narrower predicate would let a second
    // enqueue slip past the guarantee while the first waits for an answer. It is deliberately wider
    // than `CLAIMABLE_RUN_STATUSES`, which the claim step uses.
    uniqueIndex('agent_runs_active_exclusive_idx')
      .on(table.tenantId, table.agentKey, table.concurrencyKey)
      .where(
        sql`${table.status} IN (${sql.raw(ACTIVE_STATUS_LITERALS)}) AND ${table.concurrencyKey} IS NOT NULL`
      ),
    // The per-tenant concurrency cap counts active rows on every enqueue.
    index('agent_runs_tenant_status_idx').on(table.tenantId, table.status),
    index('agent_runs_tenant_batch_idx')
      .on(table.tenantId, table.batchId)
      .where(sql`${table.batchId} IS NOT NULL`),
    // Led by the parent, not the organisation: deleting a run makes Postgres look for its children by
    // this column alone, and an index that starts with another is a scan of the table for each run.
    index('agent_runs_parent_idx')
      .on(table.parentRunId)
      .where(sql`${table.parentRunId} IS NOT NULL`),
    // `GET /runs?subjectType=&subjectId=`, and a record's page listing the runs about it.
    index('agent_runs_tenant_subject_idx')
      .on(table.tenantId, table.subjectType, table.subjectId)
      .where(sql`${table.subjectType} IS NOT NULL`),
    tenantIsolation('agent_runs'),
  ]
)

export const agentRunsRelations = relations(agentRuns, ({ one }) => ({
  tenant: one(tenants, { fields: [agentRuns.tenantId], references: [tenants.id] }),
  requestedBy: one(users, { fields: [agentRuns.requestedByUserId], references: [users.id] }),
}))

export type AgentRunRow = typeof agentRuns.$inferSelect
export type NewAgentRunRow = typeof agentRuns.$inferInsert
