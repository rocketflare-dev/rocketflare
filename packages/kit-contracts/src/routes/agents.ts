/**
 * `/api/agents` — the agents, their runs and the audit record (`route:agents`).
 *
 * The run and roster shapes embed the app's agent keys, so those contracts are built from the
 * app's contracts slice (`KitContractsSlice<'agents'>`): a caller resolves them with the contracts
 * it holds, and a key no unit declares is refused, as it always was.
 */
import { auditExportLineSchema, auditExportQuerySchema } from '../ai/audit'
import {
  autonomyLimitParamsSchema,
  autonomyLimitSchema,
  setAutonomyLimitRequestSchema,
  unitInventoryResponseSchema,
} from '../ai/governance'
import {
  agentRunInterruptSchema,
  createSteeringNoteRequestSchema,
  interruptInboxItemSchema,
  interruptInboxQuerySchema,
  resolveInterruptRequestSchema,
} from '../ai/interrupts'
import { paginatedResponse } from '../pagination'
import {
  agentRunEventSchema,
  agentRunRowQuerySchema,
  agentStatsQuerySchema,
} from '../registry/agents'
import type { KitContractsSlice } from '../registry/contracts'
import { defineRoute, type RouteError } from './contract'

type Agents = KitContractsSlice<'agents'>

const ADMIN_ONLY: RouteError = {
  status: 403,
  code: 'forbidden',
  when: 'the caller is a member: only an admin may',
}

const NO_RUN: RouteError = {
  status: 404,
  code: 'not_found',
  when: 'the caller can see no run with the id',
}

/** `GET /api/agents`: the agents the caller may start here, each with its unit and batch rule. */
export const listAgentsRoute = defineRoute({
  id: 'agents.list',
  method: 'GET',
  path: '/api/agents',
  response: ({ agents }: Agents) => agents.agentListResponseSchema,
})

/**
 * `GET /api/agents/inventory`: every unit's agents, tools and public functions, the autonomy tier
 * each computes to, egress and the trifecta. Admin+.
 */
export const agentInventoryRoute = defineRoute({
  id: 'agents.inventory',
  method: 'GET',
  path: '/api/agents/inventory',
  response: unitInventoryResponseSchema,
  errors: [ADMIN_ONLY],
})

/**
 * `GET /api/agents/runs?agentKey&status&batchId&parentRunId&since&until&agentVersion&domain&
 * subjectType&subjectId&page&pageSize`: newest first; a member's own runs, an admin's every run.
 * Children are left out unless `parentRunId` names their parent.
 */
export const listAgentRunsRoute = defineRoute({
  id: 'agents.runs.list',
  method: 'GET',
  path: '/api/agents/runs',
  query: ({ agents }: Agents) => agents.agentRunListQuerySchema,
  response: ({ agents }: Agents) => paginatedResponse(agents.agentRunListItemSchema),
})

/**
 * `POST /api/agents/runs` → 202 with the run to poll (`GET /runs/:id`). An exclusive agent's
 * active run answers itself with `deduplicated: true`.
 */
export const startAgentRunRoute = defineRoute({
  id: 'agents.runs.start',
  method: 'POST',
  path: '/api/agents/runs',
  body: ({ agents }: Agents) => agents.createAgentRunRequestSchema,
  response: ({ agents }: Agents) => agents.createAgentRunResponseSchema,
  status: [202],
  errors: [
    {
      status: 503,
      code: 'agent_runs_not_configured',
      when: 'the deployment has no run engine (no Workflow binding)',
    },
  ],
})

/**
 * `POST /api/agents/runs/batch` → 202: up to `AGENT_RUN_BATCH_MAX` runs of one non-exclusive agent,
 * one batch id. 202 even when some inputs did not start: the items say which, by index.
 */
export const startAgentRunBatchRoute = defineRoute({
  id: 'agents.runs.batch',
  method: 'POST',
  path: '/api/agents/runs/batch',
  body: ({ agents }: Agents) => agents.createAgentRunBatchRequestSchema,
  response: ({ agents }: Agents) => agents.createAgentRunBatchResponseSchema,
  status: [202],
  errors: [
    {
      status: 400,
      code: 'agent_exclusive',
      when: 'the agent is exclusive: one run at a time cannot batch',
    },
  ],
})

/** `GET /api/agents/runs/:id/timeline`: every record the run left, by time. Read-only. */
export const agentRunTimelineRoute = defineRoute({
  id: 'agents.runs.timeline',
  method: 'GET',
  path: '/api/agents/runs/:id/timeline',
  response: ({ agents }: Agents) => agents.agentRunTimelineSchema,
  errors: [NO_RUN],
})

