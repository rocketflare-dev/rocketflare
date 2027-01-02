/**
 * `ChatPanel`, the chat a page puts beside what it shows: it opens the person's thread about it,
 * sends only the ref, the hint and their words, tells the page what the assistant is doing (so it can
 * save first, hold its editing and reload), and says plainly when there is no chat to have. Inline it
 * fills its box; at the side one is open at a time, and moves to another record with the page.
 */

import type { KitAguiEvent } from '@rocketflare/kit-contracts/ai/agui'
import { aguiRun, hangingSseResponse, sseResponse } from '@rocketflare/kit-testkit/fixtures/sse'
import {
  errorResponse,
  makeSession,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatPanel, type ChatPanelProps } from '../../src/components/chat/ChatPanel'
import { closeChatPanel, useChatPanel } from '../../src/hooks/useChatPanel'

// Loaded here, under the hook's longer limit: on a busy machine the first import can outlast a `findBy`.
beforeAll(async () => {
  await import('../../src/components/chat/ChatPanelBody')
})

const CONV = '12121212-1212-4121-8121-121212121212'
const USER = '56565656-5656-4565-8565-565656565656'
const REPLY = '78787878-7878-4787-8787-787878787878'
const APPROVAL = '34343434-3434-4343-8343-343434343434'
const KIND = 'deck-fixture.deck'
const context = { kind: KIND, ref: { deckId: 'one' } }
const THREAD = `/api/chat/conversations/${CONV}`
/** Where a chat about a thing sends and goes on: never the ordinary chat's paths. */
const PAGE = `/api/chat/contexts/conversations/${CONV}`
const ASK = `${THREAD}/approvals/${APPROVAL}`

const at = '2026-12-22T10:00:00Z'
const conversation = {
  id: CONV,
  tenantId: '22222222-2222-4222-8222-222222222222',
  userId: '11111111-1111-4111-8111-111111111111',
  title: 'Thread',
  provider: 'anthropic',
  model: 'claude-sonnet-4-5',
  contextKind: KIND,
  createdAt: at,
  updatedAt: at,
  lastMessageAt: null,
}
/** What the second turn of a thread is called: a real thread never repeats an id. */
const SECOND = {
  userMessageId: '57575757-5757-4575-8575-575757575757',
  assistantMessageId: '79797979-7979-4797-8797-797979797979',
}
const message = (role: 'user' | 'assistant', content: string, extra: object = {}) => ({
  id: role === 'user' ? USER : REPLY,
  conversationId: CONV,
  role,
  content,
  createdAt: at,
  ...extra,
})
const run = (options: Partial<Parameters<typeof aguiRun>[0]> = {}) =>
  aguiRun({
    conversationId: CONV,
    userMessageId: message('user', '').id,
    assistantMessageId: REPLY,
    text: ['Done.'],
    ...options,
  })
const finishedCall = (toolCallId: string, name: string, changed: boolean): KitAguiEvent => ({
  type: 'CUSTOM' as KitAguiEvent['type'] & 'CUSTOM',
  name: 'kit.tool.finished',
  value: { toolCallId, name, isError: false, changed },
})
const ended = (stopReason: string) =>
  run().map(event =>
    event.type === 'RUN_FINISHED'
      ? ({ ...event, result: { ...(event.result as object), stopReason } } as KitAguiEvent)
      : event
  )

/** The server: a thread that opens empty, and answers `reply` to each message. */
function server(
  reply: () => Response,
  { open = {}, routes = {} }: { open?: object | (() => Response); routes?: object } = {}
) {
  const messages: ReturnType<typeof message>[] = []
  const calls: string[] = []
  const bodies: Record<string, unknown> = {}
  const post = (path: string, answer: () => unknown) => ({
    [`POST ${path}`]: (init?: RequestInit) => {
      calls.push(path)
      bodies[path] = init?.body ? JSON.parse(String(init.body)) : undefined
      return answer()
    },
  })
  const fetchMock = stubFetch({
    '/api/ai/config/readiness/chat': { ready: true, source: 'org' },
    [THREAD]: () => ({ ...conversation, messages }),
    ...post('/api/chat/contexts/open', () =>
      typeof open === 'function'
        ? open()
        : { title: 'Launch deck', conversation: null, tools: true, ...open }
    ),
    ...post('/api/chat/conversations', () => conversation),
    ...post(`${PAGE}/messages`, () => {
      const { content } = bodies[`${PAGE}/messages`] as { content: string }
      const second = messages.some(m => m.id === USER) && { id: SECOND.userMessageId }
      messages.push(message('user', content, second || {}))
      return reply()
    }),
    ...post(`${THREAD}/stop`, () => ({ ended: true })),
    ...routes,
  })
  return { messages, calls, bodies, fetchMock, post }
}

