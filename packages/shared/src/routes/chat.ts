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
  compactConversationResponseSchema,
  conversationListQuerySchema,
  conversationSchema,
  conversationStatsSchema,
  conversationWithMessagesSchema,
  createConversationRequestSchema,
  sendMessageRequestSchema,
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
