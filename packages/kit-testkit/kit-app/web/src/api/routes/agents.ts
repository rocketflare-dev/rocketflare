// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/agents.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/agents`: the registry and its runs. Thin: each handler validates, calls ONE service in
 * `services/agents/` with the caller's `auth` (its CASL `ability` included) and answers. It guards
 * nothing itself: every check — the CASL action (`read` / `create` / `update AgentRun`, `manage
 * Group` for the inventory), a path id's shape, who sees a run, who may start, cancel, steer or
 * answer, which asks are in whose inbox — is asserted by those services, first thing, so
 * rewriting a handler here cannot weaken one. Path ids go in RAW (`c.req.param`), so a caller
 * without the permission sees the 403 before a malformed id's 404, as before.
 *
 * - `run-reads.ts`: the runs list, one run (bare, whole, AG-UI, timeline) and the read path
 *   (`requireRun` → log → `settleOnRead` → asks — the order is the contract)
 * - `run-actions.ts`: which agents a person may start, `POST /runs` (an exclusive agent's active
 *   run answers with `deduplicated: true`; `?strict=1` → 409 `agent_run_active`), `POST
 *   /runs/batch`, cancel and steering
 * - `asks.ts`: answering an ask (a compare-and-set on `pending` makes one 200 and one 409
 *   `interrupt_not_pending`) and the tenant-wide inbox
 * - `run-stream.ts`: the live AG-UI tail and its resume cursor; `inventory.ts`, `stats.ts`
 *
 * Members see, cancel and steer their OWN runs; admin+ every run in the tenant, and an admin of one
 * unit through a domain grant every run of that unit's agents (`services/agents/visibility.ts`).
 */

import { tenantInventory } from '@rocketflare/kit-agents/governance/inventory'
import { answerInterrupt, listInterruptInbox } from '@rocketflare/kit-agents/interrupts/asks'
import {
  agentsOpenTo,
  bindableAgentsOpenTo,
  cancelRunAs,
  startRun,
  startRunBatch,
  steerRun,
} from '@rocketflare/kit-agents/runs/run-actions'
import {
  getRunAgui,
  getRunDetail,
  getRunRow,
  getRunTimeline,
  listRuns,
  loadRun,
} from '@rocketflare/kit-agents/runs/run-reads'
import { resolveStreamCursor, streamRunAgui } from '@rocketflare/kit-agents/runs/run-stream'
import { agentStats } from '@rocketflare/kit-agents/runs/stats'
import {
  createSteeringNoteRequestSchema,
  interruptInboxQuerySchema,
  resolveInterruptRequestSchema,
} from '@rocketflare/kit-contracts/ai/interrupts'
import { contractsOf } from '@rocketflare/kit-core/http/middleware/contracts'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  agentRunListQuerySchema,
  agentStatsQuerySchema,
  bindableAgentListQuerySchema,
  createAgentRunBatchRequestSchema,
  createAgentRunRequestSchema,
} from '../../../../shared/ai/agents'
import unitDoors from '../../units/public-functions.json'
import { agentDirectory, listAgentInfo } from '../services/agents/registry'
import { agentsAuditRouter } from './agents-audit'
import { agentsAutonomyRouter } from './agents-autonomy'

export const agentsRouter = createRouter()

// The audit record's export, in its own file (`agents-audit.ts`) under this mount's auth.
agentsRouter.route('/audit', agentsAuditRouter)
agentsRouter.route('/autonomy-limits', agentsAutonomyRouter)

// ---- GET /api/agents ------------------------------------------------------------------------------

agentsRouter.get('/', async c => {
  const { auth } = withAuthAndDb(c)
  // A unit this person may not open here lists none of its agents.
  return c.json({ items: agentsOpenTo(auth, agentDirectory, listAgentInfo()) })
})

// ---- GET /api/agents/inventory --------------------------------------------------------------------

/**
 * The unit inventory: every unit's tools, agents, crons, events, public functions and data flows,
 * each set's autonomy tier and the trifecta, and this organisation's autonomy limits beside them.
 * Admin+ only (Settings → Domains): it names every tool and what it can reach.
 */
