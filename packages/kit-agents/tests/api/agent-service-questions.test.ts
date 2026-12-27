// @vitest-fixture-agents
/**
 * A tool's service asks the person before it acts (`ToolAsks`, MCP elicitation), in an agent run,
 * through the real runtime and the answer route:
 *
 * - the run parks on the service's own question, and the same call goes out once more with the choice;
 * - whoever approves the agent’s calls answers, as for any other ask: `approvers`, else the admins;
 * - what the service left for the second sending never leaves the server;
 * - no, or an answer to another call, sends nothing; a service may ask again;
 * - a call beside it runs once; an approved call may be asked about too.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRunInterrupts, auditEvents, notifications } from '@kit-app/db/schema'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import type { Tool, ToolCallInfo } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { runToolLoop } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { ToolAsks } from '@rocketflare/kit-ai/tool-loop/internal/question'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient, type FakeTurn } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AnyAgentDefinition } from '../../src/definition'
import { listInterrupts } from '../../src/interrupts/internal/interrupts'
import { enqueueRun, getRun } from '../../src/runs/internal/runs'
import { claimStep, executeRun } from '../../src/runtime/internal/runtime'

const state: { client: ChatClient | null } = { client: null }

overrideResolveChatForTests(async () => ({
  client: state.client as ChatClient,
  provider: 'anthropic' as const,
  model: 'claude-sonnet-4-5',
  source: 'tenant' as const,
  billedToPlatform: false,
  maxOutputTokens: 2048,
}))

const db = setupTestDatabase()
const original = AGENTS[FIXTURE_AGENT]

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
  state.client = null
})

function quiet() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

const SECRET = 'opaque-state-of-the-service'

/** A service that asks before it books: `asks` times, then it does it. */
function booking(asks = 1, more: Partial<Tool> = {}) {
  const sent: { input: unknown; answered: ToolCallInfo['answered'] }[] = []
  const tool: Tool<{ title: string }> = {
    name: 'book',
    egress: false,
    sideEffects: true,
    description: 'Book it',
    schema: z.object({ title: z.string() }),
    async handler(input, call) {
      sent.push({ input, answered: call?.answered })
      const round = (call?.answered?.resume as { round?: number } | undefined)?.round ?? 0
      if (round >= asks) return `booked ${input.title}`
      throw new ToolAsks({
        shown: {
          title: 'Send invitations?',
          text: 'Ann will be emailed',
          choices: [
            { value: 'ONCE', label: 'Allow once' },
            { value: 'ALWAYS', label: 'Always allow' },
          ],
          declineLabel: 'Don’t allow',
        },
        resume: { round: round + 1, state: SECRET },
      })
    },
    ...(more as object),
  }
  return { tool, sent }
}

const done: Tool<{ answer: string }> = {
  name: 'answer',
  egress: false,
  description: 'terminal',
  schema: z.object({ answer: z.string() }),
}

const BOOK: FakeTurn = { toolUses: [{ id: 'call_1', name: 'book', input: { title: 'Lunch' } }] }
const END: FakeTurn = { toolUses: [{ id: 'call_end', name: 'answer', input: { answer: 'ok' } }] }

