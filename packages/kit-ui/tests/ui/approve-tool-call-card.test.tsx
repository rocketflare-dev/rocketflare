/**
 * The chat card a gated tool call shows (`<unit>.approve-tool-call`): what it will do and send,
 * read from the server; Approve and Cancel answer it with AG-UI's own statuses; once answered,
 * expired, or written past it is read-only and says the outcome.
 */
import {
  jsonResponse,
  makeSession,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  approvalOutcome,
  connectionForTool,
  couldBeConnectionTool,
} from '../../src/components/chat/ApproveToolCallCard'
import { UnitChatCards } from '../../src/components/chat/UnitChatCards'

const CONV = '12121212-1212-4121-8121-121212121212'
const APPROVAL = '34343434-3434-4343-8343-343434343434'
const PATH = `/api/chat/conversations/${CONV}/approvals/${APPROVAL}`
const CARD = [{ name: 'crm.approve-tool-call', value: { approvalId: APPROVAL } }]

const approval = (over: Record<string, unknown> = {}) => ({
  id: APPROVAL,
  conversationId: CONV,
  toolCallId: 'call_1',
  toolName: 'crm_send',
  reason: 'tool_call',
  message: 'Send this note?',
  fields: [
    { label: 'to', value: 'ann@example.com' },
    { label: 'apiKey', value: '(hidden)' },
  ],
  moreFields: 0,
  status: 'pending',
  failed: null,
  outcome: null,
  expiresAt: '2026-12-22T10:10:00.000Z',
  answeredAt: null,
  createdAt: '2026-12-22T10:00:00.000Z',
  ...over,
})

const render = (current = true, continueAfterApproval?: (approvalId: string) => void) =>
  renderWithProviders(
    <UnitChatCards
      cards={CARD}
      context={{
        conversationId: CONV,
        current,
        ...(continueAfterApproval && { continueAfterApproval }),
      }}
    />
  )

afterEach(() => vi.unstubAllGlobals())