agentsRouter.get('/inventory', async c => {
  const { db, tenantId, user, cfg, auth } = withAuthAndDb(c)
  return c.json(
    await tenantInventory({
      db,
      cfg,
      env: c.env,
      platform: platformOf(c),
      ...hostOf(c),
      tenantId,
      userId: user.id,
      ability: auth.ability,
      actor: auth.actor,
      agents: agentDirectory,
      publicFunctions: unitDoors.units,
    })
  )
})

// ---- GET /api/agents/bindable?event= ------------------------------------------------------------

/**
 * The agents that opt in (`bindable`) to being started by one plugin event — an editor's "On
 * submit, start" picker. Guarded like `GET /`; an undeclared event is 400 `event_unknown`.
 */
agentsRouter.get('/bindable', validate('query', bindableAgentListQuerySchema), async c => {
  const { auth } = withAuthAndDb(c)
  const { event } = c.req.valid('query')
  return c.json({ items: bindableAgentsOpenTo(auth, agentDirectory, unitsOf(c), event) })
})

// ---- GET /api/agents/stats -----------------------------------------------------------------------

/**
 * Per-agent runs, outcomes, tokens, cost and mean duration over `?days=` (default 30), plus each
 * agent's newest run. Scoped like the runs list (`services/agents/stats.ts`).
 */
agentsRouter.get('/stats', validate('query', agentStatsQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const { days } = c.req.valid('query')
  return c.json(
    await agentStats(
      db,
      { tenantId, auth, agents: agentDirectory, contracts: contractsOf(c) },
      days
    )
  )
})

// ---- GET /api/agents/runs -------------------------------------------------------------------------

