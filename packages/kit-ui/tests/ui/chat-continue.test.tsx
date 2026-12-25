/**
 * `useSendMessage().continueAfter(approvalId)`: once the person answered an approval card, the
 * assistant goes on by itself. It streams like a send (`POST …/approvals/:approvalId/continue`, no
 * body), adds no bubble of the person's, asks once per approval, and waits for a reply still
 * streaming before it starts.
 */
import { aguiRun, hangingSseResponse, sseResponse } from '@rocketflare/kit-testkit/fixtures/sse'
import { renderWithProviders, stubFetch } from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useConversation, useSendMessage } from '../../src/hooks/useChat'

const CONV = '12121212-1212-4121-8121-121212121212'
const APPROVAL = '34343434-3434-4343-8343-343434343434'
const CONTINUE = `/api/chat/conversations/${CONV}/approvals/${APPROVAL}/continue`
const SEND = `/api/chat/conversations/${CONV}/messages`

const thread = {
  id: CONV,
  tenantId: '22222222-2222-4222-8222-222222222222',
  userId: '11111111-1111-4111-8111-111111111111',
  title: 'Thread',
  provider: 'anthropic',
  model: 'claude-sonnet-4-5',
  createdAt: '2026-12-22T10:00:00Z',
  updatedAt: '2026-12-22T10:00:00Z',
  lastMessageAt: null,
  messages: [],
}

const run = (text: string, unterminated = false) =>
  aguiRun({
    conversationId: CONV,
    userMessageId: '56565656-5656-4565-8565-565656565656',
    assistantMessageId: '78787878-7878-4787-8787-787878787878',
    text: [text],
    ...(unterminated && { unterminated }),
  })

function Chat() {
  const { send, continueAfter, turn } = useSendMessage(CONV)
  const { data } = useConversation(CONV)
  return (
    <>
      <button type="button" onClick={() => send('Hi')}>
        Send
      </button>
      <button type="button" onClick={() => continueAfter(APPROVAL)}>
        Go on
      </button>
      <p data-testid="turn">{turn.text}</p>
      <ul>
        {data?.messages.map(m => (
          <li key={m.id} data-role={m.role}>
            {m.content}
          </li>
        ))}
      </ul>
    </>
  )
}

/** The thread as the server holds it: the continuation's reply joins it once it has streamed. */
function server(text: string) {
  const messages: unknown[] = []
  return {
    thread: () => ({ ...thread, messages }),
    continued: () => {
      messages.push({
        id: '78787878-7878-4787-8787-787878787878',
        conversationId: CONV,
        role: 'assistant',
        content: text,
        createdAt: '2026-12-22T10:02:00Z',
      })
      return sseResponse(run(text))
    },
  }
}

const posts = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([input, init]) => ({
      path: new URL(String(input), 'http://x').pathname,
      body: init?.body,
    }))

describe('the chat continues after an approval', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R1 streams a continuation with no body and no bubble of the person’s', async () => {
    const held = server('It was published.')
    const fetchMock = stubFetch({
      [`/api/chat/conversations/${CONV}`]: held.thread,
      [`POST ${CONTINUE}`]: held.continued,
    })
    renderWithProviders(<Chat />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Go on' }))
    await waitFor(() =>
      expect(document.querySelector('[data-role="assistant"]')).toHaveTextContent(
        'It was published.'
      )
    )
    expect(posts(fetchMock)).toEqual([{ path: CONTINUE, body: undefined }])
    expect(document.querySelector('[data-role="user"]')).toBeNull()
  })

  it('R1 asks once per approval, and waits for a reply still streaming', async () => {
    const hanging = hangingSseResponse(run('First reply', true))
    const held = server('Then I went on.')
    const fetchMock = stubFetch({
      [`/api/chat/conversations/${CONV}`]: held.thread,
      [`POST ${SEND}`]: () => hanging.response,
      [`POST ${CONTINUE}`]: held.continued,
    })
    renderWithProviders(<Chat />)
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByTestId('turn')).toHaveTextContent('First reply'))
    fireEvent.click(screen.getByRole('button', { name: 'Go on' }))
    fireEvent.click(screen.getByRole('button', { name: 'Go on' }))
    expect(posts(fetchMock).map(p => p.path)).toEqual([SEND])
    for (const event of run('First reply').slice(run('First reply', true).length))
      hanging.push(event)
    hanging.close()
    await waitFor(() =>
      expect(screen.getByText('Then I went on.', { selector: 'li' })).toBeInTheDocument()
    )
    expect(posts(fetchMock).map(p => p.path)).toEqual([SEND, CONTINUE])
  })
})
