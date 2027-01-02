/**
 * `/chat/:conversationId`: send → AG-UI frames → the assistant bubble accumulates deltas and
 * shows the usage footnote; Shift+Enter does not send; Stop aborts the stream (a cancelled run
 * emits NO terminal event, and that must not read as an error); a 503 `ai_not_configured` renders
 * the configure call to action (admins) or the "ask an admin" copy.
 */
import { AguiEventType, KIT_CUSTOM_EVENTS } from '@rocketflare/kit-contracts/ai/agui'
import type { Message } from '@rocketflare/kit-contracts/ai/chat'
import { aguiRun, hangingSseResponse, sseResponse } from '@rocketflare/kit-testkit/fixtures/sse'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ChatPage from '@/ui/pages/chat/ChatPage'
import {
  errorResponse,
  IDS,
  makeSession,
  makeTenant,
  paged,
  type RouteTable,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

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

function mount(routes: RouteTable, session = makeSession(), route = `/chat/${CONV}`) {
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
    { route, session }
  )
  return fetchMock
}

async function typeAndSend(text: string) {
  const composer = await screen.findByLabelText('Message')
  await waitFor(() => expect(composer).not.toBeDisabled())
  fireEvent.change(composer, { target: { value: text } })
  // Sending goes on after the key press: the reply's first updates belong to it.
  await act(async () => {
    fireEvent.keyDown(composer, { key: 'Enter' })
  })
}

