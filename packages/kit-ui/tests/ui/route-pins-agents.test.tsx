/**
 * Request pins for the agents area's UI callers (`/api/agents`): hooks of `useAgents.ts` and
 * `useUnitInventory.ts`, and the run read-stream client (`lib/runAguiStream.ts`). A request the
 * page's own test holds is not repeated here. Each case pins the request (method, path and query, body, headers,
 * credentials) and, where the caller branches on a status, what it does with it.
 */

import { describe, expect, it } from 'vitest'
import { ApiError, setUnauthorizedHandler } from '../../src/api/api-client'
import {
  useAgentRunRow,
  useAgentRuns,
  useAgentStats,
  useAwaitingInterruptCount,
  useCancelAgentRun,
  useResolveInterrupt,
  useSendSteering,
} from '../../src/hooks/useAgents'
import { useSetAutonomyLimit } from '../../src/hooks/useUnitInventory'
import { streamRunAgui } from '../../src/streams/runAguiStream'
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
      name: 'useAgentRunRow: the bare row',
      hook: () => useAgentRunRow(RUN),
      sends: { method: 'GET', url: `/api/agents/runs/${RUN_ENC}?events=0` },
    },
    {
      name: 'useAgentStats: 7 days',
      hook: () => useAgentStats(7),
      sends: { method: 'GET', url: '/api/agents/stats?days=7' },
    },
    {
      name: 'useAwaitingInterruptCount',
      hook: () => useAwaitingInterruptCount(),
      sends: { method: 'GET', url: '/api/agents/interrupts?status=pending&mine=true&pageSize=1' },
    },
    {
      name: 'useCancelAgentRun',
      hook: () => useCancelAgentRun(),
      run: mutate(RUN),
      sends: { method: 'POST', url: `/api/agents/runs/${RUN_ENC}/cancel` },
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
      name: 'useSetAutonomyLimit: null removes it',
      hook: () => useSetAutonomyLimit(),
      run: mutate({ scope: 'domain', key: 'sales', maxAutonomy: null }),
      sends: { method: 'DELETE', url: '/api/agents/autonomy-limits/domain/sales' },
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
})
