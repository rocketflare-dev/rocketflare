/**
 * The audit record's retention, run nightly by kit-agents' unit (`../unit.ts`). Its own module,
 * beside the record (`./audit.ts`), and not public: only the unit's cron calls it.
 */
import { affected } from '@rocketflare/kit-core/db/client'
import { lt } from 'drizzle-orm'
import type { AgentsDatabase } from '../internal/database'
import { auditEvents } from './tables/audit-events'

/**
 * Drop audit events older than `AGENT_AUDIT_RETENTION_DAYS` (190). ONE statement across every
 * tenant, like the span prune: the cutoff is answered from the `(tenant_id, at)` index, and one
 * DELETE per tenant would cost a round trip each under `neon`. Nightly — the window is months, so
 * an hourly prune would only wake an idle compute for nothing.
 */
export async function runPruneAuditEvents(
  db: AgentsDatabase,
  retentionDays: number,
  now = new Date()
) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  const events = affected(await db.delete(auditEvents).where(lt(auditEvents.at, cutoff)))
  return { events, cutoff: cutoff.toISOString() }
}
