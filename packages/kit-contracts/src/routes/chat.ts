/**
 * `/api/chat` — the caller's own conversations and the turn that answers one (`route:chat`).
 *
 * The turn is a stream: `POST …/messages` answers `text/event-stream`, one AG-UI event per `data:`
 * frame (no `event:` line), in the order `RUN_STARTED` → `CUSTOM kit.chat.ids` → `STATE_SNAPSHOT`
 * → per model turn the text and tool-call events → `CUSTOM kit.usage` → `RUN_FINISHED`. It ends
 * with `RUN_FINISHED` (the reply is saved) or `RUN_ERROR`; a close with neither is the caller
 * having gone away, a normal end. A tenant with no chat model is refused before the first frame.
 * AG-UI's schemas come from `@ag-ui/core`, so this module is for lazy code only.
 */
import { kitAguiEventSchema } from '../ai/agui'
import {
  answerChatApprovalRequestSchema,
  chatApprovalSchema,
  compactConversationResponseSchema,
  conversationListQuerySchema,
  conversationSchema,
  conversationStatsSchema,
  conversationWithMessagesSchema,
  createConversationRequestSchema,
  openChatContextRequestSchema,
  openChatContextResponseSchema,
  sendMessageRequestSchema,
  sendPageChatMessageRequestSchema,
  stopChatReplyRequestSchema,
  stopChatReplyResponseSchema,
} from '../ai/chat'
import { paginatedResponse } from '../pagination'
import { defineRoute, type RouteError } from './contract'

const NO_MODEL: RouteError = {
  status: 503,
  code: 'ai_not_configured',
  when: 'no chat model resolves for the organisation',
}

const ADMIN_ONLY: RouteError = {
  status: 403,
  code: 'forbidden',
  when: 'the caller is a member: only an admin may',
}

/** `GET /api/chat/conversations?page&pageSize`: the caller's conversations, newest first. */
export const listConversationsRoute = defineRoute({
  id: 'chat.conversations.list',
  method: 'GET',
  path: '/api/chat/conversations',
  query: conversationListQuerySchema,
  response: paginatedResponse(conversationSchema),
})

const NOT_ABOUT_ANYTHING: RouteError = {
  status: 404,
  code: 'not_found',
  when: 'the conversation is not the caller’s, or is about nothing (an ordinary chat)',
}

const NO_SUCH_CONTEXT: RouteError = {
  status: 404,
  code: 'not_found',
  when: 'no unit open to the caller registers the kind, or its ref names nothing they may open',
}

/**
 * `POST /api/chat/contexts/open`: for a chat on a page. The unit opens it as the caller; answers
 * what it is called and their latest thread about it.
 */
export const openChatContextRoute = defineRoute({
  id: 'chat.contexts.open',
  method: 'POST',
  path: '/api/chat/contexts/open',
  body: openChatContextRequestSchema,
  response: openChatContextResponseSchema,
  errors: [NO_SUCH_CONTEXT],
})

/** `POST /api/chat/conversations` → 201, on the model chat resolves to now. */
export const createConversationRoute = defineRoute({
  id: 'chat.conversations.create',
  method: 'POST',
  path: '/api/chat/conversations',
  body: createConversationRequestSchema,
  response: conversationSchema,
  status: [201],
  errors: [NO_MODEL],
})

/** `GET /api/chat/conversations/:id`: one of the caller's conversations with its messages. */
export const getConversationRoute = defineRoute({
  id: 'chat.conversations.get',
  method: 'GET',
  path: '/api/chat/conversations/:id',
  response: conversationWithMessagesSchema,
})

/** `DELETE /api/chat/conversations/:id` → 204. */
export const deleteConversationRoute = defineRoute({
  id: 'chat.conversations.delete',
  method: 'DELETE',
  path: '/api/chat/conversations/:id',
  response: null,
  status: [204],
})

/**
 * `POST /api/chat/conversations/:id/messages`: the user's turn in, the reply out as an AG-UI
 * stream that ends with `RUN_FINISHED` or `RUN_ERROR`.
 */
export const sendMessageRoute = defineRoute({
  id: 'chat.conversations.messages.send',
  method: 'POST',
  path: '/api/chat/conversations/:id/messages',
  body: sendMessageRequestSchema,
  response: kitAguiEventSchema,
  answer: 'sse',
  stream: { terminal: ['RUN_FINISHED', 'RUN_ERROR'], onClose: 'cancelled' },
  errors: [NO_MODEL],
})

/**
 * `POST /api/chat/contexts/conversations/:id/messages`: `sendMessageRoute` for a thread about a thing.
 * It has a path of its own so that a version of the app that knows no such threads answers 404,
 * never an ordinary reply with every tool.
 */
export const sendPageChatMessageRoute = defineRoute({
  id: 'chat.contexts.messages.send',
  method: 'POST',
  path: '/api/chat/contexts/conversations/:id/messages',
  body: sendPageChatMessageRequestSchema,
  response: kitAguiEventSchema,
  answer: 'sse',
  stream: { terminal: ['RUN_FINISHED', 'RUN_ERROR'], onClose: 'cancelled' },
  errors: [NOT_ABOUT_ANYTHING, NO_MODEL],
})

