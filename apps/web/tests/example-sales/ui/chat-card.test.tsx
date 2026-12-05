/**
 * `example-sales`' chat card through the app's real chat page: the `CUSTOM example-sales.lead`
 * event its leads tool makes (`Tool.cards`) renders with the component the domain registers in
 * `chatCards`, while streaming and after a reload; a name no unit registers renders nothing.
 */
import { AguiEventType } from '@rocketflare/kit-contracts/ai/agui'
import { aguiRun, sseResponse } from '@rocketflare/kit-testkit/fixtures/sse'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import {
  IDS,
  makeSession,
  paged,
  type RouteTable,
  renderWithProviders,
  stubFetch,
} from '@testkit/integration'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ChatPage from '@/ui/pages/chat/ChatPage'

const CONV = '12121212-1212-4121-8121-121212121212'
const ASSISTANT_ID = '34343434-3434-4343-8343-343434343434'
const USER_MSG_ID = '56565656-5656-4565-8565-565656565656'
const now = '2025-06-01T00:00:00Z'

const conversation = {
  id: CONV,
  tenantId: IDS.tenant,
  userId: IDS.user,
  title: 'New conversation',
  provider: 'anthropic',
  model: 'claude-sonnet-4-5',
  createdAt: now,
  updatedAt: now,
  lastMessageAt: null,
}

const run = (over: Partial<Parameters<typeof aguiRun>[0]> = {}) =>
  aguiRun({
    conversationId: CONV,
    userMessageId: USER_MSG_ID,
    assistantMessageId: ASSISTANT_ID,
    ...over,
  })

const READY = {
  chat: { ready: true, source: 'tenant', provider: 'anthropic', model: 'claude-sonnet-4-5' },
  embeddings: { ready: false, source: 'none' },
  decisions: { ready: false, source: 'none' },
  rerank: { ready: false, source: 'none' },
}

function mount(routes: RouteTable, session = makeSession()) {
  const fetchMock = stubFetch({
    '/api/ai/config/readiness': READY,
    '/api/ai/config/readiness/chat': { ready: true },
    '/api/chat/conversations': paged([conversation]),
    ...routes,
  })
  renderWithProviders(
    <Routes>
      <Route path="/chat/:conversationId?" element={<ChatPage />} />
    </Routes>,
    { route: `/chat/${CONV}`, session }
  )
  return fetchMock
}

async function typeAndSend(text: string) {
  const composer = await screen.findByLabelText('Message')
  await waitFor(() => expect(composer).not.toBeDisabled())
  fireEvent.change(composer, { target: { value: text } })
  fireEvent.keyDown(composer, { key: 'Enter' })
}

describe('example-sales chat card', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('renders a unit tool’s card with its unit’s component, streaming and after a reload', async () => {
    // `CUSTOM example-sales.lead` is the card example-sales' leads tool makes (`Tool.cards`); the
    // domain registers its component in `chatCards`. A name no unit registers renders nothing.
    const LEAD = {
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Ada',
      company: 'Acme',
      status: 'new',
    }
    mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      [`POST /api/chat/conversations/${CONV}/messages`]: () =>
        sseResponse([
          ...run({ text: ['One lead.'], unterminated: true }),
          { type: AguiEventType.CUSTOM, name: 'example-sales.lead', value: LEAD },
          { type: AguiEventType.CUSTOM, name: 'example-sales.nobody', value: { text: 'Ghost' } },
        ]),
    })
    await typeAndSend('Who is Ada?')
    expect(await screen.findByRole('link', { name: 'Ada' })).toHaveAttribute(
      'href',
      `/example-sales?lead=${LEAD.id}`
    )
    expect(screen.queryByText(/Ghost/)).not.toBeInTheDocument()

    vi.unstubAllGlobals()
    cleanup()
    mount({
      [`/api/chat/conversations/${CONV}`]: {
        ...conversation,
        messages: [
          {
            id: ASSISTANT_ID,
            conversationId: CONV,
            role: 'assistant',
            content: 'One lead.',
            toolCalls: [
              {
                id: 'c1',
                name: 'example_sales_leads',
                input: {},
                result: '{}',
                cards: [{ name: 'example-sales.lead', value: LEAD }],
              },
            ],
            createdAt: now,
          },
        ],
      },
    })
    expect(await screen.findByRole('link', { name: 'Ada' })).toBeInTheDocument()
  })
})
