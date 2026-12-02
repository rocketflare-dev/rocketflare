/**
 * `/api/agents` — the agents, their runs and the audit record (`route:agents`).
 *
 * The run and roster shapes embed the app's agent keys, so those contracts are built from the
 * app's contracts slice (`KitContractsSlice<'agents'>`): a caller resolves them with the contracts
 * it holds, and a key no unit declares is refused, as it always was.
 */
import { auditExportLineSchema, auditExportQuerySchema } from '../ai/audit'
import type { KitContractsSlice } from '../kit/contracts'
import { defineRoute, type RouteError } from './contract'

type Agents = KitContractsSlice<'agents'>

const ADMIN_ONLY: RouteError = {
  status: 403,
  code: 'forbidden',
  when: 'the caller is a member: only an admin may',
}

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
