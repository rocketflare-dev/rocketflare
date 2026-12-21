/**
 * `committed` on the run contract: what a run recorded it had durably done. A failed run carries
 * the agent's value; a run that recorded nothing carries null; an older server's response, which
 * has no field, parses as null.
 */
import { AGENT_KEYS, agentRunSchema } from '@kit-app/shared/ai/agents'
import { describe, expect, it } from 'vitest'

const RUN_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_ID = '11111111-1111-4111-8111-111111111111'

const served = (overrides: Record<string, unknown> = {}) => ({
  id: RUN_ID,
  tenantId: TENANT_ID,
  agentKey: AGENT_KEYS[0],
  status: 'failed',
  input: {},
  output: null,
  error: 'indexing failed',
  requestedByUserId: null,
  instanceId: RUN_ID,
  attempt: 1,
  startedAt: '2025-01-01T09:00:00Z',
  finishedAt: '2025-01-01T09:01:00Z',
  cancelRequestedAt: null,
  createdAt: '2025-01-01T09:00:00Z',
  ...overrides,
})

describe('agentRunSchema.committed', () => {
  it('carries a failed run’s value as recorded', () => {
    const run = agentRunSchema.parse(served({ committed: { invoiceId: 'inv-2041' } }))
    expect(run.committed).toEqual({ invoiceId: 'inv-2041' })
  })

  it('is null when nothing was recorded, and when an older server sends no field', () => {
    expect(agentRunSchema.parse(served({ committed: null })).committed).toBeNull()
    expect(agentRunSchema.parse(served()).committed).toBeNull()
  })
})
