/**
 * The chat card a gated tool call shows (`<unit>.approve-tool-call`): what it will do and send,
 * read from the server; Approve and Cancel answer it with AG-UI's own statuses; once answered,
 * expired, or written past it is read-only and says the outcome.
 */
import {
  jsonResponse,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { approvalOutcome } from '../../src/components/chat/ApproveToolCallCard'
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
  moreFields: 2,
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
  it('shows what the call will do and send, from the server, with Approve and Cancel', async () => {
    stubFetch({ [`GET ${PATH}`]: () => jsonResponse(approval()) })
    render()
    const card = await screen.findByTestId('approve-tool-call-card')
    await within(card).findByText('Send this note?')
    expect(within(card).getByText('ann@example.com')).toBeInTheDocument()
    expect(within(card).getByText('(hidden)')).toBeInTheDocument()
    expect(within(card).getByText('and 2 more fields')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Approve' })).toBeEnabled()
    expect(within(card).getByRole('button', { name: 'Cancel' })).toBeEnabled()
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
})
