/**
 * Request pins for the agents area's UI callers (`/api/agents`): every hook in `useAgents.ts`,
 * `useUnitInventory.ts` and `useRunStream.ts`, and the run read-stream client
 * (`lib/runAguiStream.ts`). Each case pins the request (method, path and query, body, headers,
 * credentials) and, where the caller branches on a status, what it does with it: the 503
 * `agent_runs_not_configured` and the 409 `interrupt_not_pending` toast nothing, any other failure
 * of a write toasts; a stream refused before its first frame rejects with the envelope.
 */

import { ApiError, setUnauthorizedHandler } from '@rocketflare/kit-ui/api/api-client'
import {
  isAgentRunsNotConfigured,
  isInterruptNotPending,
  useAgentList,
  useAgentRun,
  useAgentRunRow,
  useAgentRuns,
  useAgentRunTimeline,
  useAgentStats,
  useAwaitingInterruptCount,
  useCancelAgentRun,
  useCreateAgentRun,
  useResolveInterrupt,
  useSendSteering,
} from '@rocketflare/kit-ui/hooks/useAgents'
import { useSetAutonomyLimit, useUnitInventory } from '@rocketflare/kit-ui/hooks/useUnitInventory'
import { describe, expect, it } from 'vitest'
import { useRunStream } from '../../../../packages/kit-ui/src/hooks/useRunStream'
import { streamRunAgui } from '../../../../packages/kit-ui/src/streams/runAguiStream'
import { envelope, type PinCase, pinRequests, recordFetch } from './helpers/route-pins'

const RUN = 'run/1 ?x'
const RUN_ENC = encodeURIComponent(RUN)
const ASK = 'ask/2'

type Mutation = { mutate: (v: never) => void; error: unknown }
const mutate =
  (vars: unknown) =>
  (m: unknown): void =>
    (m as Mutation).mutate(vars as never)
const errorOf = (m: unknown) => (m as Mutation).error

