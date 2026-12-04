/**
 * `projectRunToAgui` row by row, and `GET /api/agents/runs/:id/agui` end to end against a real
 * run. The projection is pure — the event row ids ARE the AG-UI message and tool-call ids — so the
 * mapping is asserted directly and the route only has to prove the ownership rules and the shape.
 */

import {
  agentRunAguiResponseSchema,
  KIT_CUSTOM_EVENTS,
  kitAguiEventSchema,
  parseKitCustom,
} from '@rocketflare/kit-contracts/ai/agui'
import type { AgentArtifact } from '@rocketflare/kit-contracts/ai/artifacts'
import type { AgentRunInterrupt } from '@rocketflare/kit-contracts/ai/interrupts'
import { aguiTypes, customEvent, customEvents } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import type { AgentRun, AgentRunEvent } from '@rocketflare/shared/ai/agents'
import { describe, expect, it } from 'vitest'
import { agentRunEvents, agentRuns } from '@/db/schema'
import {
  createRunProjector,
  projectRunToAgui,
} from '../../../../packages/kit-agents/src/runs/agui-projection'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()

const RUN_ID = '99999999-9999-4999-8999-999999999999'
const TENANT_ID = '88888888-8888-4888-8888-888888888888'

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  id: RUN_ID,
  tenantId: TENANT_ID,
  agentKey: FIXTURE_AGENT_B,
  status: 'succeeded',
  input: { question: 'why' },
  output: { answer: 'because' },
  error: null,
  requestedByUserId: null,
  instanceId: RUN_ID,
  attempt: 1,
  startedAt: new Date(),
  finishedAt: new Date(),
  cancelRequestedAt: null,
  createdAt: new Date(),
  exclusive: true,
  batchId: null,
  triggerEvent: null,
  triggerEventId: null,
  agentVersion: 1,
  workerVersionId: null,
  parentRunId: null,
  ...over,
})

let seq = 0
const event = (type: AgentRunEvent['type'], data: unknown): AgentRunEvent => {
  seq += 1
  return {
    id: `0000000${seq % 10}-0000-4000-8000-00000000000${seq % 10}`,
    runId: RUN_ID,
    seq,
    type,
    at: new Date(),
    data,
  }
}

const INTERRUPT_ID = '77777777-7777-4777-8777-777777777777'
const ARTIFACT_ID = '66666666-6666-4666-8666-666666666666'

const interrupt = (over: Partial<AgentRunInterrupt> = {}): AgentRunInterrupt => ({
  id: INTERRUPT_ID,
  tenantId: TENANT_ID,
  runId: RUN_ID,
  key: 'send-it',
  kind: 'approval',
  reason: 'confirmation',
  message: 'Send this email?',
  toolCallId: null,
  responseSchema: null,
  spec: { kind: 'approval', message: 'Send this email?' },
  status: 'pending',
  payload: null,
  expiresAt: null,
  resolvedAt: null,
  resolvedByUserId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
})

const artifact = (): AgentArtifact => ({
  id: ARTIFACT_ID,
  tenantId: TENANT_ID,
  runId: RUN_ID,
  key: 'draft',
  kind: 'markdown',
  title: 'Draft reply',
  description: null,
  data: { kind: 'markdown', markdown: 'Hello.' },
  createdAt: new Date(),
  updatedAt: new Date(),
})

