/**
 * The kit's chat conversations as their owner acts on them — every rule behind
 * `routes/chat.ts` except the stream itself (`chat-turn.ts`). Each entry point asserts its own
 * CASL action from the `auth.ability` it is handed, first — `read` / `create` / `update` /
 * `delete Conversation` (every member), and `manage AiConfig` (admin-level) on top for the stats
 * panel and a manual compaction — then checks a raw path id (`requireUuid`), so a 403 comes before
 * a 404.
 *
 * **Ownership is the predicate**: every query names the auth context's tenant AND the caller
 * (`ownConversation`), so another member's thread is a 404 — admins and global admins included.
 * `manage AiConfig` widens WHAT an owner sees about their own thread, never WHOSE threads.
 *
 * A create resolves the chat client FIRST, so a tenant with no provider gets the 503
 * `ai_not_configured` before any row exists, and freezes the provider and model it resolved. A
 * manual compaction ENQUEUES (`chat.compact`, `force`), and is a 409 `nothing_to_compact` when
 * nothing has left the context window — a job guaranteed to no-op would look like one that worked.
 */

import type {
  ChatContextRef,
  CompactConversationResponse,
  Conversation,
  ConversationListQuery,
  ConversationStats,
  ConversationWithMessages,
  CreateConversationRequest,
  Message,
  OpenChatContextRequest,
  OpenChatContextResponse,
  StopChatReplyRequest,
  StopChatReplyResponse,
} from '@rocketflare/kit-contracts/ai/chat'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { pageWindow } from '@rocketflare/kit-core/http/pagination'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { enqueueJob, type ValidatedJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { unitPlacement } from '@rocketflare/kit-core/org/internal/domain-settings'
import { actorOrPublic } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { and, asc, count, desc, eq, sql } from 'drizzle-orm'
import type { AiConfig } from '../config'
import type { AiDatabase } from '../internal/database'
import { resolveChat } from '../models/internal/resolve'
import { type ConversationRow, conversations, type MessageRow, messages } from '../schema'
import type { AgentToolContext } from '../tool-loop/internal/context'
import { pendingCompaction, selectHistoryWindow } from './chat-history'
import { chatRunEnded, requestChatRunStop } from './chat-runs'
import { buildConversationStats } from './chat-stats'
import { contextKey, contextOf, openChatContext } from './internal/contexts'

/** Whose conversations, in which tenant. `tenantId` is the auth context's, never the request's. */
interface ConversationScope {
  db: AiDatabase
  tenantId: string
  /** Its `ability` (asserted) and `user.id` — the owner every query names. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
}

function toConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    tenantId: row.tenantId,
    userId: row.userId,
    title: row.title,
    provider: row.provider,
    model: row.model,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastMessageAt: row.lastMessageAt,
    domain: row.domain,
    visibility: row.visibility,
    contextKind: row.contextKind,
  }
}

function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role,
    content: row.content,
    toolCalls: row.toolCalls,
    usage: row.usage,
    provider: row.provider,
    model: row.model,
    stopReason: row.stopReason,
    createdAt: row.createdAt,
  }
}

/** The ownership read: tenant AND user, or 404. Asserts nothing; the entry points do. */
async function ownConversation(
  db: AiDatabase,
  tenantId: string,
  userId: string,
  id: string
): Promise<ConversationRow> {
  const row = await db.query.conversations.findFirst({
    where: and(
      eq(conversations.id, id),
      eq(conversations.tenantId, tenantId),
      eq(conversations.userId, userId)
    ),
  })
  if (!row) throw new NotFoundError('Conversation not found')
  return row
}

/** A conversation's turns, oldest first, in its tenant. */
function turnsOf(db: AiDatabase, tenantId: string, conversationId: string): Promise<MessageRow[]> {
  return db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.tenantId, tenantId)))
    .orderBy(asc(messages.createdAt), asc(messages.id))
}

/** `GET /api/chat/conversations`: `read Conversation`; the caller's own, newest activity first. */
export async function listConversationsAs(
  deps: ConversationScope,
  query: ConversationListQuery
): Promise<{ items: Conversation[]; total: number }> {
  const { db, tenantId, auth } = deps
  assertCan(auth.ability, 'read', 'Conversation')
  const { limit, offset } = pageWindow(query)
  const where = and(eq(conversations.tenantId, tenantId), eq(conversations.userId, auth.user.id))
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(conversations)
      .where(where)
      .orderBy(sql`${conversations.lastMessageAt} DESC NULLS LAST`, desc(conversations.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(conversations).where(where),
  ])
  return { items: rows.map(toConversation), total: total?.n ?? 0 }
}

