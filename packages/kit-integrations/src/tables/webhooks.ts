/**
 * Inbound webhooks' tables. Both are tenant-scoped and call `tenantIsolation()`. The contracts:
 * `@rocketflare/kit-contracts/integrations` ("Inbound webhooks").
 *
 * - `integration_webhook_endpoints` — one URL a vendor sends a connection's deliveries to
 *   (`endpoint` mode). Its id is the URL's last segment: a v4 uuid from Postgres's
 *   `gen_random_uuid()` (122 bits from its strong random source), so unguessable, and the only
 *   thing that names the organisation and the connection. It only routes: the signature is still
 *   checked against the endpoint's own secret. Its secret is sealed bound to the row (`webhookSecretAad`); a rotation moves the
 *   current one to `previous_secret_enc`, which verifies until `previous_secret_valid_until`. The
 *   vendor's subscription id and expiry are kept for a vendor whose subscriptions expire. Removing
 *   the connection removes its endpoints (composite foreign key, cascade).
 * - `integration_inbox` — one row per delivery received, verified before it is written. The
 *   vendor's delivery id is unique per endpoint, or per integration for an `app` delivery, so a
 *   retry is the same row. `event_ids` are the `plugin_events` it became; a run started by one has
 *   it as `agent_runs.trigger_event_id`: the thread from delivery to run.
 *
 * **The payload is kept, for the retention period only.** Replay runs `toEvents` again on what was
 * received, and most vendors cannot send a delivery again on request, so without the body there is
 * no Replay. It is vendor data, so it is bounded: the receiving route caps its size, no response
 * returns it (the admin sees ids, status and the reason, not the vendor's content), headers are
 * never stored, and the nightly prune deletes the whole row after `INTEGRATIONS_RETENTION_DAYS`
 * (default 30), as it does the counters. A connection removed takes its deliveries with it.
 */
import type { IntegrationInboxStatus } from '@rocketflare/kit-contracts/integrations'
import { tenantRef } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { tenants } from '@rocketflare/kit-core/schema'
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { integrationConnections } from './integrations'