describe('projectRunToAgui', () => {
  it('opens with a synthetic RUN_STARTED whose thread is the run', () => {
    const [first] = projectRunToAgui(run({ status: 'queued' }), [])
    expect(first).toEqual({ type: 'RUN_STARTED', threadId: RUN_ID, runId: RUN_ID })
  })

  it('declares what the server can do in the STATE_SNAPSHOT, so an approve button is never a lie', () => {
    const [, snapshot] = projectRunToAgui(run({ status: 'queued' }), [])
    expect(snapshot).toMatchObject({
      type: 'STATE_SNAPSHOT',
      snapshot: {
        runId: RUN_ID,
        agentKey: FIXTURE_AGENT_B,
        status: 'queued',
        capabilities: {
          humanInTheLoop: {
            supported: true,
            approvals: true,
            interrupts: true,
            interventions: true,
            feedback: true,
            approveWithEdits: true,
          },
        },
      },
    })
  })

  it('maps a step to STEP_STARTED/FINISHED plus the label CUSTOM stepName cannot carry', () => {
    const events = [
      event('status', { status: 'running' }),
      event('step', { key: 'search', label: 'Searching', status: 'running' }),
      event('step', { key: 'search', label: 'Searching', status: 'done', detail: '3 hits' }),
    ]
    const out = projectRunToAgui(run({ status: 'running' }), events)
    expect(aguiTypes(out)).toEqual([
      'RUN_STARTED',
      'STATE_SNAPSHOT',
      'STEP_STARTED',
      'CUSTOM',
      'STEP_FINISHED',
      'CUSTOM',
    ])
    expect(customEvents(out)).toEqual([
      {
        name: KIT_CUSTOM_EVENTS.agentStep,
        value: { key: 'search', label: 'Searching', status: 'running' },
      },
      {
        name: KIT_CUSTOM_EVENTS.agentStep,
        value: { key: 'search', label: 'Searching', status: 'done', detail: '3 hits' },
      },
    ])
  })

  it('maps text to one whole message and pairs a tool call with its result', () => {
    const start = event('tool.start', { name: 'search_knowledge', input: { query: 'x' } })
    const events = [
      event('text', { text: 'Thinking about it.' }),
      start,
      event('tool.end', { name: 'search_knowledge', isError: false, result: { hits: 2 } }),
    ]
    const out = projectRunToAgui(run(), events)
    expect(aguiTypes(out)).toEqual([
      'RUN_STARTED',
      'STATE_SNAPSHOT',
      'TEXT_MESSAGE_START',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'TOOL_CALL_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
      'TOOL_CALL_RESULT',
      'RUN_FINISHED',
    ])
    const call = out.find(e => e.type === 'TOOL_CALL_START')
    expect(call?.type === 'TOOL_CALL_START' && call).toMatchObject({
      toolCallId: start.id,
      toolCallName: 'search_knowledge',
      // The text message that preceded it — the call belongs to that turn.
      parentMessageId: events[0]?.id,
    })
    const args = out.find(e => e.type === 'TOOL_CALL_ARGS')
    expect(JSON.parse(args?.type === 'TOOL_CALL_ARGS' ? args.delta : '{}')).toEqual({ query: 'x' })
    const result = out.find(e => e.type === 'TOOL_CALL_RESULT')
    // The result refers back to the CALL's id, not its own row.
    expect(result?.type === 'TOOL_CALL_RESULT' && result.toolCallId).toBe(start.id)
    const content = result?.type === 'TOOL_CALL_RESULT' ? result.content : '{}'
    expect(typeof content).toBe('string')
    expect(JSON.parse(content as string)).toMatchObject({
      isError: false,
      result: { hits: 2 },
    })
  })

  it('projects a knowledge tool result into the same document cards a live chat shows', () => {
    // The runtime knows nothing about AG-UI: the row holds the SUMMARISED tool result, and the
    // projection runs the same pure mapper `chat-turn.ts` runs over the raw one. One function, so
    // a finished run and a live chat cite the same documents.
    const documentId = '55555555-5555-4555-8555-555555555555'
    const start = event('tool.start', { name: 'search_knowledge', input: { query: 'x' } })
    const out = projectRunToAgui(run(), [
      start,
      event('tool.end', {
        name: 'search_knowledge',
        isError: false,
        result: {
          query: 'x',
          documents: [{ documentId, title: 'Volcanoes', totalPassages: 3, passages: [] }],
        },
      }),
    ])
    expect(aguiTypes(out)).toEqual([
      'RUN_STARTED',
      'STATE_SNAPSHOT',
      'TOOL_CALL_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
      'TOOL_CALL_RESULT',
      'CUSTOM',
      'RUN_FINISHED',
    ])
    expect(customEvent(out, KIT_CUSTOM_EVENTS.document)).toMatchObject({
      card: { id: documentId, title: 'Volcanoes', passages: 3, href: `/documents/${documentId}` },
    })
  })

  it('projects a lookup_facts result into the same entity cards a live chat shows', () => {
    const entity = { kind: 'staging', type: 'crm.customer', id: 'e-1', name: 'Harbour View Dental' }
    const out = projectRunToAgui(run(), [
      event('tool.start', { name: 'lookup_facts', input: { entity: 'Harbour View' } }),
      event('tool.end', {
        name: 'lookup_facts',
        isError: false,
        result: {
          entities: [
            {
              entity,
              facts: [
                {
                  factId: '70000000-0000-4000-8000-000000000001',
                  entity,
                  key: 'monthly_fee_gbp',
                  value: 285,
                  valueText: '285',
                  state: 'accepted',
                  preferred: true,
                  conflictsWith: [],
                  sourceKind: 'upload',
                  documentId: '55555555-5555-4555-8555-555555555555',
                  documentTitle: 'Contract',
                  quote: '£285 a month',
                  validFrom: null,
                  validTo: null,
                  observedAt: '2026-01-01T00:00:00Z',
                },
              ],
            },
          ],
        },
      }),
    ])
    expect(customEvent(out, KIT_CUSTOM_EVENTS.entity)).toMatchObject({
      card: { entity, facts: [{ key: 'monthly_fee_gbp', valueText: '285' }], moreFacts: 0 },
    })
  })

  it('emits no cards when a tool answer does not carry documents', () => {
    // A retuned tool must degrade to "no cards", never to a crash — the mapper `safeParse`s.
    const out = projectRunToAgui(run(), [
      event('tool.start', { name: 'search_knowledge', input: {} }),
      event('tool.end', { name: 'search_knowledge', result: { query: 'x', somethingElse: true } }),
    ])
    expect(customEvent(out, KIT_CUSTOM_EVENTS.document)).toBeUndefined()
  })

  it('reports a retry as a non-terminal CUSTOM, not an error', () => {
    const out = projectRunToAgui(run({ status: 'running' }), [
      event('error', { message: 'rate limited', attempt: 1, willRetry: true }),
    ])
    expect(customEvents(out)).toEqual([
      { name: KIT_CUSTOM_EVENTS.agentRetry, value: { message: 'rate limited', attempt: 1 } },
    ])
    expect(aguiTypes(out)).not.toContain('RUN_ERROR')
  })

  it('carries the run output in RUN_FINISHED and the run error in RUN_ERROR', () => {
    const ok = projectRunToAgui(run(), [])
    expect(ok.at(-1)).toEqual({
      type: 'RUN_FINISHED',
      threadId: RUN_ID,
      runId: RUN_ID,
      result: { answer: 'because' },
    })
    const failed = projectRunToAgui(run({ status: 'failed', output: null, error: 'boom' }), [
      event('error', { message: 'boom', willRetry: false }),
    ])
    expect(failed.at(-1)).toEqual({
      type: 'RUN_ERROR',
      message: 'boom',
      code: 'agent_run_failed',
    })
  })

  it('distinguishes a cancelled run from one that is still going', () => {
    // A finite array cannot say "cancelled" by omitting the terminal event: that is how an ACTIVE
    // run is represented. A settled cancel is RUN_FINISHED with AG-UI's own `cancelled` outcome.
    const cancelled = projectRunToAgui(run({ status: 'cancelled', output: null }), [])
    expect(cancelled.at(-1)).toMatchObject({
      type: 'RUN_FINISHED',
      outcome: { type: 'cancelled' },
    })
    expect(aguiTypes(cancelled)).not.toContain('RUN_ERROR')
    for (const status of ['queued', 'running'] as const) {
      const active = projectRunToAgui(run({ status, output: null }), [])
      expect(aguiTypes(active)).toEqual(['RUN_STARTED', 'STATE_SNAPSHOT'])
    }
  })

  it('projects a row whose data is malformed instead of throwing', () => {
    const out = projectRunToAgui(run(), [
      event('step', {}),
      event('text', { text: null }),
      event('tool.start', 'not an object'),
      event('tool.end', null),
    ])
    expect(() => out.map(e => kitAguiEventSchema.parse(e))).not.toThrow()
    expect(aguiTypes(out)).not.toContain('TEXT_MESSAGE_START')
  })

  it('emits only events the kit declares', () => {
    const out = projectRunToAgui(run(), [
      event('status', { status: 'running' }),
      event('step', { key: 'k', label: 'L', status: 'running' }),
      event('text', { text: 'hi' }),
      event('tool.start', { name: 't', input: {} }),
      event('tool.end', { name: 't', isError: true }),
    ])
    for (const e of out) expect(kitAguiEventSchema.safeParse(e).success).toBe(true)
  })
})