/**
 * `POST /api/chat/conversations`: `create Conversation`, then what it is about (a chat on a page:
 * refused unless the person may see it), then the client (503 before any row), then the row with the
 * provider and model frozen.
 */
export async function createConversationAs(
  deps: ConversationScope & {
    cfg: AiConfig
    platform: Pick<Platform, 'ai'>
    defer: Defer
    /** What `request.context` is opened with (`chatContextReader`). */
    reader?: () => AgentToolContext
  },
  request: CreateConversationRequest
): Promise<Conversation> {
  const { db, tenantId, auth, cfg, platform, defer } = deps
  assertCan(auth.ability, 'create', 'Conversation')
  const about = request.context && (await aboutOf(deps, request.context))
  const resolved = await resolveChat(db, cfg, platform, tenantId, { promptKey: 'chat' })
  const [row] = await db
    .insert(conversations)
    .values({
      tenantId,
      userId: auth.user.id,
      title: request.title ?? 'New conversation',
      provider: resolved.provider,
      model: resolved.model,
      // The app's own chat, or the unit whose page the chat is on.
      domain: CORE_UNIT_ID,
      visibility: 'tenant',
      ...about,
    })
    .returning()
  if (!row) throw new Error('conversations: insert returned no row')
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'conversation.created',
        subjectType: 'Conversation',
        subjectId: row.id,
        metadata: { provider: row.provider, model: row.model },
      },
      auth.actor
    )
  )
  return toConversation(row)
}

/** The columns of a thread about `ref`, once its unit let the person see it. */
async function aboutOf(
  deps: ConversationScope & { reader?: () => AgentToolContext },
  ref: ChatContextRef
) {
  if (!deps.reader) throw new Error('createConversationAs: a chat context needs its reader')
  const ctx = deps.reader()
  const { unitId, ref: opened } = await openChatContext(ctx, ref)
  const { visibility } = await unitPlacement(deps.db, ctx.units, deps.tenantId, unitId)
  return {
    domain: unitId,
    visibility,
    contextKind: ref.kind,
    contextRef: opened,
    contextKey: await contextKey(opened),
  }
}

/**
 * `POST /api/chat/contexts/open`: `read Conversation`, then what the chat is about, opened as the
 * person; then their own latest thread about it.
 */
export async function openChatContextAs(
  deps: ConversationScope & { cfg: AiConfig; reader: () => AgentToolContext },
  { context }: OpenChatContextRequest
): Promise<OpenChatContextResponse> {
  const { db, tenantId, auth, cfg, reader } = deps
  assertCan(auth.ability, 'read', 'Conversation')
  const { ref, title } = await openChatContext(reader(), context)
  const [row] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.tenantId, tenantId),
        eq(conversations.userId, auth.user.id),
        eq(conversations.contextKind, context.kind),
        eq(conversations.contextKey, await contextKey(ref))
      )
    )
    .orderBy(desc(conversations.createdAt), desc(conversations.id))
    .limit(1)
  return { title, conversation: row ? toConversation(row) : null, tools: cfg.CHAT_KNOWLEDGE_TOOLS }
}

/** How long a Stop waits for the reply to be over before it says it cannot tell. */
const STOP_WAIT_MS = 25_000
const STOP_CHECK_MS = 250

/**
 * `POST /api/chat/conversations/:id/stop`: `update Conversation`, the id, the owner; then the reply
 * is asked to stop, and the answer waits until it has. A reply that is already over is `ended`.
 */
export async function stopChatReplyAs(
  deps: ConversationScope,
  rawId: string | undefined,
  { messageId }: StopChatReplyRequest,
  { waitMs = STOP_WAIT_MS }: { waitMs?: number } = {}
): Promise<StopChatReplyResponse> {
  const { db, tenantId } = deps
  const conversation = await conversationForTurnAs(deps, rawId)
  const run = { tenantId, conversationId: conversation.id, id: messageId }
  await requestChatRunStop(db, run)
  return { ended: await chatRunEnded(db, run, { waitMs, everyMs: STOP_CHECK_MS }) }
}

/** `GET /api/chat/conversations/:id`: `read Conversation`, the id, the owner; then the turns. */
export async function getConversationAs(
  deps: ConversationScope,
  rawId: string | undefined
): Promise<ConversationWithMessages> {
  const { db, tenantId, auth } = deps
  assertCan(auth.ability, 'read', 'Conversation')
  const row = await ownConversation(db, tenantId, auth.user.id, requireUuid(rawId, 'id'))
  const turns = await turnsOf(db, tenantId, row.id)
  return { ...toConversation(row), messages: turns.map(toMessage) }
}

