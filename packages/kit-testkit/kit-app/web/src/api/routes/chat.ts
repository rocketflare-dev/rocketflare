// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/chat.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/chat`: persisted conversations + one streaming route. Ownership is the `userId`
 * filter on EVERY query (with the tenant predicate): another member's thread is a 404, admins
 * included.
 *
 * Thin: every rule — the CASL actions, the raw id, the ownership read, the 503 before a row, the
 * 409 before a compaction job — is `services/ai/conversations.ts`'s. Only the stream is here.
 *
 * `POST /conversations/:id/messages` hands `prepareChatTurn` the service's read of the caller's
 * own conversation, unawaited, and it does everything else that can fail as a JSON envelope (the
 * caps, resolve the client — a 503 `ai_not_configured` arrives before any row exists — build the
 * prompt, read the history), its reads started together and judged in that order (the
 * conversation's 403 and 404 first), then persists the user turn; then `streamChatTurn` streams the answer in **AG-UI**
 * (`services/ai/chat-turn.ts`, the one implementation the protocol endpoint `POST /api/agui/run`
 * also calls). Both take the Hono context — the stream's transport, database and flush are the
 * request's — so they stay where the stream is. Frames are spec AG-UI: `data: <json>` with no
 * `event:` line, or protobuf when the client negotiates it.
 *
 * `…/approvals/:approvalId` is a tool call the turn asked the caller to approve (a card under the
 * answer): read it, or answer it. Every rule — the caller's own conversation and ask, the expiry,
 * the one compare-and-set, the tool rebuilt for the caller and checked again — is
 * `answerChatApproval`'s (`@rocketflare/kit-agents/interrupts/chat-approvals`). Once answered, its card
 * asks `…/continue`: the assistant goes on from the outcome in a turn of its own, streamed like any
 * reply, with no user message added; `prepareChatTurn`'s `afterApprovalId` holds every rule (the
 * caller's own answered ask, continued once, nothing written since).
 */

import {
  answerChatApproval,
  getChatApprovalAs,
} from '@rocketflare/kit-agents/interrupts/chat-approvals'
import {
  chatContextReader,
  chatToolsFor,
  prepareChatTurn,
  streamChatTurn,
} from '@rocketflare/kit-ai/chat/chat-turn'
import {
  compactConversationAs,
  conversationForTurnAs,
  conversationStatsAs,
  createConversationAs,
  deleteConversationAs,
  getConversationAs,
  listConversationsAs,
  openChatContextAs,
  stopChatReplyAs,
} from '@rocketflare/kit-ai/chat/conversations'
import {
  answerChatApprovalRequestSchema,
  conversationListQuerySchema,
  createConversationRequestSchema,
  openChatContextRequestSchema,
  sendMessageRequestSchema,
  sendPageChatMessageRequestSchema,
  stopChatReplyRequestSchema,
} from '@rocketflare/kit-contracts/ai/chat'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const chatRouter = createRouter()

chatRouter.get('/conversations', validate('query', conversationListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listConversationsAs({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})

chatRouter.post('/conversations', validate('json', createConversationRequestSchema), async c => {
  const { db, tenantId, auth, cfg, defer } = withAuthAndDb(c)
  const conversation = await createConversationAs(
    { db, tenantId, auth, cfg, platform: platformOf(c), defer, reader: () => chatContextReader(c) },
    c.req.valid('json')
  )
  return c.json(conversation, 201)
})

// A chat on a page (`ChatPanel`): what it is about, opened as the caller, and their thread on it.
chatRouter.post('/contexts/open', validate('json', openChatContextRequestSchema), async c => {
  const { db, tenantId, auth, cfg } = withAuthAndDb(c)
  const deps = { db, tenantId, auth, cfg, reader: () => chatContextReader(c) }
  return c.json(await openChatContextAs(deps, c.req.valid('json')))
})

chatRouter.get('/conversations/:id', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await getConversationAs({ db, tenantId, auth }, c.req.param('id')))
})

// The chat inspector: admin+ on top of the same ownership filter — it widens WHAT an owner sees
// about their own thread, never WHOSE threads are visible.
chatRouter.get('/conversations/:id/stats', async c => {
  const { db, tenantId, auth, cfg } = withAuthAndDb(c)
  const invocation = {
    env: c.env,
    platform: platformOf(c),
    ...hostOf(c),
  }
  return c.json(
    await conversationStatsAs({ db, tenantId, auth, cfg, invocation }, c.req.param('id'))
  )
})

// Summarise now: ENQUEUES (`force`), 409 when nothing has left the context window.
chatRouter.post('/conversations/:id/compact', async c => {
  const { db, tenantId, auth, cfg, logger } = withAuthAndDb(c)
  const body = await compactConversationAs(
    { db, tenantId, auth, cfg, logger, jobs: platformOf(c).jobs },
    c.req.param('id')
  )
  return c.json(body, 202)
})

chatRouter.delete('/conversations/:id', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  await deleteConversationAs({ db, tenantId, auth }, c.req.param('id'))
  return c.body(null, 204)
})