/**
 * `POST /api/chat/conversations/:id/stop`: end a reply that is being written. It starts no further
 * model turn or tool call, keeps what it wrote, and finishes its stream with `stopReason: 'stopped'`.
 * Answers once the reply is over, so `ended: true` means no tool call of it can still run.
 */
export const stopChatReplyRoute = defineRoute({
  id: 'chat.conversations.stop',
  method: 'POST',
  path: '/api/chat/conversations/:id/stop',
  body: stopChatReplyRequestSchema,
  response: stopChatReplyResponseSchema,
  errors: [{ status: 404, code: 'not_found', when: 'the conversation is not the caller’s' }],
})

/** `GET /api/chat/conversations/:id/stats`: what the inspector shows of a thread. Admin+. */
export const conversationStatsRoute = defineRoute({
  id: 'chat.conversations.stats',
  method: 'GET',
  path: '/api/chat/conversations/:id/stats',
  response: conversationStatsSchema,
  errors: [ADMIN_ONLY],
})

/** `POST /api/chat/conversations/:id/compact` → 202: summarise the history now. Admin+. */
export const compactConversationRoute = defineRoute({
  id: 'chat.conversations.compact',
  method: 'POST',
  path: '/api/chat/conversations/:id/compact',
  response: compactConversationResponseSchema,
  status: [202],
  errors: [ADMIN_ONLY],
})

const NO_SUCH_APPROVAL: RouteError = {
  status: 404,
  code: 'not_found',
  when: 'the conversation is not the caller’s, or no ask on it was put to them with that id',
}

const NOT_CONTINUABLE: RouteError = {
  status: 409,
  code: 'approval_not_continuable',
  when: 'it is not answered, it lapsed, it was continued already, or the person wrote again since',
}

/** `GET /api/chat/conversations/:id/approvals/:approvalId`: one of the caller's asks, as its card shows it. */
export const getChatApprovalRoute = defineRoute({
  id: 'chat.approvals.get',
  method: 'GET',
  path: '/api/chat/conversations/:id/approvals/:approvalId',
  response: chatApprovalSchema,
  errors: [NO_SUCH_APPROVAL],
})

/**
 * `POST /api/chat/conversations/:id/approvals/:approvalId`: approve (`resolved`) or decline
 * (`cancelled`) a tool call chat asked the caller about. Only the person who was asked, in their
 * own conversation, before it expires; approving re-checks the tool as it is offered to them now,
 * then runs the stored input once. The result joins the conversation for the next turn.
 */
export const answerChatApprovalRoute = defineRoute({
  id: 'chat.approvals.answer',
  method: 'POST',
  path: '/api/chat/conversations/:id/approvals/:approvalId',
  body: answerChatApprovalRequestSchema,
  response: chatApprovalSchema,
  errors: [
    NO_SUCH_APPROVAL,
    { status: 409, code: 'approval_not_pending', when: 'the ask was already answered' },
    {
      status: 409,
      code: 'approval_expired',
      when: 'its time ran out, or the person wrote again first',
    },
    {
      status: 409,
      code: 'approval_unavailable',
      when: 'the tool may no longer run as asked (policy, trust, exposure, limits, input or its card changed), or `cardDigest` does not name the card',
    },
  ],
})

/**
 * `POST /api/chat/conversations/:id/approvals/:approvalId/continue`: once the caller answered an ask
 * (approved and it ran, or declined), the assistant takes a turn over the thread as it now stands,
 * the outcome included, with no new user message; the reply streams like `sendMessageRoute`'s.
 * Once per answer: a second continue, or one after the person wrote again, is refused.
 */
export const continueChatApprovalRoute = defineRoute({
  id: 'chat.approvals.continue',
  method: 'POST',
  path: '/api/chat/conversations/:id/approvals/:approvalId/continue',
  response: kitAguiEventSchema,
  answer: 'sse',
  stream: { terminal: ['RUN_FINISHED', 'RUN_ERROR'], onClose: 'cancelled' },
  errors: [NO_SUCH_APPROVAL, NOT_CONTINUABLE, NO_MODEL],
})

/**
 * `POST /api/chat/contexts/conversations/:id/approvals/:approvalId/continue`:
 * `continueChatApprovalRoute` for a thread about a thing, on its own path for the same reason as
 * `sendPageChatMessageRoute`.
 */
export const continuePageChatApprovalRoute = defineRoute({
  id: 'chat.contexts.approvals.continue',
  method: 'POST',
  path: '/api/chat/contexts/conversations/:id/approvals/:approvalId/continue',
  response: kitAguiEventSchema,
  answer: 'sse',
  stream: { terminal: ['RUN_FINISHED', 'RUN_ERROR'], onClose: 'cancelled' },
  errors: [NO_SUCH_APPROVAL, NOT_CONTINUABLE, NO_MODEL],
})
