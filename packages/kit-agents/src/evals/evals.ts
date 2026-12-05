/**
 * Promotion from real traffic: turn one assistant message or one agent run into a DRAFT
 * `EvalCase` — `GET /api/evals/export`, read by the CLI's `evals promote`. The draft is honest
 * about what it is:
 *
 * - `input` is what the person asked (the user turn before the answer, or the run's input) and
 *   `messages` the conversation before it, oldest first, capped.
 * - `context` is what the knowledge tools actually RETRIEVED during that answer (the passages
 *   `search_knowledge` returned, grouped by document), so a faithfulness judge grades the case
 *   against the same material the model saw — not against whatever the knowledge base holds today.
 * - `expected.output` is the OBSERVED answer, a starting point for a person to correct. It is never
 *   a gold answer until somebody signs it off, which is the `rf-evals` skill's hard stop.
 * - `expected.tools` is the tools that were called, in order — the trajectory the case pins.
 *
 * Every read carries the tenant predicate. `exportEvalCaseAs` is the entry a route calls: it
 * asserts `read Feedback` (admin-level) first, because the result is another member's
 * conversation, and says so in the answer (`containsTenantData: true`).
 */

import { SEARCH_KNOWLEDGE_TOOL } from '@rocketflare/kit-ai/knowledge/tools/search-knowledge'
import { messages } from '@rocketflare/kit-ai/schema'
import type { ToolCallRecord } from '@rocketflare/kit-contracts/ai/chat'
import type {
  EvalCase,
  EvalContextDoc,
  EvalExportQuery,
  EvalMessage,
} from '@rocketflare/kit-contracts/ai/evals'
import {
  type EvalExportResponse,
  evalCaseSchema,
  evalExportResponseSchema,
} from '@rocketflare/kit-contracts/ai/evals'
import type {
  AgentToolEndEventData,
  AgentToolStartEventData,
} from '@rocketflare/kit-contracts/registry/agents'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, asc, desc, eq, lt, or } from 'drizzle-orm'
import type { AgentsDatabase } from '../internal/database'
import { agentRunEvents, agentRuns, aiFeedback } from '../schema'

/** Earlier turns a promoted chat case keeps — enough to reproduce the turn, not the whole thread. */
const EVAL_EXPORT_HISTORY_MAX = 12

/** Longest context document kept per case; a case file is read by people in a pull request. */
const CONTEXT_DOC_MAX_CHARS = 8000

interface PassageLike {
  text?: unknown
}
interface SearchDocLike {
  title?: unknown
  passages?: PassageLike[]
}

/**
 * The documents a `search_knowledge` answer carried, one entry per document with its passages
 * joined. Tolerant by design: the result JSON is the tool's internal shape (retuned whenever its
 * budget changes), and a draft with less context beats an export that fails.
 */
export function contextFromSearchResult(result: unknown): EvalContextDoc[] {
  let parsed: unknown = result
  if (typeof result === 'string') {
    try {
      parsed = JSON.parse(result)
    } catch {
      return []
    }
  }
  const documents = (parsed as { documents?: SearchDocLike[] } | null)?.documents
  if (!Array.isArray(documents)) return []
  const docs: EvalContextDoc[] = []
  for (const doc of documents) {
    const title = typeof doc.title === 'string' && doc.title ? doc.title : 'Untitled'
    const text = (doc.passages ?? [])
      .map(p => (typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n\n')
      .slice(0, CONTEXT_DOC_MAX_CHARS)
    if (text) docs.push({ title: title.slice(0, 200), text })
  }
  return docs
}

/** Merge per-call context into one list, one entry per title (later passages appended). */
function mergeContext(parts: EvalContextDoc[][]): EvalContextDoc[] {
  const byTitle = new Map<string, string>()
  for (const doc of parts.flat()) {
    const existing = byTitle.get(doc.title)
    if (existing === undefined) byTitle.set(doc.title, doc.text)
    else if (!existing.includes(doc.text)) {
      byTitle.set(doc.title, `${existing}\n\n${doc.text}`.slice(0, CONTEXT_DOC_MAX_CHARS))
    }
  }
  return [...byTitle].map(([title, text]) => ({ title, text }))
}

async function feedbackFor(
  db: AgentsDatabase,
  tenantId: string,
  target: 'message' | 'agent_run',
  targetId: string
): Promise<{ rating: 1 | -1; comment: string | null } | null> {
  // The most recent vote wins when several people rated one run: it is the one that prompted this.
  const [row] = await db
    .select({ rating: aiFeedback.rating, comment: aiFeedback.comment })
    .from(aiFeedback)
    .where(
      and(
        eq(aiFeedback.tenantId, tenantId),
        eq(aiFeedback.target, target),
        eq(aiFeedback.targetId, targetId)
      )
    )
    .orderBy(desc(aiFeedback.updatedAt))
    .limit(1)
  return row ?? null
}

async function caseFromMessage(
  db: AgentsDatabase,
  tenantId: string,
  messageId: string
): Promise<EvalCase> {
  const answer = await db.query.messages.findFirst({
    where: and(
      eq(messages.tenantId, tenantId),
      eq(messages.id, messageId),
      eq(messages.role, 'assistant')
    ),
  })
  if (!answer) throw new NotFoundError('Message not found', 'message_not_found')
  const earlier = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.conversationId, answer.conversationId),
        or(
          lt(messages.createdAt, answer.createdAt),
          and(eq(messages.createdAt, answer.createdAt), lt(messages.id, answer.id))
        )
      )
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(EVAL_EXPORT_HISTORY_MAX + 1)
  const history = earlier
    .reverse()
    .filter(m => m.role === 'user' || m.role === 'assistant') as EvalMessage[]
  const question = history.at(-1)?.role === 'user' ? history.pop() : undefined
  if (!question) {
    throw new NotFoundError('That answer has no question before it', 'message_not_found')
  }
  const calls: ToolCallRecord[] = answer.toolCalls ?? []
  return evalCaseSchema.parse({
    id: `message-${answer.id.slice(0, 8)}`,
    input: question.content,
    messages: history.slice(-EVAL_EXPORT_HISTORY_MAX),
    context: mergeContext(
      calls
        .filter(c => c.name === SEARCH_KNOWLEDGE_TOOL)
        .map(c => contextFromSearchResult(c.result))
    ),
    expected: {
      output: answer.content,
      ...(calls.length ? { tools: calls.map(c => c.name) } : {}),
    },
    tags: ['promoted', 'chat'],
    source: {
      kind: 'message',
      id: answer.id,
      promotedAt: new Date(),
      feedback: await feedbackFor(db, tenantId, 'message', answer.id),
    },
  })
}