export const integrationWebhookEndpoints = pgTable(
  'integration_webhook_endpoints',
  {
    /** The URL's last segment: random, never a sequence a caller could walk. */
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** Repeated from the connection so a row's own fields carry its ability check. */
    integrationId: text('integration_id').notNull(),
    connectionId: uuid('connection_id').notNull(),
    /** Sealed with `webhookSecretAad(id)`; `secret_kid` is the key that sealed it. */
    secretEnc: text('secret_enc').notNull(),
    secretKid: text('secret_kid'),
    /** The secret before the last rotation, sealed the same way, while the overlap runs. */
    previousSecretEnc: text('previous_secret_enc'),
    previousSecretKid: text('previous_secret_kid'),
    /** The cut-over: after it the previous secret no longer verifies. */
    previousSecretValidUntil: timestamp('previous_secret_valid_until', { withTimezone: true }),
    /** The vendor's id for its subscription to this URL, and when it lapses unless renewed. */
    subscriptionId: text('subscription_id'),
    subscriptionExpiresAt: timestamp('subscription_expires_at', { withTimezone: true }),
    /** When the subscription was made or last renewed: its lifetime is `expires - started`. */
    subscriptionStartedAt: timestamp('subscription_started_at', { withTimezone: true }),
    /**
     * The single-flight claim on talking to the vendor about this endpoint (subscribe, renew,
     * rotate): the caller whose conditional update wins holds it until `claim_expires_at`, so a
     * holder that died stops blocking. A column on the row, never a `Map`.
     */
    claimedBy: text('claimed_by'),
    claimExpiresAt: timestamp('claim_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
  },
  table => [
    foreignKey({
      columns: [table.tenantId, table.connectionId],
      foreignColumns: [integrationConnections.tenantId, integrationConnections.id],
      name: 'integration_webhook_endpoints_connection_fk',
    }).onDelete('cascade'),
    // The inbox points at `(tenant_id, id)`, so a delivery cannot name another tenant's endpoint. A
    // constraint in the CREATE TABLE, not an index after it, so the inbox's key never comes first.
    unique('integration_webhook_endpoints_tenant_id_key').on(table.tenantId, table.id),
    // One endpoint per connection: a reconnect finds it again, and two connects cannot make two.
    uniqueIndex('integration_webhook_endpoints_connection_idx').on(
      table.tenantId,
      table.connectionId
    ),
    // The renewal cron's question: which subscriptions lapse soon.
    index('integration_webhook_endpoints_expiry_idx')
      .on(table.tenantId, table.subscriptionExpiresAt)
      .where(sql`${table.subscriptionExpiresAt} IS NOT NULL`),
    check(
      'integration_webhook_endpoints_previous_chk',
      sql`(${table.previousSecretEnc} IS NULL) = (${table.previousSecretValidUntil} IS NULL)`
    ),
    tenantIsolation('integration_webhook_endpoints'),
  ]
)

export const integrationInbox = pgTable(
  'integration_inbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** Always set: an `app` delivery has no endpoint, and the admin's list is per integration. */
    integrationId: text('integration_id').notNull(),
    /** The endpoint it came to; null for an `app` delivery. */
    endpointId: uuid('endpoint_id'),
    /** The connection it is for; null for an `app` delivery not yet matched to one. */
    connectionId: uuid('connection_id'),
    /** The vendor's id for the delivery, the same on every retry: the dedupe key. */
    deliveryId: text('delivery_id').notNull(),
    status: text('status').$type<IntegrationInboxStatus>().notNull().default('received'),
    /** What went wrong and what to do, in plain words. Never the payload or a secret. */
    failureReason: text('failure_reason'),
    /** The `plugin_events` rows it became. */
    eventIds: uuid('event_ids').array().notNull().default([]),
    /** The verified body, parsed; kept for Replay and deleted with the row at retention. */
    payload: jsonb('payload').$type<unknown>().notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  table => [
    foreignKey({
      columns: [table.tenantId, table.endpointId],
      foreignColumns: [integrationWebhookEndpoints.tenantId, integrationWebhookEndpoints.id],
      name: 'integration_inbox_endpoint_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.tenantId, table.connectionId],
      foreignColumns: [integrationConnections.tenantId, integrationConnections.id],
      name: 'integration_inbox_connection_fk',
    }).onDelete('cascade'),
    // A retry of a delivery is the same row: per endpoint, or per integration for an `app` one.
    uniqueIndex('integration_inbox_endpoint_delivery_idx')
      .on(table.tenantId, table.endpointId, table.deliveryId)
      .where(sql`${table.endpointId} IS NOT NULL`),
    uniqueIndex('integration_inbox_app_delivery_idx')
      .on(table.tenantId, table.integrationId, table.deliveryId)
      .where(sql`${table.endpointId} IS NULL`),
    index('integration_inbox_integration_idx').on(
      table.tenantId,
      table.integrationId,
      table.receivedAt
    ),
    index('integration_inbox_connection_idx').on(
      table.tenantId,
      table.connectionId,
      table.receivedAt
    ),
    index('integration_inbox_received_idx').on(table.tenantId, table.receivedAt),
    check(
      'integration_inbox_status_chk',
      sql`${table.status} IN ('received', 'processed', 'failed')`
    ),
    // An endpoint names its connection, so an endpoint delivery always has one.
    check(
      'integration_inbox_endpoint_connection_chk',
      sql`${table.endpointId} IS NULL OR ${table.connectionId} IS NOT NULL`
    ),
    tenantIsolation('integration_inbox'),
  ]
)

export type IntegrationWebhookEndpointRow = typeof integrationWebhookEndpoints.$inferSelect
export type IntegrationInboxRow = typeof integrationInbox.$inferSelect
