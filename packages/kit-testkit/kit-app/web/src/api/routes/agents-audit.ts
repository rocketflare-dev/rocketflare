// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/agents-audit.ts`. Do not edit: it is written from the kit's own file.
/**
 * `GET /api/agents/audit/export?from&to&type&runId&limit` — the organisation's agent audit record
 * (`@rocketflare/shared/ai/audit`) as NDJSON, streamed: one event per line, then a trailer line
 * `{ "end": true, "count": n }`. Admin+ of the organisation, asserted by `exportAuditAs`
 * (`services/agents/audit.ts`) before the stream opens. Without `limit` the
 * export is complete and oldest first; with one, the newest `limit` events (`agents audit list`).
 *
 * Mounted under `/api/agents` (`agentsRouter.route('/audit', …)`), so it shares that mount's auth.
 * Everything that can fail as JSON — auth, the role, the query — happens before the first byte;
 * a failure while streaming ends the body with an `{ "error" }` line and no trailer.
 */

import { exportAuditAs } from '@rocketflare/kit-agents/governance/audit'
import {
  AUDIT_EXPORT_CONTENT_TYPE,
  type AuditExportLine,
  auditExportQuerySchema,
} from '@rocketflare/kit-contracts/ai/audit'
import { streamDatabase, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { stream } from 'hono/streaming'

export const agentsAuditRouter = createRouter()

const line = (value: AuditExportLine) => `${JSON.stringify(value)}\n`

agentsAuditRouter.get('/export', validate('query', auditExportQuerySchema), async c => {
  const { tenantId, auth, logger } = withAuthAndDb(c)
  const runExport = exportAuditAs({ tenantId, auth }, c.req.valid('query'))
  c.header('Content-Type', AUDIT_EXPORT_CONTENT_TYPE)
  c.header('Cache-Control', 'no-store')
  c.header('X-Accel-Buffering', 'no')
  return stream(c, async s => {
    // The request's client closes once this Response is returned; the stream reads on its own.
    const handle = streamDatabase(c)
    let aborted = false
    s.onAbort(() => {
      aborted = true
    })
    try {
      const count = await runExport(
        handle.db,
        async event => {
          await s.write(line(event))
        },
        () => aborted
      )
      if (!aborted) await s.write(line({ end: true, count }))
    } catch (err) {
      logger.error({ err }, 'audit export: failed while streaming')
      if (!aborted) await s.write(line({ error: 'The export failed; run it again.' }))
    } finally {
      await handle.close()
    }
  })
})