describe('Chat page', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('/chat?q= puts the words in the message box, and only the person sends them', async () => {
    const fetchMock = mount(
      {
        'POST /api/chat/conversations': conversation,
        [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
        [`POST /api/chat/conversations/${CONV}/messages`]: () => sseResponse(run({ text: ['Hi'] })),
      },
      makeSession(),
      '/chat?q=when%20is%20it%20due'
    )
    const posts = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method?.toUpperCase() === 'POST')
    const composer = await screen.findByLabelText('Message')
    expect(composer).toHaveValue('when is it due')
    expect(composer).toHaveFocus()
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 50)))
    expect(posts()).toEqual([])
    fireEvent.change(composer, { target: { value: 'when is it due?' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    await waitFor(() =>
      expect(requestBody(fetchMock, `POST /api/chat/conversations/${CONV}/messages`)).toMatchObject(
        { content: 'when is it due?' }
      )
    )
  })

  it('streams the reply into an assistant bubble and shows usage only with Stats open', async () => {
    // The stub is stateful: after the POST the thread "has" both messages, as the server would.
    let messages: Array<Omit<Message, 'createdAt'> & { createdAt: string }> = []
    const fetchMock = mount({
      [`/api/chat/conversations/${CONV}`]: () => ({ ...conversation, messages }),
      [`POST /api/chat/conversations/${CONV}/messages`]: () => {
        messages = [
          {
            id: USER_MSG_ID,
            conversationId: CONV,
            role: 'user',
            content: 'Hi there',
            createdAt: now,
          },
          {
            id: ASSISTANT_ID,
            conversationId: CONV,
            role: 'assistant',
            content: 'Hello',
            usage: { inputTokens: 12, outputTokens: 5 },
            createdAt: now,
          },
        ]
        return sseResponse(run({ text: ['Hel', 'lo'] }))
      },
    })

    await typeAndSend('Hi there')

    // Optimistic user bubble, then the accumulated reply and its footnote. `waitFor` + `getBy`
    // rather than `findBy`: the bubbles remount as optimistic ids become persisted ones.
    await waitFor(() => expect(screen.getByText('Hi there')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Hello')).toBeInTheDocument())
    // Token counts are inspector detail: hidden until Stats is open, then under the answer.
    expect(screen.queryByText(/12 in · 5 out tokens/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Stats/ }))
    await waitFor(() => expect(screen.getByText(/12 in · 5 out tokens/)).toBeInTheDocument())
    expect(requestBody(fetchMock, `POST /api/chat/conversations/${CONV}/messages`)).toEqual({
      content: 'Hi there',
    })
    // The person's own votes on the answers, asked for once the answer has its id.
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
        `/api/feedback/mine?target=message&targetIds=${ASSISTANT_ID}`
      )
    )
    // Composer cleared and ready again
    expect(screen.getByLabelText('Message')).toHaveValue('')
    await waitFor(() => expect(screen.getByRole('button', { name: /Send/ })).toBeDisabled())
  })

  it('shows one row per tool call, completed in place rather than appended to', async () => {
    // Mid-stream: the steps belong to the turn in flight and clear when it finishes.
    const hanging = hangingSseResponse(
      run({
        unterminated: true,
        tools: [
          { id: 'c1', name: 'search_knowledge', result: '{}' },
          { id: 'c2', name: 'get_document', result: '{}' },
        ],
      })
    )
    mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      [`POST /api/chat/conversations/${CONV}/messages`]: () => hanging.response,
    })
    await typeAndSend('What is the maintenance schedule?')
    await waitFor(() => expect(screen.getByText('Reading a document')).toBeInTheDocument())
    expect(screen.getByText('Searching the knowledge base')).toBeInTheDocument()
    // A call and its result are ONE row: no separate "Done" line per call.
    expect(screen.queryByText('Done')).not.toBeInTheDocument()
  })

  it("shows a tool's own label (Tool.label) for its call, the kit's words for a kit tool", async () => {
    const hanging = hangingSseResponse(
      run({
        unterminated: true,
        tools: [
          { id: 'c1', name: 'crm_lookup', result: '{}', label: 'Looking up a customer' },
          { id: 'c2', name: 'search_knowledge', result: '{}' },
          { id: 'c3', name: 'unlabelled_tool', result: '{}' },
        ],
      })
    )
    mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      [`POST /api/chat/conversations/${CONV}/messages`]: () => hanging.response,
    })
    await typeAndSend('Who is Harbour View?')
    await waitFor(() => expect(screen.getByText('Looking up a customer')).toBeInTheDocument())
    expect(screen.queryByText('crm_lookup')).not.toBeInTheDocument()
    expect(screen.getByText('Searching the knowledge base')).toBeInTheDocument()
    expect(screen.getByText('unlabelled_tool')).toBeInTheDocument()
  })

  it('shows a document card for what the tools found, streaming and after a reload', async () => {
    // Cards come from `CUSTOM kit.document`, NOT from parsing `TOOL_CALL_RESULT` — that JSON is
    // the knowledge tool's internal shape and a React component must not be coupled to it.
    const DOC = '55555555-5555-4555-8555-555555555555'
    const searchResult = JSON.stringify({
      query: 'schedule',
      documents: [{ documentId: DOC, title: 'Maintenance handbook', totalPassages: 6 }],
    })
    const hanging = hangingSseResponse(
      run({
        unterminated: true,
        text: ['Every quarter.'],
        tools: [{ id: 'c1', name: 'search_knowledge', result: searchResult }],
      })
    )
    mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      [`POST /api/chat/conversations/${CONV}/messages`]: () => hanging.response,
    })
    await typeAndSend('What is the maintenance schedule?')
    const link = await screen.findByRole('link', { name: 'Maintenance handbook' })
    expect(link).toHaveAttribute('href', `/documents/${DOC}`)
    expect(screen.getByText(/6 passages/)).toBeInTheDocument()

    // A reloaded thread derives the same strip from the persisted row's `toolCalls`, through the
    // same pure mapper — nothing about the card is stored.
    vi.unstubAllGlobals()
    mount({
      [`/api/chat/conversations/${CONV}`]: {
        ...conversation,
        messages: [
          {
            id: ASSISTANT_ID,
            conversationId: CONV,
            role: 'assistant',
            content: 'Every quarter.',
            toolCalls: [{ id: 'c1', name: 'search_knowledge', input: {}, result: searchResult }],
            createdAt: now,
          },
        ],
      },
    })
    expect(await screen.findByRole('link', { name: 'Maintenance handbook' })).toHaveAttribute(
      'href',
      `/documents/${DOC}`
    )
  })

  it('shows an entity card for the facts lookup_facts used — only with knowledge facts on', async () => {
    const DOC = '55555555-5555-4555-8555-555555555555'
    const ENTITY = '99999999-9999-4999-8999-999999999999'
    const fact = (over: Record<string, unknown>) => ({
      factId: '77777777-7777-4777-8777-777777777777',
      entity: { kind: 'staging', type: 'crm.customer', id: ENTITY, name: 'Harbour View Dental' },
      key: 'monthly_fee_gbp',
      value: 285,
      valueText: '285',
      state: 'conflicting',
      preferred: false,
      conflictsWith: [],
      sourceKind: 'upload',
      documentId: DOC,
      documentTitle: 'Contract',
      quote: '£285',
      validFrom: null,
      validTo: null,
      observedAt: now,
      ...over,
    })
    const lookup = JSON.stringify({
      entities: [
        {
          entity: {
            kind: 'staging',
            type: 'crm.customer',
            id: ENTITY,
            name: 'Harbour View Dental',
          },
          facts: [
            fact({}),
            fact({ factId: '78787878-7878-4787-8787-787878787878', value: 310, valueText: '310' }),
          ],
        },
      ],
      note: 'Two sources disagree.',
    })
    const thread = {
      ...conversation,
      messages: [
        {
          id: ASSISTANT_ID,
          conversationId: CONV,
          role: 'assistant',
          content: 'Either £285 or £310.',
          toolCalls: [{ id: 'c1', name: 'lookup_facts', input: {}, result: lookup }],
          createdAt: now,
        },
      ],
    }
    const on = makeSession({ features: ['knowledge-facts'] })

    // Streaming: the card arrives as `CUSTOM kit.entity`, derived by the server's own mapper.
    const hanging = hangingSseResponse(
      run({
        unterminated: true,
        text: ['Either.'],
        tools: [{ id: 'c1', name: 'lookup_facts', result: lookup }],
      })
    )
    mount(
      {
        [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
        [`POST /api/chat/conversations/${CONV}/messages`]: () => hanging.response,
      },
      on
    )
    await typeAndSend('What does Harbour View pay?')
    const link = await screen.findByRole('link', { name: 'Harbour View Dental' })
    expect(link).toHaveAttribute('href', `/knowledge/entities/crm.customer/${ENTITY}`)
    expect(screen.getByText('Looking up facts')).toBeInTheDocument()
    // One line for the key: both values, marked once.
    expect(screen.getByText('Conflicting').parentElement).toHaveTextContent('£285£310')

    // Reloaded: the same card from the persisted `toolCalls`.
    cleanup()
    vi.unstubAllGlobals()
    mount({ [`/api/chat/conversations/${CONV}`]: thread }, on)
    expect(await screen.findByRole('link', { name: 'Harbour View Dental' })).toHaveAttribute(
      'href',
      `/knowledge/entities/crm.customer/${ENTITY}`
    )

    // Flag off: the same thread shows no card (it would link to a page that 404s).
    cleanup()
    vi.unstubAllGlobals()
    mount({ [`/api/chat/conversations/${CONV}`]: thread })
    expect(await screen.findByText('Either £285 or £310.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Harbour View Dental' })).not.toBeInTheDocument()
  })

  it('renders a kit notice as a quiet line, not an error', async () => {
    mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      [`POST /api/chat/conversations/${CONV}/messages`]: () =>
        hangingSseResponse([
          ...run({ text: ['Answer.'], unterminated: true }),
          {
            type: AguiEventType.CUSTOM,
            name: KIT_CUSTOM_EVENTS.notice,
            value: { code: 'workers_ai_no_token_streaming' },
          },
        ]).response,
    })
    await typeAndSend('Anything indexed?')
    await waitFor(() =>
      expect(screen.getByText(/cannot stream token by token/)).toBeInTheDocument()
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not send on Shift+Enter', async () => {
    const fetchMock = mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
    })
    const composer = await screen.findByLabelText('Message')
    await waitFor(() => expect(composer).not.toBeDisabled())
    fireEvent.change(composer, { target: { value: 'line one' } })
    fireEvent.keyDown(composer, { key: 'Enter', shiftKey: true })
    expect(requestBody(fetchMock, `POST /api/chat/conversations/${CONV}/messages`)).toBeUndefined()
    expect(composer).toHaveValue('line one')
  })

  it('Stop aborts the stream and returns the composer to idle', async () => {
    const hanging = hangingSseResponse(run({ text: ['Partial'], unterminated: true }))
    mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      [`POST /api/chat/conversations/${CONV}/messages`]: () => hanging.response,
    })
    await typeAndSend('Go on')
    await waitFor(() => expect(screen.getByText('Partial')).toBeInTheDocument())
    fireEvent.click(await screen.findByRole('button', { name: /Stop/ }))
    expect(await screen.findByRole('button', { name: /Send/ })).toBeInTheDocument()
    // No error surfaced for a deliberate stop
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the configure CTA to an admin when the send answers 503 ai_not_configured', async () => {
    mount({
      [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      [`POST /api/chat/conversations/${CONV}/messages`]: () =>
        errorResponse(503, 'No chat provider is configured', 'ai_not_configured'),
    })
    await typeAndSend('Anyone there?')
    const cta = await screen.findByRole('link', { name: 'Configure AI' })
    expect(cta).toHaveAttribute('href', '/settings?tab=ai')
    // The optimistic bubble was taken back: nothing was persisted
    expect(screen.queryByText('Anyone there?')).not.toBeInTheDocument()
  })

  it('tells a member to ask an admin when chat readiness is none', async () => {
    mount(
      {
        '/api/ai/config/readiness/chat': { ready: false },
        '/api/ai/config/readiness': {
          chat: { ready: false, source: 'none' },
          embeddings: { ready: false, source: 'none' },
          decisions: { ready: false, source: 'none' },
          rerank: { ready: false, source: 'none' },
        },
        [`/api/chat/conversations/${CONV}`]: { ...conversation, messages: [] },
      },
      makeSession({ tenant: makeTenant({ role: 'member' }) })
    )
    expect(await screen.findByText('AI is not configured')).toBeInTheDocument()
    expect(screen.getByText(/Ask an administrator/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Configure AI' })).not.toBeInTheDocument()
  })

  it('keeps an open thread readable with no AI configured, the call to action in place of the composer', async () => {
    mount({
      '/api/ai/config/readiness/chat': { ready: false },
      '/api/ai/config/readiness': {
        chat: { ready: false, source: 'none' },
        embeddings: { ready: false, source: 'none' },
        decisions: { ready: false, source: 'none' },
        rerank: { ready: false, source: 'none' },
      },
      [`/api/chat/conversations/${CONV}`]: {
        ...conversation,
        messages: [
          {
            id: USER_MSG_ID,
            conversationId: CONV,
            role: 'user',
            content: 'When is the next service?',
            createdAt: now,
          },
          {
            id: ASSISTANT_ID,
            conversationId: CONV,
            role: 'assistant',
            content: 'Every quarter.',
            createdAt: now,
          },
        ],
      },
    })
    await waitFor(() => expect(screen.getByText('Every quarter.')).toBeInTheDocument())
    expect(screen.getByText('When is the next service?')).toBeInTheDocument()
    expect(screen.getByText('AI is not configured')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Configure AI' })).toHaveAttribute(
      'href',
      '/settings?tab=ai'
    )
    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
  })

  it('after an approval card is answered, the assistant goes on by itself, with no bubble of the person’s', async () => {
    const APPROVAL = '78787878-7878-4787-8787-787878787878'
    const ASK = `/api/chat/conversations/${CONV}/approvals/${APPROVAL}`
    const approval = (over: Record<string, unknown> = {}) => ({
      id: APPROVAL,
      conversationId: CONV,
      toolCallId: 'call_1',
      toolName: 'crm_publish',
      reason: 'tool_call',
      message: 'Publish the report?',
      fields: [],
      moreFields: 0,
      status: 'pending',
      failed: null,
      outcome: null,
      expiresAt: '2099-01-01T00:00:00Z',
      answeredAt: null,
      createdAt: now,
      ...over,
    })
    const asked = {
      id: ASSISTANT_ID,
      conversationId: CONV,
      role: 'assistant',
      content: 'It is waiting for your approval.',
      toolCalls: [
        {
          id: 'call_1',
          name: 'crm_publish',
          input: {},
          result: '{"status":"awaiting_approval"}',
          isError: false,
          cards: [{ name: 'crm.approve-tool-call', value: { approvalId: APPROVAL } }],
        },
      ],
      createdAt: now,
    }
    // Stateful, as the server is: once answered, the ask reads as answered, and the reply the
    // continuation streamed joins the thread.
    const thread: unknown[] = [asked]
    let answered: ReturnType<typeof approval> | null = null
    const fetchMock = mount({
      [`/api/chat/conversations/${CONV}`]: () => ({ ...conversation, messages: thread }),
      [`GET ${ASK}`]: () => answered ?? approval(),
      [`POST ${ASK}`]: () => {
        answered = approval({
          status: 'resolved',
          failed: false,
          outcome: 'Published q4-report',
          answeredAt: now,
        })
        return answered
      },
      [`POST ${ASK}/continue`]: () => {
        thread.push({
          id: '91919191-9191-4919-8919-919191919191',
          conversationId: CONV,
          role: 'assistant',
          content: 'It is published.',
          createdAt: now,
        })
        return sseResponse(
          run({
            userMessageId: '90909090-9090-4909-8909-909090909090',
            assistantMessageId: '91919191-9191-4919-8919-919191919191',
            text: ['It is published.'],
          })
        )
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(screen.getByText('Approved: Published q4-report')).toBeInTheDocument()
    )
    await waitFor(() => expect(screen.getByText('It is published.')).toBeInTheDocument())
    const continued = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(continued.map(([input]) => new URL(String(input), 'http://x').pathname)).toEqual([
      ASK,
      `${ASK}/continue`,
    ])
    expect(requestBody(fetchMock, `POST ${ASK}/continue`)).toBeUndefined()
    expect(document.querySelector('[data-speaker="user"]')).toBeNull()
  })
})
