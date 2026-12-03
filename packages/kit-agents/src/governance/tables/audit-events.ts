/**
 * `audit_events` — the agent audit record: every settled run, decision, tool call and approval,
 * and every admin change to who may use a unit, whether it is on and what it may spend. Kept for
 * `AGENT_AUDIT_RETENTION_DAYS` (190) by the nightly prune, and by nothing else:
 *
 * - **No foreign key to the run, the user or anything but the tenant.** The transcript is pruned
 *   after 30 days, a run can go with its parent, an account can be deleted — the record of what
 *   happened outlives all of them. The tenant cascade is the one way out besides retention: a
 *   deleted organisation takes its record with it.
 * - **Digests, not content.** A tool call's arguments and result are SHA-256 digests unless the
 *   deployment opts in (`AGENT_AUDIT_FULL_ARGS`); `data` never holds a credential.
 * - **`dedupe_key` makes a retried write a no-op** — a Workflow step that settles a run twice, a
 *   decision re-read on a resume. `UNIQUE (tenant_id, dedupe_key)`; NULL for a row that is a new
 *   event every time (each tool execution is one).
 *
 * `type` is text over `AUDIT_EVENT_TYPES` (`@rocketflare/kit-contracts/ai/audit`), so a new event
 * type is a contract change, not a migration.
 */
import type { AuditEventData, AuditEventType } from '@rocketflare/kit-contracts/ai/audit'
import { tenantRef } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import type { ActorKind, ActorVia } from '@rocketflare/kit-core/permissions/internal/actor'
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    type: text('type').$type<AuditEventType>().notNull(),
    /** Who did it — a plain uuid, so deleting the account never rewrites the record. */
    actorUserId: uuid('actor_user_id'),
    /** The run it belongs to — a plain uuid: the record outlives the run. */
    runId: uuid('run_id'),
    agentKey: text('agent_key'),
    domain: text('domain'),
    data: jsonb('data').$type<AuditEventData>().notNull().default({}),
    dedupeKey: text('dedupe_key'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Who it acted as (`@rocketflare/kit-core/permissions/internal/actor`): `person`, `system` or
     * `public`; with the unit of a system actor and the credential of a person. NULL for a row
     * written before the columns existed, or by a writer handed no actor.
     */
    actorKind: text('actor_kind').$type<ActorKind>(),
    actorUnit: text('actor_unit'),
    actorVia: text('actor_via').$type<ActorVia>(),
  },
  table => [
    // The export's keyset order, and the nightly prune's cutoff.
    index('audit_events_tenant_at_idx').on(table.tenantId, table.at, table.id),
    index('audit_events_tenant_run_idx').on(table.tenantId, table.runId),
    uniqueIndex('audit_events_tenant_dedupe_idx').on(table.tenantId, table.dedupeKey),
    tenantIsolation('audit_events'),
  ]
)

export type AuditEventRow = typeof auditEvents.$inferSelect
export type NewAuditEventRow = typeof auditEvents.$inferInsert