agentsRouter.get('/runs', validate('query', agentRunListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listRuns({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})

// ---- POST /api/agents/runs ------------------------------------------------------------------------

agentsRouter.post('/runs', validate('json', createAgentRunRequestSchema), async c => {
  const { db, cfg, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const { agentKey, input, subject, concurrencyKey } = c.req.valid('json')
  const body = await startRun(
    {
      db,
      cfg,
      runs: platformOf(c).runs,
      tenantId,
      auth,
      realtime,
      defer,
      agents: agentDirectory,
      units: unitsOf(c),
    },
    {
      agentKey,
      input,
      subject: subject ?? null,
      strict: c.req.query('strict') === '1',
      ...(concurrencyKey !== undefined && { concurrencyKey }),
    }
  )
  return c.json(body, 202)
})

// ---- POST /api/agents/runs/batch ------------------------------------------------------------------

/**
 * Up to `AGENT_RUN_BATCH_MAX` runs of one non-exclusive agent. 202 even when some inputs failed —
 * the items say which, by index — because the rest are already running.
 */
agentsRouter.post('/runs/batch', validate('json', createAgentRunBatchRequestSchema), async c => {
  const { db, cfg, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const { agentKey, inputs } = c.req.valid('json')
  const body = await startRunBatch(
    {
      db,
      cfg,
      runs: platformOf(c).runs,
      tenantId,
      auth,
      realtime,
      defer,
      agents: agentDirectory,
      units: unitsOf(c),
    },
    { agentKey, inputs }
  )
  return c.json(body, 202)
})

// ---- GET /api/agents/runs/:id ---------------------------------------------------------------------

/**
 * What a read that may settle the run needs beyond the caller: the engine, and what announcing a
 * settle needs (the queue, the units, the logger, and the request's `defer` to run it after).
 */
function settleOnReadOf(c: AppContext) {
  const { logger, defer } = withAuthAndDb(c)
  const platform = platformOf(c)
  return {
    runs: platform.runs,
    settled: { jobs: platform.jobs, units: unitsOf(c), logger },
    defer,
  }
}

/** The run with its events, asks, artifacts, decisions and spend; `?events=0` is the bare row. */
agentsRouter.get('/runs/:id', async c => {
  const { db, tenantId, auth, realtime } = withAuthAndDb(c)
  const deps = { db, tenantId, auth, agents: agentDirectory, realtime, ...settleOnReadOf(c) }
  const id = c.req.param('id')
  return c.json(
    c.req.query('events') === '0' ? await getRunRow(deps, id) : await getRunDetail(deps, id)
  )
})

// ---- GET /api/agents/runs/:id/timeline ------------------------------------------------------------

/** The inspector: every record of the run merged by time. Read-only: it never settles a run. */
agentsRouter.get('/runs/:id/timeline', async c => {
  const { db, tenantId, auth, cfg } = withAuthAndDb(c)
  return c.json(
    await getRunTimeline({ db, tenantId, auth, cfg, agents: agentDirectory }, c.req.param('id'))
  )
})

// ---- GET /api/agents/runs/:id/agui ----------------------------------------------------------------

/**
 * The same run as `GET /runs/:id`, projected into AG-UI. Plain JSON, not a stream: the WS nudge
 * plus the poll already gives sub-second updates; `lastSeq` is the cursor to tail from.
 */
agentsRouter.get('/runs/:id/agui', async c => {
  const { db, tenantId, auth, realtime } = withAuthAndDb(c)
  return c.json(
    await getRunAgui(
      { db, tenantId, auth, agents: agentDirectory, realtime, ...settleOnReadOf(c) },
      c.req.param('id')
    )
  )
})

// ---- GET /api/agents/runs/:id/agui/stream ---------------------------------------------------------

/**
 * The same projection, live. GET rather than POST on purpose: `csrf.ts` passes GET, and a
 * third-party AG-UI client can then open it with a bare `EventSource` — which is the only reason
 * `Last-Event-ID` is honoured at all; `?afterSeq=` wins when both are present.
 *
 * Everything that can fail is JSON and happens HERE, above `streamRunAgui` — the ability, the uuid
 * (both asserted by `loadRun`),
 * the 404 for a run this caller cannot see, the settle (`loadRun`, **exactly once, never in the
 * loop**: it is a Workflow subrequest per call) and a garbage cursor (400). After the first frame
 * the only thing left to say is nothing at all.
 */
agentsRouter.get('/runs/:id/agui/stream', async c => {
  const { db, tenantId, auth, realtime } = withAuthAndDb(c)
  const run = await loadRun(
    { db, tenantId, auth, agents: agentDirectory, realtime, ...settleOnReadOf(c) },
    c.req.param('id')
  )
  const cursor = resolveStreamCursor({
    afterSeq: c.req.query('afterSeq'),
    lastEventId: c.req.header('Last-Event-ID'),
  })
  return streamRunAgui(c, run, cursor)
})

// ---- POST /api/agents/runs/:id/cancel -------------------------------------------------------------

agentsRouter.post('/runs/:id/cancel', async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const id = c.req.param('id')
  return c.json(
    await cancelRunAs(
      { db, runs: platformOf(c).runs, tenantId, auth, realtime, defer, units: unitsOf(c) },
      id
    )
  )
})

// ---- POST /api/agents/runs/:id/interrupts/:interruptId ---------------------------------------------

/**
 * Answer one of a run's asks (`answerInterrupt`): `update AgentRun`, the ids, the visible run, the
 * caller's right to answer (403), the ask (404), the answer against its schema (400), one
 * compare-and-set (409 `interrupt_not_pending`), and the resume once nothing is still pending.
 */
agentsRouter.post(
  '/runs/:id/interrupts/:interruptId',
  validate('json', resolveInterruptRequestSchema),
  async c => {
    const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
    const runId = c.req.param('id')
    const interruptId = c.req.param('interruptId')
    const { status, payload } = c.req.valid('json')
    const body = await answerInterrupt(
      { db, runs: platformOf(c).runs, tenantId, auth, agents: agentDirectory, realtime, defer },
      { runId, interruptId, status, payload }
    )
    return c.json(body)
  }
)

// ---- POST /api/agents/runs/:id/steering ------------------------------------------------------------

/** Send a note to a run in flight (201); a settled run is 409 — there is nobody left to read it. */
agentsRouter.post(
  '/runs/:id/steering',
  validate('json', createSteeringNoteRequestSchema),
  async c => {
    const { db, tenantId, auth, realtime } = withAuthAndDb(c)
    const runId = c.req.param('id')
    const { text } = c.req.valid('json')
    return c.json(await steerRun({ db, tenantId, auth, realtime }, runId, { text }), 201)
  }
)

// ---- GET /api/agents/interrupts --------------------------------------------------------------------

/**
 * The inbox: every ask in this tenant the caller can SEE, newest first, `canAnswer` per item;
 * `&mine=true` narrows it to the asks addressed to the caller.
 */
agentsRouter.get('/interrupts', validate('query', interruptInboxQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listInterruptInbox(
    { db, tenantId, auth, agents: agentDirectory },
    query
  )
  return c.json(paginated(items, total, query))
})