/**
 * `GET /api/chat/conversations/:id/stats`: `read Conversation` AND `manage AiConfig` (the panel
 * is about cost and model configuration), then the id and the owner — the same ownership filter
 * as the thread itself.
 */
export async function conversationStatsAs(
  deps: ConversationScope & {
    cfg: AiConfig
    /** What the next turn's tools are built with: the request's bindings, platform and units. */
    invocation: Pick<AgentToolContext, 'env' | 'platform' | 'units' | 'contracts'>
    auth: { tenant?: { name: string } | null; user: { name: string } }
  },
  rawId: string | undefined
): Promise<ConversationStats> {
  const { db, tenantId, auth, cfg, invocation } = deps
  assertCan(auth.ability, 'read', 'Conversation')
  assertCan(auth.ability, 'manage', 'AiConfig')
  const row = await ownConversation(db, tenantId, auth.user.id, requireUuid(rawId, 'id'))
  const turns = await turnsOf(db, tenantId, row.id)
  return buildConversationStats(
    db,
    cfg,
    { ...invocation, actor: actorOrPublic(auth.actor) },
    tenantId,
    {
      conversation: row,
      rows: turns,
      tenantName: auth.tenant?.name ?? '',
      userName: auth.user.name,
    }
  )
}

/**
 * `POST /api/chat/conversations/:id/compact`: `read Conversation` AND `manage AiConfig`, the id,
 * the owner; 409 `nothing_to_compact` when nothing is outside the window, else a forced
 * `chat.compact` job (a summary is a model call: enqueued, never run here).
 */
export async function compactConversationAs(
  deps: ConversationScope & {
    cfg: AiConfig
    jobs: ValidatedJobs | null
    logger: Pick<Logger, 'info'>
  },
  rawId: string | undefined
): Promise<CompactConversationResponse> {
  const { db, tenantId, auth, cfg, jobs, logger } = deps
  assertCan(auth.ability, 'read', 'Conversation')
  assertCan(auth.ability, 'manage', 'AiConfig')
  const row = await ownConversation(db, tenantId, auth.user.id, requireUuid(rawId, 'id'))
  const turns = await turnsOf(db, tenantId, row.id)
  const { dropped } = selectHistoryWindow(turns, { maxChars: cfg.CHAT_HISTORY_MAX_CHARS })
  const pending = pendingCompaction(dropped, row.summarisedThroughId)
  if (pending.length === 0) {
    throw new ConflictError(
      "There is nothing outside this conversation's context window to summarise yet.",
      'nothing_to_compact'
    )
  }
  await enqueueJob(jobs, {
    type: 'chat.compact',
    payload: { tenantId, conversationId: row.id, force: true },
  })
  logger.info({ conversationId: row.id, pending: pending.length }, 'chat: compaction requested')
  return {
    conversationId: row.id,
    pendingMessages: pending.length,
    pendingChars: pending.reduce((n, m) => n + m.content.length, 0),
  }
}

/** `DELETE /api/chat/conversations/:id`: `delete Conversation`, the id, the owner; then gone. */
export async function deleteConversationAs(
  deps: ConversationScope,
  rawId: string | undefined
): Promise<void> {
  const { db, tenantId, auth } = deps
  assertCan(auth.ability, 'delete', 'Conversation')
  const row = await ownConversation(db, tenantId, auth.user.id, requireUuid(rawId, 'id'))
  await db
    .delete(conversations)
    .where(and(eq(conversations.id, row.id), eq(conversations.tenantId, tenantId)))
}

/**
 * `POST /api/chat/conversations/:id/messages`, before the stream: `update Conversation`, the id,
 * the owner. The turn itself — budget, resolve, prompt, history, the user row, the stream — is
 * `chat-turn.ts`'s `prepareChatTurn` / `streamChatTurn`.
 */
export async function conversationForTurnAs(
  deps: ConversationScope,
  rawId: string | undefined,
  /** `POST /api/chat/contexts/conversations/:id/…`: an ordinary chat is a 404 there. */
  { aboutSomething = false }: { aboutSomething?: boolean } = {}
): Promise<ConversationRow> {
  const { db, tenantId, auth } = deps
  assertCan(auth.ability, 'update', 'Conversation')
  const row = await ownConversation(db, tenantId, auth.user.id, requireUuid(rawId, 'id'))
  if (aboutSomething && !contextOf(row)) throw new NotFoundError('This chat is not about a page')
  return row
}