/**
 * `GET /api/agents/runs/:id`: the run with its events, asks, artifacts, decisions and spend. A
 * read may settle a run whose engine instance ended.
 */
export const getAgentRunRoute = defineRoute({
  id: 'agents.runs.get',
  method: 'GET',
  path: '/api/agents/runs/:id',
  response: ({ agents }: Agents) => agents.agentRunWithEventsSchema,
  errors: [NO_RUN],
})

/** `GET /api/agents/runs/:id?events=0`: the bare row, one indexed read. */
export const getAgentRunRowRoute = defineRoute({
  id: 'agents.runs.row',
  method: 'GET',
  path: '/api/agents/runs/:id',
  query: agentRunRowQuerySchema,
  response: ({ agents }: Agents) => agents.agentRunSchema,
  errors: [NO_RUN],
})

/** `POST /api/agents/runs/:id/cancel`: the run, cancelled now or already settled. */
export const cancelAgentRunRoute = defineRoute({
  id: 'agents.runs.cancel',
  method: 'POST',
  path: '/api/agents/runs/:id/cancel',
  response: ({ agents }: Agents) => agents.agentRunSchema,
  errors: [NO_RUN],
})

/**
 * `POST /api/agents/runs/:id/interrupts/:interruptId`: answer one of a run's asks, `resolved` or
 * `cancelled`. Somebody else answering first is a 409 the caller shows as information.
 */
export const resolveInterruptRoute = defineRoute({
  id: 'agents.runs.interrupts.resolve',
  method: 'POST',
  path: '/api/agents/runs/:id/interrupts/:interruptId',
  body: resolveInterruptRequestSchema,
  response: agentRunInterruptSchema,
  errors: [
    { status: 400, when: 'the answer does not fit the request or the ask' },
    {
      status: 409,
      code: 'interrupt_not_pending',
      when: 'the ask was answered first, or expired',
    },
  ],
})

/** `POST /api/agents/runs/:id/steering` → 201: a note to a run in flight, as its event row. */
export const steerAgentRunRoute = defineRoute({
  id: 'agents.runs.steering',
  method: 'POST',
  path: '/api/agents/runs/:id/steering',
  body: createSteeringNoteRequestSchema,
  response: agentRunEventSchema,
  status: [201],
})

/** `GET /api/agents/stats?days`: per-agent runs, outcomes, tokens, cost, and each last run. */
export const agentStatsRoute = defineRoute({
  id: 'agents.stats',
  method: 'GET',
  path: '/api/agents/stats',
  query: agentStatsQuerySchema,
  response: ({ agents }: Agents) => agents.agentStatsResponseSchema,
})

/**
 * `GET /api/agents/interrupts?status&mine&page&pageSize`: the asks the caller can see, newest
 * first, each with whether they may answer it; `mine=true` only those put to them.
 */
export const listInterruptsRoute = defineRoute({
  id: 'agents.interrupts.list',
  method: 'GET',
  path: '/api/agents/interrupts',
  query: interruptInboxQuerySchema,
  response: paginatedResponse(interruptInboxItemSchema),
})

/** `PUT /api/agents/autonomy-limits/:scope/:key`: this organisation's limit on an agent or unit. */
export const setAutonomyLimitRoute = defineRoute({
  id: 'agents.autonomy.set',
  method: 'PUT',
  path: '/api/agents/autonomy-limits/:scope/:key',
  params: autonomyLimitParamsSchema,
  body: setAutonomyLimitRequestSchema,
  response: autonomyLimitSchema,
  errors: [ADMIN_ONLY],
})

/** `DELETE /api/agents/autonomy-limits/:scope/:key` → 204: the limit removed. */
export const removeAutonomyLimitRoute = defineRoute({
  id: 'agents.autonomy.remove',
  method: 'DELETE',
  path: '/api/agents/autonomy-limits/:scope/:key',
  params: autonomyLimitParamsSchema,
  response: null,
  status: [204],
  errors: [ADMIN_ONLY],
})

/**
 * `GET /api/agents/audit/export?from&to&type&runId&limit` — the organisation's audit record as
 * NDJSON: one event per line, then `{ end: true, count }`; a failure after the first line is an
 * `{ error }` line and no trailer. Every line parses with `response`. Admin+.
 */
export const exportAuditRoute = defineRoute({
  id: 'agents.audit.export',
  method: 'GET',
  path: '/api/agents/audit/export',
  query: auditExportQuerySchema,
  response: auditExportLineSchema,
  answer: 'ndjson',
  errors: [ADMIN_ONLY],
})