const card = { name: 'deck-fixture.approve-tool-call', value: { approvalId: APPROVAL } }
const ask = {
  id: APPROVAL,
  conversationId: CONV,
  toolCallId: 't1',
  toolName: 'deck_publish',
  message: 'Publish it?',
  reason: 'tool_call',
  fields: [],
  moreFields: 0,
  card: null,
  cardDigest: null,
  status: 'pending',
  failed: null as boolean | null,
  outcome: null as string | null,
  createdAt: at,
  expiresAt: '2027-12-22T10:00:00Z',
  answeredAt: null as string | null,
}
const askedMessage = () =>
  message('assistant', 'Shall I?', {
    toolCalls: [
      {
        id: 't1',
        name: 'deck_publish',
        input: { deckId: 'one' },
        result: '{"status":"awaiting_approval"}',
        cards: [card],
      },
    ],
  })
/** The reply that asks: all of it, or without its end. */
const askingEvents = (unterminated = false) => {
  const all = run({ text: ['Shall I?'], ...(unterminated && { unterminated: true }) })
  return [...all.slice(0, 3), { type: 'CUSTOM', ...card } as KitAguiEvent, ...all.slice(3)]
}

/** A server whose reply asks, `held.ask` as it stands, and `onPath` answering before the rest. */
function approvable(reply?: () => Response, options?: Parameters<typeof server>[1]) {
  const held = { ask }
  const s = server(
    reply ??
      (() => {
        s.messages.push(askedMessage())
        return sseResponse(askingEvents())
      }),
    options
  )
  const onPath: Record<string, () => Response | Promise<Response>> = {
    [`GET ${ASK}`]: () => Response.json(held.ask),
  }
  const rest = s.fetchMock.getMockImplementation() as NonNullable<
    ReturnType<typeof s.fetchMock.getMockImplementation>
  >
  s.fetchMock.mockImplementation(async (input, init) => {
    const path = `${init?.method ?? 'GET'} ${new URL(String(input), 'http://x').pathname}`
    return onPath[path]?.() ?? rest(input, init)
  })
  return { s, held, onPath }
}

/** What the page hears, in order. */
function listen() {
  const states: string[] = []
  const over: object[] = []
  const props = {
    onStateChange: (state: string) => states.push(state),
    onTurnFinished: (event: object) => over.push(event),
  }
  return { states, over, props }
}

const mount = (props: Partial<ChatPanelProps> = {}, session = makeSession()) =>
  renderWithProviders(<ChatPanel context={context} {...props} />, { session })

async function write(text: string) {
  const box = await screen.findByRole('textbox', { name: 'Message' })
  await waitFor(() => expect(box).not.toBeDisabled())
  fireEvent.change(box, { target: { value: text } })
  // Sending goes on after the key press: the reply's first updates belong to it.
  await act(async () => {
    fireEvent.keyDown(box, { key: 'Enter' })
  })
  return box
}