describe('the chat approval card', () => {
  it('puts the service’s own question after Approve, and answers with the choice pressed', async () => {
    const question = {
      title: 'Allow this app to add the event?',
      text: 'Chat about echo\nSunday 09:00',
      choices: [
        { value: 'ONCE', label: 'Allow once' },
        { value: 'ALWAYS', label: 'Always allow' },
      ],
      declineLabel: 'Don’t allow',
    }
    const goOn = vi.fn()
    const sent: unknown[] = []
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval()),
      [`POST ${PATH}`]: (init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)))
        return jsonResponse(
          sent.length === 1
            ? approval({ question, cardDigest: 'sha256:q' })
            : approval({ question, status: 'resolved', failed: false })
        )
      },
    })
    render(true, goOn)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Always allow' }))
    expect(screen.getByText(/Sunday 09:00/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Don’t allow' })).toBeInTheDocument()
    expect(goOn).not.toHaveBeenCalled()
    await screen.findByText('Approved: done.')
    expect(sent).toEqual([
      { status: 'resolved' },
      { status: 'resolved', cardDigest: 'sha256:q', choice: 'ALWAYS' },
    ])
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('shows what the call will do and send, from the server, with Approve and Cancel', async () => {
    stubFetch({ [`GET ${PATH}`]: () => jsonResponse(approval()) })
    render()
    const card = await screen.findByTestId('approve-tool-call-card')
    await within(card).findByText('Send this note?')
    expect(within(card).getByText('ann@example.com')).toBeInTheDocument()
    expect(within(card).getByText('(hidden)')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Approve' })).toBeEnabled()
    expect(within(card).getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('shows the card the tool wrote in place of the input, as plain text', async () => {
    const card = {
      title: 'Remove “Prices” for good?',
      rows: [
        { label: 'Address', value: '<b>/prices</b> https://example.test' },
        { label: 'Pages that link here', value: ['Home', ''] },
        { label: 'Seen by', before: 'Everyone', after: null },
        { label: 'Forms', value: [] },
        { label: 'Note', value: 'Fine\nSeen by' },
      ],
      warnings: ['Two forms stop working.'],
      undo: false,
      confirmLabel: 'Remove',
    }
    const answered = approval({
      card,
      status: 'resolved',
      failed: false,
      outcome: 'Removed Prices',
    })
    const fetchMock = stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval({ card, cardDigest: 'sha256:shown' })),
      [`POST ${PATH}`]: () => jsonResponse(answered),
    })
    render()
    const group = await screen.findByRole('group', { name: 'Remove “Prices” for good?' })
    const view = within(group)
    expect(view.getByText('<b>/prices</b> https://example.test')).toBeInTheDocument()
    expect(view.queryByRole('link')).toBeNull()
    expect(view.getAllByRole('listitem').map(li => li.textContent)).toEqual(['Home', '(empty)'])
    expect(view.getByText('Everyone').closest('dd')).toHaveTextContent(/^Now ?Everyone$/)
    expect(view.getAllByText('(none)').map(none => none.closest('dd')?.textContent)).toEqual([
      'After(none)',
      '(none)',
    ])
    // A line break in a value is marked: it cannot pass for a row of its own.
    expect(view.getByText(/^Fine/)).toHaveTextContent('Fine ↵ Seen by')
    expect(view.getByText('Two forms stop working.').closest('p')).toHaveTextContent('Warning:')
    expect(view.getByText('This cannot be undone.')).toBeInTheDocument()
    expect(view.queryByText('ann@example.com')).toBeNull()
    expect(view.queryByRole('button', { name: 'Approve' })).toBeNull()

    fireEvent.click(view.getByRole('button', { name: 'Remove' }))
    await screen.findByText('Approved: Removed Prices')
    expect(requestBody(fetchMock, `POST ${PATH}`)).toEqual({
      status: 'resolved',
      cardDigest: 'sha256:shown',
    })
    expect(screen.getByText('<b>/prices</b> https://example.test')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('tells its own words from a value’s, and shows spaces that matter', async () => {
    const rows = [
      { label: 'A', value: '(none)' },
      { label: 'B', before: null, after: 'x  ' },
      { label: 'C', before: 'a b', after: 'a  b' },
      { label: 'D', before: 'a', after: 'b' },
    ]
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval({ card: { title: 'T', rows, undo: false } })),
    })
    render()
    const [typed, own] = await screen.findAllByText('(none)')
    expect(typed?.closest('.surface-inset')).not.toBeNull()
    expect(own?.closest('.surface-inset')).toBeNull()
    expect(screen.getByText(/^x/)).toHaveTextContent('x␣␣')
    expect(screen.getAllByText('These two differ only in their spaces.')).toHaveLength(1)
  })

  it('says an approved call is running until its result comes, or is not coming', async () => {
    const running = { status: 'resolved', failed: null, outcome: null }
    let answer = approval({ ...running, answeredAt: new Date().toISOString() })
    stubFetch({ [`GET ${PATH}`]: () => jsonResponse(answer) })
    const view = render()
    await screen.findByText('Approved. Running…')
    expect(screen.queryByRole('button')).toBeNull()
    answer = approval({ ...running, failed: false, outcome: 'Sent' })
    await screen.findByText('Approved: Sent', undefined, { timeout: 4_000 })
    view.unmount()

    answer = approval({ ...running, answeredAt: '2026-12-22T10:01:00.000Z' })
    render()
    await screen.findByText(/its result is not known/)
  })

  it('says how to undo it, where the tool’s card says so', async () => {
    const card = { title: 'Publish?', undo: 'Publish version 3 again.', altered: true }
    stubFetch({ [`GET ${PATH}`]: () => jsonResponse(approval({ card })) })
    render()
    const how = await screen.findByText('Publish version 3 again.')
    expect(how.closest('div')).toHaveTextContent(/^To undo it ?Publish version 3 again\.$/)
    expect(screen.getByText(/held hidden characters/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
  })

  it('Approve posts `resolved` and then reads Approved: done, with no buttons', async () => {
    const fetchMock = stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval()),
      [`POST ${PATH}`]: () =>
        jsonResponse(
          approval({ status: 'resolved', failed: false, answeredAt: '2026-12-22T10:01:00.000Z' })
        ),
    })
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await screen.findByText('Approved: done.')
    expect(requestBody(fetchMock, `POST ${PATH}`)).toEqual({ status: 'resolved' })
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('Cancel posts `cancelled` and then reads Declined', async () => {
    const fetchMock = stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval()),
      [`POST ${PATH}`]: () => jsonResponse(approval({ status: 'cancelled' })),
    })
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await screen.findByText('Declined.')
    expect(requestBody(fetchMock, `POST ${PATH}`)).toEqual({ status: 'cancelled' })
  })

  it('is read-only once the person has written again, and says Expired', async () => {
    stubFetch({ [`GET ${PATH}`]: () => jsonResponse(approval()) })
    render(false)
    await screen.findByText('Expired.')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says why nothing ran when that ended the ask', async () => {
    let status = 'pending'
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval({ status })),
      [`POST ${PATH}`]: () => {
        status = 'expired'
        const body = { error: 'It has changed.', statusCode: 409, code: 'approval_unavailable' }
        return jsonResponse(body, 409)
      },
    })
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.queryByRole('button')).toBeNull())
    expect(screen.getByRole('alert')).toHaveTextContent('It has changed.')
  })

  it('shows what happened, not an old refusal, once it was answered elsewhere', async () => {
    let status = 'pending'
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval({ status, failed: false })),
      [`POST ${PATH}`]: () => {
        status = 'resolved'
        const body = { error: 'Not now.', statusCode: 409, code: 'approval_unavailable' }
        return jsonResponse(body, 409)
      },
    })
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await screen.findByText('Approved: done.')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says why the call can no longer run, and keeps Cancel', async () => {
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval()),
      [`POST ${PATH}`]: () =>
        jsonResponse(
          {
            error:
              'This can no longer run here: the organisation changed how this tool may be used. Ask again.',
            statusCode: 409,
            code: 'approval_unavailable',
            details: { reason: 'not_offered' },
          },
          409
        ),
    })
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('the organisation changed how this tool may be used')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled())
  })

  it('R2 the outcome line shows the result’s own summary once approved', async () => {
    stubFetch({
      [`GET ${PATH}`]: () =>
        jsonResponse(
          approval({
            status: 'resolved',
            failed: false,
            outcome: 'Published q4-report',
            answeredAt: '2026-12-22T10:01:00.000Z',
          })
        ),
    })
    render()
    expect(await screen.findByRole('status')).toHaveTextContent('Approved: Published q4-report')
  })

  it('R1 Approve, then the chat is asked to go on from it', async () => {
    const continueAfter = vi.fn()
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval()),
      [`POST ${PATH}`]: () =>
        jsonResponse(
          approval({ status: 'resolved', failed: false, answeredAt: '2026-12-22T10:01:00.000Z' })
        ),
    })
    render(true, continueAfter)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(continueAfter).toHaveBeenCalledWith(APPROVAL))
    expect(continueAfter).toHaveBeenCalledTimes(1)
  })

  it('R1 Cancel also asks the chat to go on, so the assistant acknowledges it', async () => {
    const continueAfter = vi.fn()
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval()),
      [`POST ${PATH}`]: () => jsonResponse(approval({ status: 'cancelled' })),
    })
    render(true, continueAfter)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(continueAfter).toHaveBeenCalledWith(APPROVAL))
  })

  it('R1 an answer refused (409) does not ask the chat to go on', async () => {
    const continueAfter = vi.fn()
    stubFetch({
      [`GET ${PATH}`]: () => jsonResponse(approval()),
      [`POST ${PATH}`]: () =>
        jsonResponse(
          { error: 'Already answered', statusCode: 409, code: 'approval_not_pending' },
          409
        ),
    })
    render(true, continueAfter)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
    expect(continueAfter).not.toHaveBeenCalled()
  })

  it('words every outcome', () => {
    expect(approvalOutcome({ status: 'resolved', failed: false }, true)).toBe('Approved: done.')
    expect(approvalOutcome({ status: 'resolved', failed: true }, true)).toBe(
      'Approved, but it did not work.'
    )
    expect(approvalOutcome({ status: 'cancelled', failed: null }, true)).toBe('Declined.')
    expect(approvalOutcome({ status: 'expired', failed: null }, true)).toBe('Expired.')
    expect(approvalOutcome({ status: 'pending', failed: null }, true)).toBeNull()
    expect(approvalOutcome({ status: 'pending', failed: null }, false)).toBe('Expired.')
    expect(
      approvalOutcome({ status: 'resolved', failed: false, outcome: 'Published q4-report' }, true)
    ).toBe('Approved: Published q4-report')
    expect(
      approvalOutcome({ status: 'resolved', failed: true, outcome: 'Server said no' }, true)
    ).toBe('Approved, but it did not work: Server said no')
  })

  describe("an AI tool connection's tool", () => {
    const LOGO = 'data:image/png;base64,iVBORw0KGgo='
    const SERVERS = '/api/integrations/mcp/servers'
    const server = (logo: string | null) => ({
      id: '56565656-5656-4565-8565-565656565656',
      slug: 'acme',
      title: 'Acme tracker',
      url: 'https://tools.acme.example/mcp',
      auth: { kind: 'oauth2' },
      ownership: 'org',
      logo,
      toolsFetchedAt: '2026-12-22T10:00:00.000Z',
      toolCount: 2,
      exposedToolCount: 2,
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
      createdByUserId: null,
      updatedByUserId: null,
    })
    const renderAs = (features: string[]) =>
      renderWithProviders(
        <UnitChatCards cards={CARD} context={{ conversationId: CONV, current: true }} />,
        { session: makeSession({ features: features as never }) }
      )

    it("shows the service's logo beside the ask, as the app keeps it", async () => {
      stubFetch({
        [`GET ${PATH}`]: () => jsonResponse(approval({ toolName: 'acme_create_issue' })),
        [SERVERS]: () => jsonResponse({ items: [server(LOGO)] }),
      })
      renderAs(['integrations'])
      const card = await screen.findByTestId('approve-tool-call-card')
      await waitFor(() => expect(card.querySelector('img')?.getAttribute('src')).toBe(LOGO))
      expect(within(card).getByText('Send this note?')).toBeInTheDocument()
    })

    it('asks for nothing without the integrations feature, and a tool of no connection leaves the card as it is', async () => {
      let fetchMock = stubFetch({
        [`GET ${PATH}`]: () => jsonResponse(approval({ toolName: 'acme_create_issue' })),
        [SERVERS]: () => jsonResponse({ items: [server(LOGO)] }),
      })
      const view = renderAs([])
      let card = await screen.findByTestId('approve-tool-call-card')
      await within(card).findByText('Send this note?')
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes(SERVERS))).toBe(false)
      expect(card.querySelector('img')).toBeNull()
      view.unmount()

      fetchMock = stubFetch({
        [`GET ${PATH}`]: () => jsonResponse(approval({ toolName: 'crm_send' })),
        [SERVERS]: () => jsonResponse({ items: [server(LOGO)] }),
      })
      renderAs(['integrations'])
      card = await screen.findByTestId('approve-tool-call-card')
      await within(card).findByText('Send this note?')
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([u]) => String(u).includes(SERVERS))).toBe(true)
      )
      expect(card.querySelector('img')).toBeNull()
      expect(card.querySelector('[aria-hidden].surface-inset')).toBeNull()
    })

    it('knows which names could be a connection tool, and finds its connection', () => {
      expect(couldBeConnectionTool('acme_search')).toBe(true)
      expect(couldBeConnectionTool('acme-tracker_search')).toBe(true)
      expect(couldBeConnectionTool('search')).toBe(false)
      expect(couldBeConnectionTool('_search')).toBe(false)
      expect(couldBeConnectionTool('Acme_search')).toBe(false)
      expect(couldBeConnectionTool(undefined)).toBe(false)
      const servers = [server(null), { ...server(null), slug: 'acme-tracker' }] as never
      expect(connectionForTool('acme_search', servers)?.slug).toBe('acme')
      expect(connectionForTool('acme-tracker_search', servers)?.slug).toBe('acme-tracker')
      expect(connectionForTool('acmex_search', servers)).toBeUndefined()
    })
  })
})