describe('createRunProjector (the resumable form)', () => {
  const rows = () => [
    event('status', { status: 'running' }),
    event('step', { key: 'search', label: 'Searching', status: 'running' }),
    event('text', { text: 'Thinking about it.' }),
    event('tool.start', { name: 'search_knowledge', input: { query: 'x' }, toolCallId: 'call_a' }),
    event('tool.end', { name: 'search_knowledge', result: { hits: 1 }, toolCallId: 'call_a' }),
    event('step', { key: 'search', label: 'Searching', status: 'done', detail: '1 hit' }),
  ]

  it('is equivalent to the whole-array projection, event for event', () => {
    // The stream and the finite read MUST agree about what a run looked like. `projectRunToAgui`
    // is written as this fold today; the assertion is what stops a later "optimisation" that
    // inlines one of them from silently giving two clients two different runs.
    const events = rows()
    const settled = run({ status: 'succeeded', output: { answer: 'yes' } })
    const projector = createRunProjector(settled)
    const folded = [
      ...projector.head(),
      ...events.flatMap(e => projector.push(e)),
      ...projector.finish(settled),
    ]
    expect(folded).toEqual(projectRunToAgui(settled, events))
  })

  it('finish reads the run it is GIVEN, not the one the projector opened on', () => {
    // In a stream the row changes underneath you: the run this projector opened on was `running`.
    const opening = run({ status: 'running' })
    const projector = createRunProjector(opening)
    expect(projector.finish(opening)).toEqual([])
    const settled = run({ status: 'succeeded', output: { answer: 'yes' } })
    expect(projector.finish(settled)).toEqual([
      { type: 'RUN_FINISHED', threadId: RUN_ID, runId: RUN_ID, result: { answer: 'yes' } },
    ])
  })

  it('head is only the two opening events, so a resume can skip it', () => {
    expect(aguiTypes(createRunProjector(run()).head())).toEqual(['RUN_STARTED', 'STATE_SNAPSHOT'])
  })
})