async function started(
  tools: Tool[],
  turns: FakeTurn[],
  {
    person = true,
    approvers = 'requester',
    askLink,
  }: {
    person?: boolean
    approvers?: 'requester' | 'admin'
    askLink?: (input: unknown) => string | null
  } = {}
) {
  const client = new FakeChatClient(turns, 'anthropic')
  state.client = client
  AGENTS[FIXTURE_AGENT] = {
    meta: {
      ...original.meta,
      approvers,
      ...(askLink && { askLink }),
      inputSchema: z.any(),
      outputSchema: z.any(),
    },
    async run(ctx) {
      const resume = await ctx.checkpoint.load()
      const { terminalInput } = await runToolLoop(ctx.chat.client, {
        model: ctx.chat.model,
        system: 's',
        messages: [{ role: 'user', content: 'go' }],
        tools: [...tools, done as Tool],
        admission: ctx.admission,
        approvals: ctx.approvals,
        journal: ctx.journal,
        runApproved: (key, fn) => ctx.once(key, fn),
        onCheckpoint: cp => ctx.checkpoint.save(cp),
        ...(resume ? { resume } : {}),
      })
      return terminalInput
    },
  } as AnyAgentDefinition

  const env = createTestEnv()
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: {},
    userId: person ? user.id : null,
  })
  const params = { runId: run.id, tenantId: tenant.id }
  await claimStep(db, testPlatform(env), quiet(), params, { roles: kitRoles })
  const attempt = () =>
    executeRun(db, loadConfig(env), env, quiet(), params, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      agents: agentDirectory,
    })
  const pending = () => listInterrupts(db, tenant.id, run.id, 'pending')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  return { env, user, tenant, run, client, attempt, pending, cookie }
}

type Started = Awaited<ReturnType<typeof started>>

type Cookie = Started['cookie']

const post = (s: Started, id: string, cookie: Cookie, body: object) =>
  request(
    `/api/agents/runs/${s.run.id}/interrupts/${id}`,
    { method: 'POST', headers: cookie },
    { env: s.env, json: body }
  )

const read = (s: Started, path: string, cookie: Cookie = s.cookie) =>
  request(path, { headers: cookie }, { env: s.env })

async function answer(s: Started, body: object) {
  const [ask] = await s.pending()
  if (!ask) throw new Error('nothing is asked')
  const res = await post(s, ask.id, s.cookie, body)
  return { res, body: await json(res) }
}

const PICK = { status: 'resolved', payload: { value: 'ONCE' } }

/** What the model was told of `id`, in the last request it got. */
function told(client: FakeChatClient, id: string) {
  const blocks = (client.calls.at(-1)?.messages ?? []).flatMap(m =>
    Array.isArray(m.content) ? m.content : []
  )
  return blocks.find(b => b.type === 'tool_result' && b.toolUseId === id)
}

it.each([
  ['the page the agent names', () => '/chat/1?thread=2', '/chat/1?thread=2'],
  ['no page off this site', () => '//example.com', undefined],
  [
    'no page when naming one fails, and still tells them',
    () => {
      throw new Error('no')
    },
    undefined,
  ],
])('tells whoever may answer, with %s', async (_, askLink, link) => {
  const s = await started([booking().tool as Tool], [BOOK, END], { askLink })
  await s.attempt()
  const rows = await db.select().from(notifications).where(eq(notifications.userId, s.user.id))
  expect(rows.map(r => r.data)).toEqual([
    { runId: s.run.id, interruptId: expect.any(String), ...(link && { link }) },
  ])
})

it('parks on the service’s question, and sends the same call once more with the choice', async () => {
  const { tool, sent } = booking()
  const s = await started([tool as Tool], [BOOK, END])
  expect(await s.attempt()).toMatchObject({ status: 'awaiting_input' })
  const [ask] = await s.pending()
  expect(ask).toMatchObject({
    key: 'question:call_1:1',
    kind: 'choice',
    toolCallId: 'call_1',
    message: 'Ann will be emailed',
    spec: {
      title: 'Send invitations?',
      options: [
        { value: 'ONCE', label: 'Allow once' },
        { value: 'ALWAYS', label: 'Always allow' },
      ],
      rejectLabel: 'Don’t allow',
      tool: { name: 'book', input: { title: 'Lunch' } },
    },
  })
  expect(sent).toHaveLength(1)

  // A choice it never offered is refused, and nothing goes out.
  expect((await answer(s, { status: 'resolved', payload: { value: 'X' } })).res.status).toBe(400)
  const ok = await answer(s, PICK)
  expect(ok.res.status).toBe(200)
  expect(await s.attempt()).toMatchObject({ status: 'succeeded' })
  expect(sent).toEqual([
    { input: { title: 'Lunch' }, answered: undefined },
    {
      input: { title: 'Lunch' },
      answered: { choice: 'ONCE', resume: { round: 1, state: SECRET } },
    },
  ])
  expect(told(s.client, 'call_1')).toMatchObject({ content: 'booked Lunch', isError: false })

  const calls = await db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.tenantId, s.tenant.id), eq(auditEvents.type, 'tool.called')))
  expect(calls.map(c => (c.data as { outcome: string }).outcome).sort()).toEqual([
    'interrupted',
    'ok',
  ])
  expect(calls.map(c => c.data)).toContainEqual(
    expect.objectContaining({
      answered: { interruptId: ask?.id, answeredByUserId: s.user.id },
    })
  )
})

