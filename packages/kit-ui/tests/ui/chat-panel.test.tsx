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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatPanel, type ChatPanelProps } from '../../src/components/chat/ChatPanel'
import { closeChatPanel, useChatPanel } from '../../src/hooks/useChatPanel'

const CONV = '12121212-1212-4121-8121-121212121212'
const REPLY = '78787878-7878-4787-8787-787878787878'
const APPROVAL = '34343434-3434-4343-8343-343434343434'
const KIND = 'deck-fixture.deck'
const context = { kind: KIND, ref: { deckId: 'one' } }
const THREAD = `/api/chat/conversations/${CONV}`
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
const message = (role: 'user' | 'assistant', content: string, extra: object = {}) => ({
  id: role === 'user' ? '56565656-5656-4565-8565-565656565656' : REPLY,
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
  const messages: object[] = []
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
    ...post(`${THREAD}/messages`, () => {
      const { content } = bodies[`${THREAD}/messages`] as { content: string }
      messages.push(message('user', content))
      return reply()
    }),
    ...post(`${THREAD}/stop`, () => ({ ended: true })),
    ...routes,
  })
  return { messages, calls, bodies, fetchMock, post }
}

const mount = (props: Partial<ChatPanelProps> = {}, session = makeSession()) =>
  renderWithProviders(<ChatPanel context={context} {...props} />, { session })

async function write(text: string) {
  const box = await screen.findByRole('textbox', { name: 'Message' })
  await waitFor(() => expect(box).not.toBeDisabled())
  fireEvent.change(box, { target: { value: text } })
  fireEvent.keyDown(box, { key: 'Enter' })
  return box
}

beforeEach(() => closeChatPanel(KIND))
afterEach(() => vi.unstubAllGlobals())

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
      [`${THREAD}/messages`]: { content: 'Make it shorter', hint: { slide: 2 } },
    })
    expect(Object.keys(s.bodies[`${THREAD}/messages`] as object).sort()).toEqual([
      'content',
      'hint',
    ])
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
    await waitFor(() => expect(s.calls).toContain(`${THREAD}/messages`))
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
    const card = { name: 'deck-fixture.approve-tool-call', value: { approvalId: APPROVAL } }
    const asked = {
      id: 't1',
      name: 'deck_publish',
      input: { deckId: 'one' },
      result: '{"status":"awaiting_approval"}',
      cards: [card],
    }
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
      failed: null,
      outcome: null,
      createdAt: at,
      expiresAt: '2027-12-22T10:00:00Z',
      answeredAt: null,
    }
    const held = { ask }
    const s = server(() => {
      s.messages.push(message('assistant', 'Shall I?', { toolCalls: [asked] }))
      const all = run({ text: ['Shall I?'] })
      return sseResponse([
        ...all.slice(0, 3),
        { type: 'CUSTOM', ...card } as KitAguiEvent,
        ...all.slice(3),
      ])
    })
    const going = hangingSseResponse(run({ unterminated: true, text: ['Published'] }))
    s.fetchMock.mockImplementation(
      (previous => async (input, init) => {
        const path = new URL(String(input), 'http://x').pathname
        if (path === ASK && init?.method === 'POST') {
          held.ask = { ...ask, status: 'resolved', failed: false, outcome: 'Published.' } as never
          return Response.json(held.ask)
        }
        if (path === ASK) return Response.json(held.ask)
        if (path === `${ASK}/continue`) return going.response
        return previous(input, init)
      })(s.fetchMock.getMockImplementation() as NonNullable<typeof s.fetchMock>)
    )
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

  it('offers to go on when a reply took all the steps it may', async () => {
    const s = server(() => {
      s.messages.push(message('assistant', 'Half way.', { stopReason: 'max_turns' }))
      return sseResponse(ended('max_turns'))
    })
    const over: object[] = []
    mount({ onTurnFinished: event => over.push(event) })
    await write('Go')
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(s.bodies[`${THREAD}/messages`]).toEqual({ content: 'Continue' }))
    expect(over[0]).toEqual({ outcome: 'limit', settled: true })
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
    expect(s.calls).not.toContain(`${THREAD}/messages`)
    fireEvent.click(screen.getByRole('button', { name: 'Summarise' }))
    await waitFor(() => expect(s.bodies[`${THREAD}/messages`]).toEqual({ content: 'Summarise it' }))
    expect(within(screen.getByRole('log')).getByText('Summarise it')).toBeInTheDocument()
  })
})