describe('agents: what each hook requests', () => {
  pinRequests([
    {
      name: 'useAgentList',
      hook: () => useAgentList(),
      sends: { method: 'GET', url: '/api/agents' },
    },
    {
      name: 'useAgentRuns: no filters',
      hook: () => useAgentRuns(),
      sends: { method: 'GET', url: '/api/agents/runs' },
    },
    {
      name: 'useAgentRuns: filters in their order, empty ones left out',
      hook: () =>
        useAgentRuns({
          page: 2,
          pageSize: 10,
          agentKey: 'a.b',
          status: '',
          since: '2026-01-01T00:00:00.000Z',
          until: '2026-01-02T00:00:00.000Z',
        }),
      sends: {
        method: 'GET',
        url: '/api/agents/runs?page=2&pageSize=10&agentKey=a.b&since=2026-01-01T00%3A00%3A00.000Z&until=2026-01-02T00%3A00%3A00.000Z',
      },
    },
    {
      name: 'useAgentRun',
      hook: () => useAgentRun(RUN),
      sends: { method: 'GET', url: `/api/agents/runs/${RUN_ENC}` },
    },
    {
      name: 'useAgentRunRow: the bare row',
      hook: () => useAgentRunRow(RUN),
      sends: { method: 'GET', url: `/api/agents/runs/${RUN_ENC}?events=0` },
    },
    {
      name: 'useAgentStats: the default window',
      hook: () => useAgentStats(),
      sends: { method: 'GET', url: '/api/agents/stats?days=30' },
    },
    {
      name: 'useAgentStats: 7 days',
      hook: () => useAgentStats(7),
      sends: { method: 'GET', url: '/api/agents/stats?days=7' },
    },
    {
      name: 'useAgentRunTimeline',
      hook: () => useAgentRunTimeline(RUN),
      sends: { method: 'GET', url: `/api/agents/runs/${RUN_ENC}/timeline` },
    },
    {
      name: 'useAwaitingInterruptCount',
      hook: () => useAwaitingInterruptCount(),
      sends: { method: 'GET', url: '/api/agents/interrupts?status=pending&mine=true&pageSize=1' },
    },
    {
      name: 'useCreateAgentRun',
      hook: () => useCreateAgentRun(),
      run: mutate({ agentKey: 'a.b', input: { text: 'hi' } }),
      sends: {
        method: 'POST',
        url: '/api/agents/runs',
        body: { agentKey: 'a.b', input: { text: 'hi' } },
      },
    },
    {
      name: 'useCreateAgentRun: 503 agent_runs_not_configured is the page’s, no toast',
      hook: () => useCreateAgentRun(),
      run: mutate({ agentKey: 'a.b', input: {} }),
      sends: { method: 'POST', url: '/api/agents/runs', body: { agentKey: 'a.b', input: {} } },
      answer: () => envelope(503, 'agent_runs_not_configured'),
      after: (m, { toasts }) => {
        expect(isAgentRunsNotConfigured(errorOf(m))).toBe(true)
        expect(toasts).toEqual([])
      },
    },
    {
      name: 'useCreateAgentRun: any other failure toasts',
      hook: () => useCreateAgentRun(),
      run: mutate({ agentKey: 'a.b', input: {} }),
      sends: { method: 'POST', url: '/api/agents/runs', body: { agentKey: 'a.b', input: {} } },
      answer: () => envelope(500, 'internal', 'Boom'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Boom']),
    },
    {
      name: 'useCancelAgentRun',
      hook: () => useCancelAgentRun(),
      run: mutate(RUN),
      sends: { method: 'POST', url: `/api/agents/runs/${RUN_ENC}/cancel` },
    },
    {
      name: 'useResolveInterrupt',
      hook: () => useResolveInterrupt(RUN),
      run: mutate({ interruptId: ASK, status: 'resolved', payload: { ok: true } }),
      sends: {
        method: 'POST',
        url: `/api/agents/runs/${RUN_ENC}/interrupts/${encodeURIComponent(ASK)}`,
        body: { status: 'resolved', payload: { ok: true } },
      },
    },
    {
      name: 'useResolveInterrupt: 409 interrupt_not_pending is information, no toast',
      hook: () => useResolveInterrupt(RUN),
      run: mutate({ interruptId: ASK, status: 'cancelled' }),
      sends: {
        method: 'POST',
        url: `/api/agents/runs/${RUN_ENC}/interrupts/${encodeURIComponent(ASK)}`,
        body: { status: 'cancelled' },
      },
      answer: () => envelope(409, 'interrupt_not_pending'),
      after: (m, { toasts }) => {
        expect(isInterruptNotPending(errorOf(m))).toBe(true)
        expect(toasts).toEqual([])
      },
    },
    {
      name: 'useResolveInterrupt: a 400 is the panel’s, no toast',
      hook: () => useResolveInterrupt(RUN),
      run: mutate({ interruptId: ASK, status: 'resolved' }),
      sends: {
        method: 'POST',
        url: `/api/agents/runs/${RUN_ENC}/interrupts/${encodeURIComponent(ASK)}`,
        body: { status: 'resolved' },
      },
      answer: () => envelope(400, 'validation_error'),
      after: (m, { toasts }) => {
        expect((errorOf(m) as ApiError).status).toBe(400)
        expect(toasts).toEqual([])
      },
    },
    {
      name: 'useResolveInterrupt: any other failure toasts',
      hook: () => useResolveInterrupt(RUN),
      run: mutate({ interruptId: ASK, status: 'resolved' }),
      sends: {
        method: 'POST',
        url: `/api/agents/runs/${RUN_ENC}/interrupts/${encodeURIComponent(ASK)}`,
        body: { status: 'resolved' },
      },
      answer: () => envelope(403, 'forbidden', 'Not yours'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Not yours']),
    },
    {
      name: 'useSendSteering',
      hook: () => useSendSteering(RUN),
      run: mutate('Focus on Q3'),
      sends: {
        method: 'POST',
        url: `/api/agents/runs/${RUN_ENC}/steering`,
        body: { text: 'Focus on Q3' },
      },
    },
    {
      name: 'useUnitInventory',
      hook: () => useUnitInventory(),
      sends: { method: 'GET', url: '/api/agents/inventory' },
    },
    {
      name: 'useSetAutonomyLimit: set',
      hook: () => useSetAutonomyLimit(),
      run: mutate({ scope: 'agent', key: 'a.b/c', maxAutonomy: 'suggest' }),
      sends: {
        method: 'PUT',
        url: `/api/agents/autonomy-limits/agent/${encodeURIComponent('a.b/c')}`,
        body: { maxAutonomy: 'suggest' },
      },
    },
    {
      name: 'useSetAutonomyLimit: null removes it',
      hook: () => useSetAutonomyLimit(),
      run: mutate({ scope: 'domain', key: 'sales', maxAutonomy: null }),
      sends: { method: 'DELETE', url: '/api/agents/autonomy-limits/domain/sales' },
    },
    {
      name: 'useRunStream: the snapshot',
      hook: () => useRunStream(RUN, { enabled: false }),
      sends: { method: 'GET', url: `/api/agents/runs/${RUN_ENC}/agui` },
    },
  ] as PinCase<unknown>[])
})

const sseEnd = () =>
  new Response('data: {"type":"RUN_FINISHED","threadId":"t","runId":"r"}\nid: 7\n\n', {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })

describe('agents: the run read-stream', () => {
  it('streamRunAgui: GET with the cursor, the event-stream headers and the cookie', async () => {
    const sent = recordFetch(sseEnd)
    const result = await streamRunAgui({ runId: RUN, afterSeq: 4, onEvent: () => {} })
    expect(sent).toEqual([
      {
        method: 'GET',
        url: `/api/agents/runs/${RUN_ENC}/agui/stream?afterSeq=4`,
        headers: { accept: 'text/event-stream', 'x-requested-with': 'fetch' },
        credentials: 'include',
      },
    ])
    expect(result).toMatchObject({ terminal: true, lastSeq: 7, received: 1 })
  })

  it('streamRunAgui: the cursor defaults to 0', async () => {
    const sent = recordFetch(sseEnd)
    await streamRunAgui({ runId: RUN, onEvent: () => {} })
    expect(sent[0]?.url).toBe(`/api/agents/runs/${RUN_ENC}/agui/stream?afterSeq=0`)
  })

  it('streamRunAgui: a 401 before the first frame rejects and reaches the 401 handler', async () => {
    recordFetch(() => envelope(401, 'unauthorized'))
    const seen: number[] = []
    setUnauthorizedHandler(error => seen.push(error.status))
    try {
      const error = await streamRunAgui({ runId: RUN, onEvent: () => {} }).catch(e => e)
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).status).toBe(401)
      await Promise.resolve()
      expect(seen).toEqual([401])
    } finally {
      setUnauthorizedHandler(null)
    }
  })

  it('streamRunAgui: a 404 before the first frame rejects with the envelope', async () => {
    recordFetch(() => envelope(404, 'not_found'))
    const error = await streamRunAgui({ runId: RUN, onEvent: () => {} }).catch(e => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('not_found')
  })
})
