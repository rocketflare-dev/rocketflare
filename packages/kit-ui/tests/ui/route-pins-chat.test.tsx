/**
 * Request pins for the chat area's UI callers (`/api/chat`): `useChat.ts` and the chat turn's
 * stream client (`lib/aguiStream.ts`). Each case pins the request (method, path and query, body,
 * headers, credentials) and what the caller does with the statuses it branches on: a 503
 * `ai_not_configured` from creating a conversation or sending a turn is the page's (no toast, the
 * typed error), a 401 before the stream reaches the 401 handler, anything else toasts.
 */

import { aguiRun, sseResponse } from '@rocketflare/kit-testkit/fixtures/sse'
import { describe, expect, it } from 'vitest'
import { ApiError, setUnauthorizedHandler } from '../../src/api/api-client'
import {
  useCompactConversation,
  useConversation,
  useConversationStats,
  useConversations,
  useCreateConversation,
  useDeleteConversation,
  useSendMessage,
} from '../../src/hooks/useChat'
import { AiNotConfiguredError, isAiNotConfigured, runChatTurn } from '../../src/streams/aguiStream'
import { envelope, type PinCase, pinRequests, recordFetch } from './helpers/route-pins'

const ID = 'conv/1 ?'
const ID_ENC = encodeURIComponent(ID)
const PLAIN = '44444444-4444-4444-8444-444444444444'

type Mutation = { mutate: (v?: unknown) => void; error: unknown }
const mutate =
  (vars?: unknown) =>
  (m: unknown): void =>
    (m as Mutation).mutate(vars)

const STREAM_HEADERS = {
  accept: 'text/event-stream',
  'content-type': 'application/json',
  'x-requested-with': 'fetch',
  'x-time-zone': expect.any(String),
}

describe('chat: what each hook requests', () => {
  pinRequests([
    {
      name: 'useConversations: no filters',
      hook: () => useConversations(),
      sends: { method: 'GET', url: '/api/chat/conversations' },
    },
    {
      name: 'useConversations: a page',
      hook: () => useConversations({ page: 3, pageSize: 20 }),
      sends: { method: 'GET', url: '/api/chat/conversations?page=3&pageSize=20' },
    },
    {
      name: 'useConversation',
      hook: () => useConversation(ID),
      sends: { method: 'GET', url: `/api/chat/conversations/${ID_ENC}` },
    },
    {
      name: 'useCreateConversation',
      hook: () => useCreateConversation(),
      run: mutate({ title: 'Plans' }),
      sends: { method: 'POST', url: '/api/chat/conversations', body: { title: 'Plans' } },
    },
    {
      name: 'useCreateConversation: no body is {}',
      hook: () => useCreateConversation(),
      run: mutate(),
      sends: { method: 'POST', url: '/api/chat/conversations', body: {} },
    },
    {
      name: 'useCreateConversation: 503 ai_not_configured is the page’s, no toast',
      hook: () => useCreateConversation(),
      run: mutate(),
      sends: { method: 'POST', url: '/api/chat/conversations', body: {} },
      answer: () => envelope(503, 'ai_not_configured'),
      after: (m, { toasts }) => {
        expect(isAiNotConfigured((m as Mutation).error)).toBe(true)
        expect(toasts).toEqual([])
      },
    },
    {
      name: 'useCreateConversation: any other failure toasts',
      hook: () => useCreateConversation(),
      run: mutate(),
      sends: { method: 'POST', url: '/api/chat/conversations', body: {} },
      answer: () => envelope(500, 'internal', 'Boom'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Boom']),
    },
    {
      name: 'useDeleteConversation',
      hook: () => useDeleteConversation(),
      run: mutate(ID),
      sends: { method: 'DELETE', url: `/api/chat/conversations/${ID_ENC}` },
    },
    {
      name: 'useConversationStats',
      hook: () => useConversationStats(PLAIN, { enabled: true }),
      sends: { method: 'GET', url: `/api/chat/conversations/${PLAIN}/stats` },
    },
    {
      name: 'useCompactConversation',
      hook: () => useCompactConversation(PLAIN),
      run: mutate(),
      sends: { method: 'POST', url: `/api/chat/conversations/${PLAIN}/compact` },
    },
    {
      name: 'useSendMessage: the turn is a POST read as an event stream',
      hook: () => useSendMessage(ID),
      run: s => (s as { send: (c: string) => void }).send('Hello'),
      sends: {
        method: 'POST',
        url: `/api/chat/conversations/${ID_ENC}/messages`,
        body: { content: 'Hello' },
        headers: STREAM_HEADERS,
      },
    },
    {
      name: 'useSendMessage: 503 ai_not_configured is the page’s, no toast',
      hook: () => useSendMessage(ID),
      run: s => (s as { send: (c: string) => void }).send('Hello'),
      sends: {
        method: 'POST',
        url: `/api/chat/conversations/${ID_ENC}/messages`,
        body: { content: 'Hello' },
        headers: STREAM_HEADERS,
      },
      answer: () => envelope(503, 'ai_not_configured'),
      after: (s, { toasts }) => {
        expect((s as { error: unknown }).error).toBeInstanceOf(AiNotConfiguredError)
        expect(toasts).toEqual([])
      },
    },
    {
      name: 'useSendMessage: any other refusal toasts its message',
      hook: () => useSendMessage(ID),
      run: s => (s as { send: (c: string) => void }).send('Hello'),
      sends: {
        method: 'POST',
        url: `/api/chat/conversations/${ID_ENC}/messages`,
        body: { content: 'Hello' },
        headers: STREAM_HEADERS,
      },
      answer: () => envelope(429, 'rate_limited', 'Slow down'),
      after: (_s, { toasts }) => expect(toasts).toEqual(['error: Slow down']),
    },
  ] as PinCase<unknown>[])
})

describe('chat: the turn’s stream', () => {
  it('runChatTurn: a whole turn reads to RUN_FINISHED', async () => {
    const events = aguiRun({
      conversationId: PLAIN,
      userMessageId: 'u1',
      assistantMessageId: 'a1',
      text: ['Hi'],
    })
    const sent = recordFetch(() => sseResponse(events))
    const result = await runChatTurn({ conversationId: PLAIN, content: 'Hi', onEvent: () => {} })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toEqual({
      method: 'POST',
      url: `/api/chat/conversations/${PLAIN}/messages`,
      body: { content: 'Hi' },
      headers: STREAM_HEADERS,
      credentials: 'include',
    })
    expect(result).toMatchObject({ completed: true, text: 'Hi' })
  })

  it('runChatTurn: a 401 before the stream rejects and reaches the 401 handler', async () => {
    recordFetch(() => envelope(401, 'unauthorized'))
    const seen: number[] = []
    setUnauthorizedHandler(error => seen.push(error.status))
    try {
      const error = await runChatTurn({ conversationId: PLAIN, content: 'x', onEvent: () => {} })
        .then(() => null)
        .catch(e => e)
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).status).toBe(401)
      await Promise.resolve()
      expect(seen).toEqual([401])
    } finally {
      setUnauthorizedHandler(null)
    }
  })

  it('runChatTurn: a 503 ai_not_configured is the typed error', async () => {
    recordFetch(() => envelope(503, 'ai_not_configured'))
    const error = await runChatTurn({ conversationId: PLAIN, content: 'x', onEvent: () => {} })
      .then(() => null)
      .catch(e => e)
    expect(error).toBeInstanceOf(AiNotConfiguredError)
  })
})