describe('tool-call pairing', () => {
  it('pairs two parallel calls to the SAME tool by the model’s call id', () => {
    const startA = event('tool.start', { name: 'search_knowledge', toolCallId: 'call_a' })
    const startB = event('tool.start', { name: 'search_knowledge', toolCallId: 'call_b' })
    const endB = event('tool.end', { name: 'search_knowledge', toolCallId: 'call_b', result: 'B' })
    const endA = event('tool.end', { name: 'search_knowledge', toolCallId: 'call_a', result: 'A' })
    const out = projectRunToAgui(run(), [startA, startB, endB, endA])
    const results = out.filter(e => e.type === 'TOOL_CALL_RESULT') as {
      toolCallId: string
      content: string
    }[]
    // Keyed by name alone, the second start overwrote the first and BOTH results claimed call B.
    expect(results.map(r => r.toolCallId)).toEqual([startB.id, startA.id])
    expect(results.map(r => JSON.parse(r.content).result)).toEqual(['B', 'A'])
  })

  it('leaves the emitted toolCallId as the START row’s id — the ids are the row ids', () => {
    const start = event('tool.start', { name: 'get_document', toolCallId: 'call_z' })
    const end = event('tool.end', { name: 'get_document', toolCallId: 'call_z' })
    const out = projectRunToAgui(run(), [start, end])
    for (const e of out) {
      if (e.type === 'TOOL_CALL_START' || e.type === 'TOOL_CALL_RESULT') {
        expect(e.toolCallId).toBe(start.id)
      }
    }
  })

  it('keeps the arguments free of the pairing id', () => {
    const start = event('tool.start', {
      name: 'search_knowledge',
      input: { q: 'x' },
      toolCallId: 'c',
    })
    const out = projectRunToAgui(run(), [start])
    const args = out.find(e => e.type === 'TOOL_CALL_ARGS') as { delta: string }
    expect(JSON.parse(args.delta)).toEqual({ q: 'x' })
  })

  it('pairs rows written BEFORE toolCallId existed by name, exactly as before', () => {
    const start = event('tool.start', { name: 'search_knowledge', input: { q: 'x' } })
    const end = event('tool.end', { name: 'search_knowledge', result: 'old' })
    const out = projectRunToAgui(run(), [start, end])
    const result = out.find(e => e.type === 'TOOL_CALL_RESULT') as { toolCallId: string }
    expect(result.toolCallId).toBe(start.id)
  })
})