chatRouter.post(
  '/conversations/:id/messages',
  validate('json', sendMessageRequestSchema),
  async c => {
    const { db, tenantId, auth } = withAuthAndDb(c)
    const conversation = conversationForTurnAs({ db, tenantId, auth }, c.req.param('id'))
    const { content } = c.req.valid('json')
    return streamChatTurn(c, await prepareChatTurn(c, conversation, content))
  }
)

// The same for a chat about a thing, on paths of its own: an app without them answers 404, never an
// ordinary reply with every tool.
chatRouter.post(
  '/contexts/conversations/:id/messages',
  validate('json', sendPageChatMessageRequestSchema),
  async c => {
    const { db, tenantId, auth } = withAuthAndDb(c)
    const about = { aboutSomething: true }
    const conversation = conversationForTurnAs({ db, tenantId, auth }, c.req.param('id'), about)
    const { content, hint } = c.req.valid('json')
    return streamChatTurn(c, await prepareChatTurn(c, conversation, content, { hint }))
  }
)

// Ends a reply that is being written, and answers once it is over.
chatRouter.post(
  '/conversations/:id/stop',
  validate('json', stopChatReplyRequestSchema),
  async c => {
    const { db, tenantId, auth } = withAuthAndDb(c)
    return c.json(
      await stopChatReplyAs({ db, tenantId, auth }, c.req.param('id'), c.req.valid('json'))
    )
  }
)

chatRouter.get('/conversations/:id/approvals/:approvalId', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(
    await getChatApprovalAs({ db, tenantId, auth }, c.req.param('id'), c.req.param('approvalId'))
  )
})

chatRouter.post(
  '/conversations/:id/approvals/:approvalId',
  validate('json', answerChatApprovalRequestSchema),
  async c => {
    const { db, tenantId, auth, cfg, logger, tracer, defer } = withAuthAndDb(c)
    const buildTools = (conversation: Parameters<typeof chatToolsFor>[5]) =>
      chatToolsFor(c, db, undefined, undefined, undefined, conversation)
    const { signal } = c.req.raw
    return c.json(
      await answerChatApproval(
        { db, tenantId, auth, cfg, logger, tracer, buildTools, defer, signal },
        c.req.param('id'),
        c.req.param('approvalId'),
        c.req.valid('json')
      )
    )
  }
)

chatRouter.post('/conversations/:id/approvals/:approvalId/continue', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const conversation = conversationForTurnAs({ db, tenantId, auth }, c.req.param('id'))
  const params = await prepareChatTurn(c, conversation, '', {
    afterApprovalId: c.req.param('approvalId'),
  })
  return streamChatTurn(c, params)
})

chatRouter.post('/contexts/conversations/:id/approvals/:approvalId/continue', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const about = { aboutSomething: true }
  const conversation = conversationForTurnAs({ db, tenantId, auth }, c.req.param('id'), about)
  const params = await prepareChatTurn(c, conversation, '', {
    afterApprovalId: c.req.param('approvalId'),
  })
  return streamChatTurn(c, params)
})
