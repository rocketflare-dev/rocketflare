/**
 * `GET /api/agents/audit/export?from&to&type&runId&limit` — the organisation's agent audit record
 * (`@rocketflare/shared/ai/audit`) as NDJSON, streamed: one event per line, then a trailer line
 * `{ "end": true, "count": n }`. Admin+ of the organisation (a unit's own admin is not enough: the
 * record spans every unit, and its governance changes are organisation-wide). Without `limit` the
 * export is complete and oldest first; with one, the newest `limit` events (`agents audit list`).
 *
 * Mounted under `/api/agents` (`agentsRouter.route('/audit', …)`), so it shares that mount's auth.
 * Everything that can fail as JSON — auth, the role, the query — happens before the first byte;
 * a failure while streaming ends the body with an `{ "error" }` line and no trailer.
 */
import {
  AUDIT_EXPORT_CONTENT_TYPE,
  type AuditExportLine,
  auditExportQuerySchema,
} from '@rocketflare/shared/ai/audit'
import { stream } from 'hono/streaming'
import { isAdminLevel } from '../middleware/permissions'
import { exportAudit } from '../services/agents/audit'
import { ForbiddenError } from '../utils/core/errors'
import { streamDatabase, withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const agentsAuditRouter = createRouter()

const line = (value: AuditExportLine) => `${JSON.stringify(value)}\n`

agentsAuditRouter.get('/export', validate('query', auditExportQuerySchema), async c => {
  const { tenantId, auth, logger } = withAuthAndDb(c)
  if (!isAdminLevel(auth)) throw new ForbiddenError('Only admins can export the audit record')
  const query = c.req.valid('query')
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
      const count = await exportAudit(
        handle.db,
        tenantId,
        query,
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
