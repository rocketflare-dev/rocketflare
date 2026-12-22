/**
 * Outbound webhooks' tables. Both are tenant-scoped and call `tenantIsolation()`. The contracts:
 * `@rocketflare/kit-contracts/integrations` ("Outbound webhooks").
 *
 * - `integration_outbound_state` — an admin's switch for one declared webhook, per installation
 *   (an organisation and an integration) and key. **A webhook with no row is off**, and a row made
 *   by turning it on says so: the developer declares the webhooks, the table holds only what an
 *   admin or the failure count changed. It also holds the failure streak and why the kit turned
 *   the webhook off. No foreign key: the key names a declaration in code, and the installation
 *   is the pair `(tenant_id, integration_id)`, as in the inbox.
 * - `integration_deliveries` — the outbox and the log, one row per event, connection and webhook.
 *   The event id is part of the key, so an event delivered twice is one row. **It keeps a digest of
 *   what was sent (`digest`, the SHA-256 of the body), never the payload**: a row says that it
 *   went, when and what the target answered, and what went out is rebuilt from the event by the
 *   handler on Replay. The nightly prune deletes a row after `INTEGRATIONS_RETENTION_DAYS`. A
 *   connection removed takes its deliveries with it (composite foreign key, cascade).
 */
import type { IntegrationOutboundStatus } from '@rocketflare/kit-contracts/integrations'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { tenants, users } from '@rocketflare/kit-core/schema'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { integrationConnections } from './integrations'

export const integrationOutboundState = pgTable(
  'integration_outbound_state',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    integrationId: text('integration_id').notNull(),
    /** The declaration's key inside the integration. */
    key: text('key').notNull(),
    /** Off by default: it sends data out of the app, so an admin chooses. */
    enabled: boolean('enabled').notNull().default(false),
    /** Tries that failed in a row; a success sets it to 0. */
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    /** In plain words, when the kit turned it off after too many failures. */
    disabledReason: text('disabled_reason'),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    /** Who last turned it on or off by hand; null when the kit did. */
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    // One row per installation per key.
    uniqueIndex('integration_outbound_state_key_idx').on(
      table.tenantId,
      table.integrationId,
      table.key
    ),
    check('integration_outbound_state_failures_chk', sql`${table.consecutiveFailures} >= 0`),
    tenantIsolation('integration_outbound_state'),
  ]
)

export const integrationDeliveries = pgTable(
  'integration_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** Repeated from the connection so a row's own fields carry its ability check. */
    integrationId: text('integration_id').notNull(),
    connectionId: uuid('connection_id').notNull(),
    key: text('key').notNull(),
    /** The `plugin_events` row it follows. No foreign key: events are pruned on their own clock. */
    eventId: uuid('event_id').notNull(),
    status: text('status').$type<IntegrationOutboundStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastStatusCode: integer('last_status_code'),
    /** What went wrong, in plain words. Never the payload, a URL with a secret or a credential. */
    lastError: text('last_error'),
    /** SHA-256 (hex) of the body last sent; null before the first try. Never the body. */
    digest: text('digest'),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    foreignKey({
      columns: [table.tenantId, table.connectionId],
      foreignColumns: [integrationConnections.tenantId, integrationConnections.id],
      name: 'integration_deliveries_connection_fk',
    }).onDelete('cascade'),
    // An event reaches a webhook of a connection once: a redelivery of the event is this row.
    uniqueIndex('integration_deliveries_event_idx').on(
      table.tenantId,
      table.connectionId,
      table.key,
      table.eventId
    ),
    index('integration_deliveries_integration_idx').on(
      table.tenantId,
      table.integrationId,
      table.createdAt
    ),
    index('integration_deliveries_connection_idx').on(
      table.tenantId,
      table.connectionId,
      table.createdAt
    ),
    // The retry sweep's question: which pending rows are due.
    index('integration_deliveries_retry_idx')
      .on(table.tenantId, table.nextRetryAt)
      .where(sql`${table.status} = 'pending'`),
    check(
      'integration_deliveries_status_chk',
      sql`${table.status} IN ('pending', 'sent', 'failed')`
    ),
    check('integration_deliveries_attempts_chk', sql`${table.attempts} >= 0`),
    tenantIsolation('integration_deliveries'),
  ]
)

export type IntegrationOutboundStateRow = typeof integrationOutboundState.$inferSelect
export type IntegrationDeliveryRow = typeof integrationDeliveries.$inferSelect