it('never lets the service’s own state out', async () => {
  const s = await started([booking().tool as Tool], [BOOK, END])
  await s.attempt()
  const page = await read(s, `/api/agents/runs/${s.run.id}`)
  const inbox = await read(s, '/api/agents/interrupts')
  const seen = [await page.text(), await inbox.text(), JSON.stringify((await answer(s, PICK)).body)]
  expect(seen[0]).toContain('Send invitations?')
  expect(seen[1]).toContain('Send invitations?')
  expect(seen.join()).not.toContain(SECRET)
  await s.attempt()
  expect(JSON.stringify(s.client.calls)).not.toContain(SECRET)
})

it('goes to whoever approves the agent’s calls: here the admins, and not its requester', async () => {
  const { tool, sent } = booking()
  const s = await started([tool as Tool], [BOOK, END], { approvers: 'admin' })
  const admin = await createTestUser(db)
  await linkUserToTenant(db, admin.id, s.tenant.id, 'admin')
  const cookie = sessionCookieHeader(await createTestSession(db, admin.id, s.tenant.id))
  await s.attempt()
  const [ask] = await s.pending()
  expect((await answer(s, PICK)).res.status).toBe(403)
  const canAnswer = async (as: Cookie) =>
    (await json<{ items: unknown[] }>(await read(s, '/api/agents/interrupts?mine=true', as))).items
  expect(await canAnswer(s.cookie)).toEqual([])
  expect(await canAnswer(cookie)).toMatchObject([{ id: ask?.id, canAnswer: true }])
  expect(sent).toHaveLength(1)

  expect((await post(s, ask?.id as string, cookie, PICK)).status).toBe(200)
  expect(await s.attempt()).toMatchObject({ status: 'succeeded' })
  expect(sent).toHaveLength(2)
  const [answered] = await listInterrupts(db, s.tenant.id, s.run.id)
  expect(answered?.resolvedByUserId).toBe(admin.id)
})

it('is not another member’s to answer', async () => {
  const s = await started([booking().tool as Tool], [BOOK, END])
  await s.attempt()
  const other = await createTestUser(db)
  await linkUserToTenant(db, other.id, s.tenant.id, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, other.id, s.tenant.id))
  const [ask] = await s.pending()
  expect((await post(s, ask?.id as string, cookie, PICK)).status).toBe(404)
  expect(await s.pending()).toHaveLength(1)
})

it('sends nothing more when they decline, and tells the model', async () => {
  const { tool, sent } = booking()
  const s = await started([tool as Tool], [BOOK, END])
  await s.attempt()
  expect((await answer(s, { status: 'cancelled' })).res.status).toBe(200)
  expect(await s.attempt()).toMatchObject({ status: 'succeeded' })
  expect(sent).toHaveLength(1)
  expect(told(s.client, 'call_1')).toMatchObject({
    content: expect.stringContaining('nothing was done'),
    isError: false,
  })
})