beforeEach(() => closeChatPanel(KIND))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a chat about what the page shows', () => {
  it('opens a thread about it with the first message, sending ids, the hint and their words', async () => {
    const s = server(() => {
      s.messages.push(message('assistant', 'Done.'))
      return sseResponse(run())
    })
    mount({ hint: { slide: 2 } })
    expect(await screen.findByRole('heading', { name: 'Launch deck' })).toBeInTheDocument()
    expect(s.calls).toEqual(['/api/chat/contexts/open'])
    await write('Make it shorter')
    expect(await screen.findByText('Done.')).toBeInTheDocument()
    expect(s.bodies).toMatchObject({
      '/api/chat/contexts/open': { context },
      '/api/chat/conversations': { context },
      [`${PAGE}/messages`]: { content: 'Make it shorter', hint: { slide: 2 } },
    })
    expect(Object.keys(s.bodies[`${PAGE}/messages`] as object).sort()).toEqual(['content', 'hint'])
  })

  it('returns to their thread about it, and New chat starts another', async () => {
    const s = server(() => sseResponse(run()), { open: { conversation } })
    s.messages.push(message('user', 'Earlier'), message('assistant', 'As I said.'))
    mount()
    expect(await screen.findByText('As I said.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
    await waitFor(() => expect(screen.queryByText('As I said.')).toBeNull())
    expect(s.calls).not.toContain('/api/chat/conversations')
    s.messages.length = 0
    await write('Again')
    await waitFor(() => expect(s.calls).toContain('/api/chat/conversations'))
  })

  it('lets the page save first, and sends nothing when it could not', async () => {
    const s = server(() => sseResponse(run()))
    const beforeSend = vi.fn(async () => {
      expect(s.calls).toEqual(['/api/chat/contexts/open'])
      if (beforeSend.mock.calls.length === 1) throw new Error('The draft could not be saved.')
    })
    const states: string[] = []
    mount({ beforeSend, onStateChange: state => states.push(state) })
    const box = await write('Make it shorter')
    expect(await screen.findByRole('alert')).toHaveTextContent('The draft could not be saved.')
    expect(s.calls).toEqual(['/api/chat/contexts/open'])
    // Their words are not lost.
    expect(box).toHaveValue('Make it shorter')
    expect(states).toEqual(['running', 'failed'])
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(s.calls).toContain(`${PAGE}/messages`))
    await waitFor(() => expect(states.at(-1)).toBe('finished'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('tells the page what each tool did, then that the reply is over', async () => {
    const input = { deckId: 'one', language: 'en' }
    const tools = [{ id: 't1', name: 'deck_edit', input, result: '{"summary":"Edited slide 2"}' }]
    const all = run({ tools })
    const cut = all.findIndex(event => event.type === 'TOOL_CALL_RESULT') + 1
    server(() =>
      sseResponse([...all.slice(0, cut), finishedCall('t1', 'deck_edit', true), ...all.slice(cut)])
    )
    const told: unknown[] = []
    mount({
      onToolFinished: event => told.push(event),
      onTurnFinished: event => told.push(event),
      onStateChange: state => told.push(state),
    })
    await write('Edit it')
    await waitFor(() => expect(told).toHaveLength(4))
    expect(told).toEqual([
      'running',
      {
        name: 'deck_edit',
        input,
        result: { summary: 'Edited slide 2' },
        summary: 'Edited slide 2',
        isError: false,
        changed: true,
      },
      { outcome: 'finished', settled: true },
      'finished',
    ])
  })

  it('waits on an approval card, runs through the answer and what follows, then ends', async () => {
    const { held, onPath } = approvable()
    const going = hangingSseResponse(run({ unterminated: true, text: ['Published'] }))
    onPath[`POST ${ASK}`] = () => {
      held.ask = { ...ask, status: 'resolved', failed: false, outcome: 'Published.' }
      return Response.json(held.ask)
    }
    onPath[`POST ${PAGE}/approvals/${APPROVAL}/continue`] = () => going.response
    const states: string[] = []
    const tools: object[] = []
    const beforeSend = vi.fn()
    mount({
      beforeSend,
      onStateChange: state => states.push(state),
      onToolFinished: event => tools.push(event),
    })
    await write('Publish')
    const approve = await screen.findByRole('button', { name: 'Approve' })
    await waitFor(() => expect(states).toEqual(['running', 'waiting']))
    fireEvent.click(approve)
    await screen.findByText('Published')
    expect(beforeSend).toHaveBeenCalledTimes(2)
    expect(states).toEqual(['running', 'waiting', 'running'])
    expect(tools).toMatchObject([
      { name: 'deck_publish', input: { deckId: 'one' }, summary: 'Published.', changed: true },
    ])
    await act(async () => {
      for (const event of run().slice(-2)) going.push(event)
      going.close()
    })
    await waitFor(() => expect(states).toEqual(['running', 'waiting', 'running', 'finished']))
  })

  it('stops on the server, and says so once nothing more can run', async () => {
    const going = hangingSseResponse(run({ unterminated: true, text: ['Working'] }))
    const s = server(() => going.response)
    const states: string[] = []
    const over: object[] = []
    mount({ onStateChange: state => states.push(state), onTurnFinished: e => over.push(e) })
    await write('Go')
    await screen.findByText('Working')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(s.bodies[`${THREAD}/stop`]).toEqual({ messageId: REPLY }))
    expect(states).toEqual(['running', 'stopping'])
    expect(over).toEqual([])
    await act(async () => {
      for (const event of ended('stopped').slice(-2)) going.push(event)
      going.close()
    })
    await waitFor(() => expect(states).toEqual(['running', 'stopping', 'stopped']))
    expect(over).toEqual([{ outcome: 'stopped', settled: true }])
  })

  it('names what a reply that ended early did as it was shown, one refused included', async () => {
    const s = server(() => sseResponse(run()), { open: { conversation } })
    s.messages.push(
      message('assistant', 'Half way.', {
        stopReason: 'max_turns',
        toolCalls: [
          { id: 'c1', name: 'deck_read', input: {}, result: 'x', label: 'Reading Launch deck' },
          {
            id: 'c2',
            name: 'deck_note',
            input: {},
            result: 'Refused',
            isError: true,
            label: 'Noting',
          },
          {
            id: 'c3',
            name: 'deck_copy',
            input: {},
            result: '{"summary":"Copied"}',
            label: 'Copying',
          },
        ],
      })
    )
    mount()
    for (const words of ['Reading Launch deck', 'Noting', 'Copied']) {
      expect(await screen.findByText(words)).toBeInTheDocument()
    }
    expect(screen.queryByText('deck_read')).not.toBeInTheDocument()
  })

  it('offers to go on when a reply took all the steps it may', async () => {
    const s = server(() => {
      if (s.messages.length > 1) return sseResponse(run(SECOND))
      s.messages.push(message('assistant', 'Half way.', { stopReason: 'max_turns' }))
      return sseResponse(ended('max_turns'))
    })
    const over: object[] = []
    mount({ onTurnFinished: event => over.push(event) })
    await write('Go')
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(s.bodies[`${PAGE}/messages`]).toEqual({ content: 'Continue' }))
    expect(over[0]).toEqual({ outcome: 'limit', settled: true })
  })
})

describe('what the page holds is let go', () => {
  it('when Approve is pressed while the reply that asked still streams', async () => {
    const going = hangingSseResponse(askingEvents(true))
    const { s, held, onPath } = approvable(() => going.response)
    let answer = () => {}
    const answered = new Promise<void>(resolve => {
      answer = resolve
    })
    onPath[`POST ${ASK}`] = async () => {
      await answered
      held.ask = {
        ...ask,
        status: 'resolved',
        failed: false,
        outcome: 'Published.',
        answeredAt: at,
      }
      return Response.json(held.ask)
    }
    const continued = vi.fn(() => sseResponse(run()))
    onPath[`POST ${PAGE}/approvals/${APPROVAL}/continue`] = continued
    const { states, over, props } = listen()
    mount(props)
    await write('Publish')
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    // The reply ends, so its card is mounted again, while the approved call runs.
    await act(async () => {
      s.messages.push(askedMessage())
      for (const event of run().slice(-2)) going.push(event)
      going.close()
    })
    await waitFor(() => expect(over).toHaveLength(1))
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    expect(states).toEqual(['running'])
    await act(async () => answer())
    await waitFor(() => expect(states).toEqual(['running', 'finished']))
    expect(continued).toHaveBeenCalledTimes(1)
    expect(over).toHaveLength(2)
  })

  function Host({ props }: { props: Partial<ChatPanelProps> }) {
    const [deckId, setDeck] = useState<string | null>('one')
    const { busy } = useChatPanel(KIND)
    return (
      <>
        <output>{busy ? 'held' : 'free'}</output>
        <button type="button" onClick={() => setDeck('two')}>
          Next record
        </button>
        <button type="button" onClick={() => setDeck(null)}>
          Leave
        </button>
        {deckId && <ChatPanel context={{ kind: KIND, ref: { deckId } }} {...props} />}
      </>
    )
  }

  it.each([
    ['Next record', 'idle'],
    ['Leave', 'stopped'],
  ])(
    'on "%s" during a reply: the server is asked to stop it, then it is over',
    async (press, end) => {
      const going = hangingSseResponse(run({ unterminated: true, text: ['Working'] }))
      let ended = () => {}
      const { s, onPath } = approvable(() => going.response)
      onPath[`POST ${THREAD}/stop`] = () =>
        new Promise(resolve => {
          ended = () => resolve(Response.json({ ended: true }))
        })
      const { states, over, props } = listen()
      renderWithProviders(<Host props={props} />, { session: makeSession() })
      await write('Go')
      await screen.findByText('Working')
      expect(screen.getByText('held')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: press }))
      // A call of it may still be running, whatever the page shows now.
      await waitFor(() => expect(states).toEqual(['running', 'stopping']))
      expect(screen.getByText('held')).toBeInTheDocument()
      expect(over).toEqual([])
      await act(async () => ended())
      await waitFor(() => expect(states).toEqual(['running', 'stopping', end]))
      expect(over).toEqual([{ outcome: 'stopped', settled: true }])
      expect(screen.getByText('free')).toBeInTheDocument()
      expect(s.calls).toContain(`${PAGE}/messages`)
    }
  )

  it('by Stop, when the page’s own step before a message or an approval never ends', async () => {
    const never = () => new Promise<void>(() => {})
    const { s } = approvable(undefined, { open: { conversation } })
    s.messages.push(message('user', 'Publish'), askedMessage())
    const { states, over, props } = listen()
    mount({ ...props, beforeSend: never })
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(states.at(-1)).toBe('waiting'))
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
    await write('Go')
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(over).toHaveLength(2))
    expect(over).toEqual([
      { outcome: 'stopped', settled: true },
      { outcome: 'stopped', settled: true },
    ])
    expect(s.calls).toEqual(['/api/chat/contexts/open'])
  })

  it('once for a message or an approval that was refused', async () => {
    const { s, onPath } = approvable(
      () => errorResponse(429, 'The budget is used up', 'ai_budget_exceeded'),
      { open: { conversation } }
    )
    s.messages.push(message('user', 'Publish'), askedMessage())
    onPath[`POST ${ASK}`] = () => errorResponse(409, 'It has changed.', 'approval_unavailable')
    const { over, props } = listen()
    mount(props)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText('It has changed.')).toBeInTheDocument()
    expect(over).toEqual([{ outcome: 'failed', settled: true, message: 'It has changed.' }])
    await write('Go')
    expect(await screen.findByText('The budget is used up')).toBeInTheDocument()
    await waitFor(() => expect(over).toHaveLength(2))
  })

  it('not before a call approved before a reload has said how it went', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { s, held } = approvable(undefined, { open: { conversation } })
    held.ask = { ...ask, status: 'resolved', answeredAt: new Date().toISOString() }
    s.messages.push(message('user', 'Publish'), askedMessage())
    const { states, props } = listen()
    const tools: object[] = []
    mount({ ...props, onToolFinished: event => tools.push(event) })
    await waitFor(() => expect(states).toEqual(['waiting', 'running']))
    held.ask = { ...held.ask, failed: false, outcome: 'Published.' }
    // The panel asks again every 2 s.
    await act(() => vi.advanceTimersByTimeAsync(2_000))
    await waitFor(() => expect(states.at(-1)).toBe('idle'))
    // The page hears of the change it made.
    expect(tools).toMatchObject([{ name: 'deck_publish', summary: 'Published.', changed: true }])
  })

  it('once even when the page’s own listener throws', async () => {
    server(() => sseResponse(run()))
    const over = vi.fn(() => {
      throw new Error('the page broke')
    })
    const { states, props } = listen()
    mount({ ...props, onTurnFinished: over })
    await write('Go')
    await waitFor(() => expect(states.at(-1)).toBe('finished'))
    expect(over).toHaveBeenCalledTimes(1)
  })

  it('by New chat, which waits for nothing', async () => {
    const { s } = approvable(undefined, { open: { conversation } })
    s.messages.push(message('user', 'Publish'), askedMessage())
    const { states, props } = listen()
    mount(props)
    await waitFor(() => expect(states).toEqual(['waiting']))
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
    await waitFor(() => expect(states).toEqual(['waiting', 'idle']))
    s.messages.length = 0
    await write('Go')
    await waitFor(() => expect(states.at(-1)).toBe('waiting'))
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
    await waitFor(() => expect(states.at(-1)).toBe('idle'))
  })
})

