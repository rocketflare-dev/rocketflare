// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/traces.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/traces`: the local trace store read back — `GET /` lists traces
 * (`?runId|conversationId|since|agent|status`, paginated), `GET /:id` returns one trace's spans,
 * where `:id` is a trace id, an agent run id or an assistant message id. Thin: `listTracesAs` /
 * `getTraceAs` (`services/traces.ts`) assert `read Trace` — admin-level: a span carries other
 * people's prompts and tool results, so this is not a member surface even for their own runs. The
 * CLI's `rocketflare traces list|show` is the main reader.
 */

import { getTraceAs, listTracesAs } from '@rocketflare/kit-agents/evals/traces'
import type { RouteResponse } from '@rocketflare/kit-contracts/routes/contract'
import { getTraceRoute, listTracesRoute } from '@rocketflare/kit-contracts/routes/traces'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const tracesRouter = createRouter()

// Both handlers adopt their route contract (`@rocketflare/shared/routes/traces`): its schemas
// validate the input, its response types the answer.
tracesRouter.get('/', validate('query', listTracesRoute.query), async c => {
  const { db, cfg, tenantId, auth } = withAuthAndDb(c)
  const body = await listTracesAs({ db, cfg, tenantId, auth }, c.req.valid('query'))
  return c.json(body satisfies RouteResponse<typeof listTracesRoute>)
})

tracesRouter.get('/:id', validate('param', getTraceRoute.params), async c => {
  const { db, cfg, tenantId, auth } = withAuthAndDb(c)
  const body = await getTraceAs(
    { db, cfg, tenantId, auth, units: unitsOf(c) },
    c.req.valid('param').id
  )
  return c.json(body satisfies RouteResponse<typeof getTraceRoute>)
})