describe('GET /api/agents/runs/:id/agui', () => {
  async function seedRun(status: AgentRun['status'] = 'succeeded') {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const [row] = await db
      .insert(agentRuns)
      .values({
        tenantId: tenant.id,
        agentKey: FIXTURE_AGENT,
        status,
        input: { text: 'hello' },
        output: status === 'succeeded' ? { summary: 'hi', keyPoints: [] } : null,
        requestedByUserId: user.id,
      })
      .returning()
    if (!row) throw new Error('no run')
    await db.insert(agentRunEvents).values([
      { runId: row.id, tenantId: tenant.id, seq: 1, type: 'status', data: { status: 'running' } },
      {
        runId: row.id,
        tenantId: tenant.id,
        seq: 2,
        type: 'step',
        data: { key: 'summarize', label: 'Summarising', status: 'running' },
      },
      { runId: row.id, tenantId: tenant.id, seq: 3, type: 'text', data: { text: 'hi' } },
    ])
    return {
      run: row,
      tenant,
      user,
      cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
    }
  }

  it('answers the projection for a run the caller owns', async () => {
    const { run: row, cookie } = await seedRun()
    const res = await request(`/api/agents/runs/${row.id}/agui`, { headers: cookie })
    expect(res.status).toBe(200)
    const body = agentRunAguiResponseSchema.parse(await json(res))
    expect(aguiTypes(body.events)).toEqual([
      'RUN_STARTED',
      'STATE_SNAPSHOT',
      'STEP_STARTED',
      'CUSTOM',
      'TEXT_MESSAGE_START',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'RUN_FINISHED',
    ])
  })

  it('is 404 for another member’s run, 401 anonymous, and visible to an admin', async () => {
    const { run: row, tenant } = await seedRun()
    const other = await createTestUser(db)
    await linkUserToTenant(db, other.id, tenant.id, 'member')
    const otherCookie = sessionCookieHeader(await createTestSession(db, other.id, tenant.id))
    expect(
      (await request(`/api/agents/runs/${row.id}/agui`, { headers: otherCookie })).status
    ).toBe(404)

    const admin = await createTestUser(db)
    await linkUserToTenant(db, admin.id, tenant.id, 'admin')
    const adminCookie = sessionCookieHeader(await createTestSession(db, admin.id, tenant.id))
    expect(
      (await request(`/api/agents/runs/${row.id}/agui`, { headers: adminCookie })).status
    ).toBe(200)

    expect((await request(`/api/agents/runs/${row.id}/agui`)).status).toBe(401)
  })
})