describe('what goes wrong around it', () => {
  it('keeps the reply on screen when the record’s name cannot be read again', async () => {
    let opens = 0
    const going = hangingSseResponse(run({ unterminated: true, text: ['Working'] }))
    server(() => going.response, {
      open: () =>
        ++opens === 1
          ? Response.json({ title: 'Launch deck', conversation: null, tools: true })
          : errorResponse(500, 'Something went wrong', 'internal'),
    })
    mount()
    await write('Go')
    await waitFor(() => expect(opens).toBe(2))
    expect(await screen.findByText('Working')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sends nothing on a thread an older version of the app opened as an ordinary one', async () => {
    const { s, onPath } = approvable()
    const { contextKind: _, ...ordinary } = conversation
    onPath['POST /api/chat/conversations'] = () => Response.json(ordinary, { status: 201 })
    mount()
    const box = await write('Go')
    expect(await screen.findByRole('alert')).toHaveTextContent('The app is being updated')
    expect(box).toHaveValue('Go')
    expect(s.calls).toEqual(['/api/chat/contexts/open'])
  })
})

describe('when there is no chat to have', () => {
  it('says why, with no box to write in', async () => {
    server(() => sseResponse(run()), {
      open: () => errorResponse(404, 'There is no such deck', 'not_found'),
    })
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no such deck')
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('says AI is not configured', async () => {
    const s = server(() => sseResponse(run()), {
      routes: { '/api/ai/config/readiness/chat': { ready: false, source: 'none' } },
    })
    mount()
    await waitFor(() => expect(screen.getByText('AI is not configured')).toBeInTheDocument())
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(s.fetchMock).toHaveBeenCalled()
  })

  it('says when chat’s tools are switched off', async () => {
    server(() => sseResponse(run()), { open: { tools: false } })
    mount()
    expect(await screen.findByText(/tools are switched off here/)).toBeInTheDocument()
  })
})

describe('at the side', () => {
  function Page() {
    const [deckId, setDeck] = useState('one')
    const chat = useChatPanel(KIND)
    return (
      <>
        <button type="button" onClick={() => setDeck('two')}>
          Next record
        </button>
        <button type="button" onClick={() => chat.open({ message: 'What is this?' })}>
          Ask about this
        </button>
        <button type="button" onClick={() => chat.open({ message: 'Summarise it', send: true })}>
          Summarise
        </button>
        <ChatPanel context={{ kind: KIND, ref: { deckId } }} placement="side" label="Chat" />
        <ChatPanel
          context={{ kind: 'deck-fixture.other', ref: { id: 'x' } }}
          placement="side"
          label="Other chat"
        />
      </>
    )
  }
  const dialogs = () => screen.queryAllByRole('dialog', { name: 'Chat' })

  it('opens from its button, closes with Escape, and shows one at a time', async () => {
    const s = server(() => sseResponse(run()))
    renderWithProviders(<Page />, { session: makeSession() })
    const button = await screen.findByRole('button', { name: 'Chat' })
    expect(dialogs()).toHaveLength(0)
    expect(s.calls).toEqual([])
    fireEvent.click(button)
    expect(await screen.findByRole('heading', { name: 'Launch deck' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Other chat' }))
    await waitFor(() => expect(dialogs()).toHaveLength(1))
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    fireEvent.keyDown(dialogs()[0] as HTMLElement, { key: 'Escape' })
    expect(dialogs()).toHaveLength(0)
    expect(button).toHaveFocus()
  })

  it('moves to another record with the page', async () => {
    const s = server(() => sseResponse(run()))
    renderWithProviders(<Page />, { session: makeSession() })
    fireEvent.click(await screen.findByRole('button', { name: 'Chat' }))
    await screen.findByRole('heading', { name: 'Launch deck' })
    fireEvent.click(screen.getByRole('button', { name: 'Next record' }))
    await waitFor(() =>
      expect(s.bodies['/api/chat/contexts/open']).toEqual({
        context: { kind: KIND, ref: { deckId: 'two' } },
      })
    )
    expect(dialogs()).toHaveLength(1)
  })

  it('opens with the person’s message in the box, or sent as theirs', async () => {
    const s = server(() => sseResponse(run()))
    renderWithProviders(<Page />, { session: makeSession() })
    fireEvent.click(await screen.findByRole('button', { name: 'Ask about this' }))
    const box = await screen.findByRole('textbox', { name: 'Message' })
    await waitFor(() => expect(box).toHaveValue('What is this?'))
    expect(box).toHaveFocus()
    expect(s.calls).not.toContain(`${PAGE}/messages`)
    fireEvent.click(screen.getByRole('button', { name: 'Summarise' }))
    await waitFor(() => expect(s.bodies[`${PAGE}/messages`]).toEqual({ content: 'Summarise it' }))
    expect(within(screen.getByRole('log')).getByText('Summarise it')).toBeInTheDocument()
  })

  it('opens one of several about the same kind', async () => {
    server(() => sseResponse(run()))
    renderWithProviders(
      <main>
        {['one', 'two'].map(deckId => (
          <ChatPanel
            key={deckId}
            context={{ kind: KIND, ref: { deckId } }}
            placement="side"
            label={`Ask ${deckId}`}
          />
        ))}
      </main>,
      { session: makeSession() }
    )
    for (const deckId of ['one', 'two']) {
      const button = await screen.findByRole('button', { name: `Ask ${deckId}` })
      fireEvent.click(button)
      await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'true'))
      expect(dialogs()).toHaveLength(1)
    }
  })

  it('sends what was asked about one record on no other', async () => {
    const s = server(() => sseResponse(run()))
    function List() {
      const [deckId, setDeck] = useState<string | null>(null)
      const chat = useChatPanel(KIND)
      const archive = (id: string) =>
        chat.open({ message: `Archive ${id}`, send: true, ref: { deckId: id } })
      return (
        <>
          <button type="button" onClick={() => chat.open({ message: 'Archive it', send: true })}>
            Archive
          </button>
          <button type="button" onClick={() => archive('one')}>
            Archive one
          </button>
          <button type="button" onClick={() => archive('two')}>
            Archive two
          </button>
          <button type="button" onClick={chat.close}>
            Close
          </button>
          <button type="button" onClick={() => setDeck('two')}>
            Show two
          </button>
          {deckId && <ChatPanel context={{ kind: KIND, ref: { deckId } }} />}
        </>
      )
    }
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
    renderWithProviders(<List />, { session: makeSession() })
    // Asked where no chat was, and closed; then about another record than the one shown.
    press('Archive')
    press('Close')
    press('Show two')
    await screen.findByRole('textbox', { name: 'Message' })
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled())
    press('Archive one')
    expect(s.calls).toEqual(['/api/chat/contexts/open'])
    press('Archive two')
    await waitFor(() => expect(s.bodies[`${PAGE}/messages`]).toEqual({ content: 'Archive two' }))
  })

  it('is a modal sheet where there is no room beside the page', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.showModal = showModal
    try {
      server(() => sseResponse(run()))
      renderWithProviders(<Page />, { session: makeSession() })
      const button = await screen.findByRole('button', { name: 'Chat' })
      fireEvent.click(button)
      await waitFor(() => expect(dialogs()).toHaveLength(1))
      expect(showModal).toHaveBeenCalledTimes(1)
      fireEvent(dialogs()[0] as HTMLElement, new Event('cancel', { cancelable: true }))
      expect(dialogs()).toHaveLength(0)
      expect(button).toHaveFocus()
    } finally {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    }
  })
})
