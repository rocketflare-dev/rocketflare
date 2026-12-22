/**
 * The agent audit record — what a tenant's agents did, and who changed the rules they run under,
 * kept for `AGENT_AUDIT_RETENTION_DAYS` (190) whatever happens to the transcript. Read back as
 * NDJSON from `GET /api/agents/audit/export` (admin) and the CLI's `agents audit export|list`.
 *
 * One line per event, then ONE trailer line (`{ "end": true, "count": n }`) that proves the
 * export finished: a stream cut short has no trailer. A failure after the first line ends the
 * stream with `{ "error": … }` instead.
 *
 * Arguments and results are SHA-256 digests unless the deployment sets
 * `AGENT_AUDIT_FULL_ARGS=true`, so a six-month store holds no tool input by default.
 */
import { z } from 'zod'
import { actorRecordFields } from '../activity'

/**
 * The closed set of event types. Text in the database, so a new type is a contract change here,
 * not a migration.
 *
 * - `run.settled` — the run row when it settled: agent, unit, status, requester, timing, spend
 * - `decision.made` — a `ctx.decide` answer: inputs hash, questions hash, answers, model
 * - `tool.called` — a tool call an agent made: name, args digest, result digest, who approved it
 * - `approval.settled` — a person answered an ask (or it expired)
 * - `domain_settings.changed`, `domain_grant.set|removed`, `budget_override.set|removed` — an admin
 *   changed who may use a unit, whether it is on, or what it may spend
 * - `autonomy.changed` — an admin set or removed an autonomy limit on an agent or a unit:
 *   `{ scope, key, from, to }`, each `'approve' | 'suggest' | null` (null = no limit)
 * - `run.refused` — RESERVED for the governance checks: the runtime refusing to start a run whose
 *   tool set fails a check. Nothing writes it yet; the type is here so a writer needs no contract
 *   change
 * - `integration.connected|disconnected|removed|rotated` — a connection was made (or reconnected),
 *   had its credential deleted, was removed, or had a secret rotated: `{ integrationId,
 *   connectionId, ownerType, ownerUserId }`. Never a credential
 * - `integration.act_as_set` — a person granted or withdrew an `actAs` on a trigger: `{ triggerKey,
 *   granted }`
 * - `integration.outbound_toggled` — an admin turned a declared outbound webhook on or off
 *   (`integrationOutboundToggledSchema`: the webhook and the switch before)
 * - `integration.mcp_exposure_changed` — an admin changed a remote MCP server's trust or exposed tools
 * - `integration.webhook_replayed` — an admin ran a received delivery again
 *   (`integrationWebhookReplayedSchema`: ids and the status before, never the payload)
 * - `integration.webhook_secret_rotated` — an admin rotated a webhook endpoint's secret
 *   (`integrationWebhookSecretRotatedSchema`: the endpoint and the overlap's end, never a secret)
 *
 * An integration's tool call is a `tool.called`, its data enriched with `integration`,
 * `connectionId`, `connectionOwner` and `actingAs`: one record, never a second row.
 */
export const AUDIT_EVENT_TYPES = [
  'run.settled',
  'decision.made',
  'tool.called',
  'approval.settled',
  'domain_settings.changed',
  'domain_grant.set',
  'domain_grant.removed',
  'budget_override.set',
  'budget_override.removed',
  'autonomy.changed',
  'run.refused',
  'integration.connected',
  'integration.disconnected',
  'integration.removed',
  'integration.rotated',
  'integration.act_as_set',
  'integration.outbound_toggled',
  'integration.mcp_exposure_changed',
  'integration.webhook_replayed',
  'integration.webhook_secret_rotated',
] as const
const auditEventTypeSchema = z.enum(AUDIT_EVENT_TYPES)
export type AuditEventType = z.infer<typeof auditEventTypeSchema>

/** The type-specific payload. Loose on purpose: each writer owns its shape, documented above. */
const auditEventDataSchema = z.record(z.string(), z.unknown())
export type AuditEventData = z.infer<typeof auditEventDataSchema>

export const auditEventSchema = z.object({
  id: z.string().uuid(),
  type: auditEventTypeSchema,
  at: z.coerce.date(),
  /** Who did it; null for the system (a cron, an agent acting with no requester). */
  actorUserId: z.string().uuid().nullable(),
  /** The actor's email when the account still exists — the id outlives it. */
  actorEmail: z.string().nullable(),
  runId: z.string().uuid().nullable(),
  agentKey: z.string().nullable(),
  /** The unit (`core`, a plugin's or a domain's id) the event belongs to, when it has one. */
  domain: z.string().nullable(),
  data: auditEventDataSchema,
  ...actorRecordFields,
})
export type AuditEvent = z.infer<typeof auditEventSchema>

/** The last line of a complete export. */
export const auditExportEndSchema = z.object({ end: z.literal(true), count: z.number().int() })
/** The last line of an export that failed after it started. */
export const auditExportErrorSchema = z.object({ error: z.string() })

export const auditExportLineSchema = z.union([
  auditEventSchema,
  auditExportEndSchema,
  auditExportErrorSchema,
])
export type AuditExportLine = z.infer<typeof auditExportLineSchema>

/** Lines a `limit`ed export may ask for — `agents audit list`. An unlimited export streams all. */
export const AUDIT_EXPORT_MAX_LIMIT = 10_000

export const auditExportQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    type: auditEventTypeSchema.optional(),
    runId: z.string().uuid().optional(),
    /** Newest first and capped when given (a recent listing); oldest first and complete without. */
    limit: z.coerce.number().int().min(1).max(AUDIT_EXPORT_MAX_LIMIT).optional(),
  })
  .refine(q => !q.from || !q.to || q.from <= q.to, {
    message: '`from` must not be after `to`',
    path: ['from'],
  })
export type AuditExportQuery = z.infer<typeof auditExportQuerySchema>

export const AUDIT_EXPORT_CONTENT_TYPE = 'application/x-ndjson; charset=utf-8'