describe('the human-in-the-loop rows', () => {
  it('delivers a parked run through the protocol’s OWN interrupt outcome, not a kit event', () => {
    // This is the entire reason a third-party AG-UI client can answer a kit run with no kit code.
    // The discriminator is `'interrupt'`: `'interrupted'` does not throw, it is silently dropped.
    const pending = interrupt()
    const out = projectRunToAgui(run({ status: 'awaiting_input', output: null }), [], {
      interrupts: [pending],
    })
    const last = out.at(-1)
    expect(last).toMatchObject({
      type: 'RUN_FINISHED',
      threadId: RUN_ID,
      runId: RUN_ID,
      outcome: { type: 'interrupt' },
    })
    expect(last?.type === 'RUN_FINISHED' && last.outcome).toEqual({
      type: 'interrupt',
      interrupts: [
        {
          id: INTERRUPT_ID,
          reason: 'confirmation',
          message: 'Send this email?',
          metadata: { kind: 'approval', key: 'send-it' },
        },
      ],
    })
    for (const e of out) expect(kitAguiEventSchema.safeParse(e).success).toBe(true)
  })

  it('leaves a park with NO pending asks open (T6) — it is the window between the answer and the resume', () => {
    const out = projectRunToAgui(run({ status: 'awaiting_input', output: null }), [], {
      interrupts: [interrupt({ status: 'resolved', resolvedAt: new Date() })],
    })
    expect(aguiTypes(out)).toEqual(['RUN_STARTED', 'STATE_SNAPSHOT'])
  })

  it('carries a settled run’s HISTORICAL asks as kit CUSTOM events — outcome can only hold what is pending', () => {
    const answered = interrupt({ status: 'resolved', resolvedByUserId: null })
    const out = projectRunToAgui(
      run(),
      [
        event('interrupt', {
          interruptId: INTERRUPT_ID,
          key: 'send-it',
          kind: 'approval',
          message: 'Send this email?',
        }),
        event('interrupt.resolved', {
          interruptId: INTERRUPT_ID,
          key: 'send-it',
          kind: 'approval',
          status: 'resolved',
          resolvedByUserId: null,
        }),
      ],
      { interrupts: [answered] }
    )
    expect(aguiTypes(out)).toEqual([
      'RUN_STARTED',
      'STATE_SNAPSHOT',
      'CUSTOM',
      'CUSTOM',
      'RUN_FINISHED',
    ])
    const asked = out.find(e => parseKitCustom(KIT_CUSTOM_EVENTS.agentInterrupt, e))
    expect(
      asked && parseKitCustom(KIT_CUSTOM_EVENTS.agentInterrupt, asked)?.interrupt
    ).toMatchObject({
      id: INTERRUPT_ID,
      // The WHOLE row travels: the panel needs `spec` to draw the question it is showing.
      spec: { kind: 'approval', message: 'Send this email?' },
      status: 'resolved',
    })
    expect(customEvent(out, KIT_CUSTOM_EVENTS.agentInterruptResolved)).toMatchObject({
      interruptId: INTERRUPT_ID,
      status: 'resolved',
    })
  })

  it('projects a steering note with the event row’s id and time', () => {
    const note = event('steering', { text: 'Focus on 2024.', authorUserId: null })
    const out = projectRunToAgui(run(), [note])
    expect(customEvent(out, KIT_CUSTOM_EVENTS.agentSteering)).toEqual({
      note: { text: 'Focus on 2024.', authorUserId: null, eventId: note.id, at: note.at },
    })
  })

  it('projects an artifact from the TABLE, keyed by the thin log row', () => {
    const out = projectRunToAgui(
      run(),
      [
        event('artifact', {
          artifactId: ARTIFACT_ID,
          key: 'draft',
          kind: 'markdown',
          title: 'Draft reply',
        }),
      ],
      { artifacts: [artifact()] }
    )
    expect(customEvent(out, KIT_CUSTOM_EVENTS.agentArtifact)).toMatchObject({
      artifact: {
        id: ARTIFACT_ID,
        kind: 'markdown',
        data: { kind: 'markdown', markdown: 'Hello.' },
      },
    })
  })

  it('skips an ask or an artifact the caller did not pass, rather than inventing one', () => {
    // A row whose table entry is missing is a read the caller narrowed, not a reason to guess: an
    // interrupt with an unknown status is exactly the thing a person must not be shown.
    const out = projectRunToAgui(run(), [
      event('interrupt', { interruptId: INTERRUPT_ID, key: 'k', kind: 'approval', message: null }),
      event('artifact', { artifactId: ARTIFACT_ID, key: 'draft', kind: 'markdown', title: 'T' }),
    ])
    expect(aguiTypes(out)).toEqual(['RUN_STARTED', 'STATE_SNAPSHOT', 'RUN_FINISHED'])
  })
})