it('asks again when the service does', async () => {
  const { tool, sent } = booking(2)
  const s = await started([tool as Tool], [BOOK, END])
  await s.attempt()
  await answer(s, PICK)
  expect(await s.attempt()).toMatchObject({ status: 'awaiting_input' })
  expect(await s.pending()).toMatchObject([{ key: 'question:call_1:2' }])
  await answer(s, PICK)
  expect(await s.attempt()).toMatchObject({ status: 'succeeded' })
  expect(sent.map(c => c.answered?.resume)).toEqual([
    undefined,
    { round: 1, state: SECRET },
    { round: 2, state: SECRET },
  ])
})

it('does not send a call other than the one it was asked about', async () => {
  const { tool, sent } = booking()
  const s = await started([tool as Tool], [BOOK, END])
  await s.attempt()
  const [ask] = await s.pending()
  if (ask?.spec.kind !== 'choice') throw new Error('expected a choice')
  await db
    .update(agentRunInterrupts)
    .set({ spec: { ...ask.spec, tool: { name: 'book', input: { title: 'Dinner' } } } })
    .where(eq(agentRunInterrupts.id, ask.id))
  await answer(s, PICK)
  await s.attempt()
  expect(sent).toHaveLength(1)
  expect(told(s.client, 'call_1')).toMatchObject({ isError: true })
})

it('puts a turn’s questions in one park, and runs what stood beside them once', async () => {
  const { tool, sent } = booking()
  const looked: string[] = []
  const look: Tool<{ q: string }> = {
    name: 'look',
    egress: false,
    description: 'read',
    schema: z.object({ q: z.string() }),
    handler: async ({ q }) => {
      looked.push(q)
      return `found ${q}`
    },
  }
  const turn: FakeTurn = {
    toolUses: [
      { id: 'a', name: 'book', input: { title: 'Lunch' } },
      { id: 'b', name: 'look', input: { q: 'x' } },
      { id: 'c', name: 'book', input: { title: 'Dinner' } },
    ],
  }
  const s = await started([tool as Tool, look as Tool], [turn, END])
  await s.attempt()
  expect((await s.pending()).map(a => a.toolCallId).sort()).toEqual(['a', 'c'])
  await answer(s, PICK)
  await answer(s, PICK)
  expect(await s.attempt()).toMatchObject({ status: 'succeeded' })
  expect(looked).toEqual(['x'])
  expect(sent).toHaveLength(4)
  expect(
    ['a', 'b', 'c']
      .map(id => told(s.client, id))
      .map(block => block && 'content' in block && block.content)
  ).toEqual(['booked Lunch', 'found x', 'booked Dinner'])
})

it('puts our approval first, then the service’s question', async () => {
  const { tool, sent } = booking(1, { requiresApproval: true })
  const s = await started([tool as Tool], [BOOK, END])
  await s.attempt()
  expect(await s.pending()).toMatchObject([{ kind: 'approval' }])
  expect(sent).toHaveLength(0)
  await answer(s, { status: 'resolved' })
  expect(await s.attempt()).toMatchObject({ status: 'awaiting_input' })
  expect(await s.pending()).toMatchObject([{ kind: 'choice' }])
  await answer(s, PICK)
  expect(await s.attempt()).toMatchObject({ status: 'succeeded' })
  expect(sent).toHaveLength(2)
  expect(await getRun(db, s.tenant.id, s.run.id)).toMatchObject({ status: 'succeeded' })
})

it('asks the admins in a run nobody requested', async () => {
  const { tool, sent } = booking()
  const s = await started([tool as Tool], [BOOK, END], { person: false })
  const admin = await createTestUser(db)
  await linkUserToTenant(db, admin.id, s.tenant.id, 'admin')
  const cookie = sessionCookieHeader(await createTestSession(db, admin.id, s.tenant.id))
  expect(await s.attempt()).toMatchObject({ status: 'awaiting_input' })
  const [ask] = await s.pending()
  expect((await post(s, ask?.id as string, cookie, PICK)).status).toBe(200)
  expect(await s.attempt()).toMatchObject({ status: 'succeeded' })
  expect(sent).toHaveLength(2)
})