async function caseFromRun(db: AgentsDatabase, tenantId: string, runId: string): Promise<EvalCase> {
  const run = await db.query.agentRuns.findFirst({
    where: and(eq(agentRuns.tenantId, tenantId), eq(agentRuns.id, runId)),
  })
  if (!run) throw new NotFoundError('Agent run not found', 'agent_run_not_found')
  const events = await db
    .select({ type: agentRunEvents.type, data: agentRunEvents.data })
    .from(agentRunEvents)
    .where(and(eq(agentRunEvents.tenantId, tenantId), eq(agentRunEvents.runId, runId)))
    .orderBy(asc(agentRunEvents.seq))
  // Tool calls only: a model call the runtime recorded (`kind: 'model'`) is not an expected tool.
  const tools = events
    .filter(e => e.type === 'tool.start' && (e.data as AgentToolStartEventData).kind !== 'model')
    .map(e => (e.data as AgentToolStartEventData).name)
    .filter((name): name is string => typeof name === 'string')
  const context = mergeContext(
    events
      .filter(e => e.type === 'tool.end')
      .map(e => e.data as AgentToolEndEventData)
      .filter(d => d.name === SEARCH_KNOWLEDGE_TOOL)
      .map(d => contextFromSearchResult(d.result))
  )
  const input =
    run.input && typeof run.input === 'object' && !Array.isArray(run.input)
      ? (run.input as Record<string, unknown>)
      : { value: run.input }
  return evalCaseSchema.parse({
    id: `run-${run.id.slice(0, 8)}`,
    input,
    context,
    expected: {
      ...(run.output !== null && run.output !== undefined ? { output: run.output } : {}),
      ...(tools.length ? { tools } : {}),
    },
    tags: ['promoted', 'agent', run.agentKey],
    source: {
      kind: 'agent_run',
      id: run.id,
      promotedAt: new Date(),
      feedback: await feedbackFor(db, tenantId, 'agent_run', run.id),
    },
    agentKey: run.agentKey,
  })
}

/**
 * Whether the app registers the chat unit (`kit:chat`), whose `messages` a message target reads.
 * Without it the table is gone, so a message id is as unknown as a made-up one. `undefined` (a
 * caller that passes no units) keeps the behaviour from before chat was a unit of its own.
 */
function hasChat(units: readonly CoreUnit[] | undefined): boolean {
  return units === undefined || units.some(unit => unit.id === KIT_UNIT_IDS.chat)
}

function exportEvalCase(
  db: AgentsDatabase,
  tenantId: string,
  query: EvalExportQuery
): Promise<EvalCase> {
  if (query.messageId) return caseFromMessage(db, tenantId, query.messageId)
  return caseFromRun(db, tenantId, query.runId as string)
}

/**
 * `GET /api/evals/export`: `read Feedback` (403), then the draft from this tenant's message or run
 * (404 `message_not_found` / `agent_run_not_found` — another tenant's id included).
 */
export async function exportEvalCaseAs(
  deps: {
    db: AgentsDatabase
    tenantId: string
    auth: Pick<AuthContext, 'ability' | 'actor'>
    /** The app's units (`unitsOf(c)`): without the chat unit a message id is a 404. */
    units?: readonly CoreUnit[]
  },
  query: EvalExportQuery
): Promise<EvalExportResponse> {
  assertCan(deps.auth.ability, 'read', 'Feedback')
  if (query.messageId && !hasChat(deps.units)) {
    throw new NotFoundError('Message not found', 'message_not_found')
  }
  const evalCase = await exportEvalCase(deps.db, deps.tenantId, query)
  return evalExportResponseSchema.parse({ case: evalCase, containsTenantData: true })
}
