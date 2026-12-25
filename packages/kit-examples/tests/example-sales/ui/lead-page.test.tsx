/**
 * One lead's page: edited in place and checked with the server's own schema before anything is
 * sent (a `FieldError` under the field), saved with one `PATCH` of what changed; deleted only
 * after a confirmation; qualified from the page, which then watches the run it started; and HR's
 * word on the owner shown in words.
 */

import { EXAMPLE_HR_FLAG } from '@rocketflare/kit-examples/example-hr/shared'
import {
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_LEAD_CHAT,
  type LeadDetail,
} from '@rocketflare/kit-examples/example-sales/shared'
import { changedFields } from '@rocketflare/kit-examples/example-sales/web/ui/hooks/useLeadForm'
import { leadRights } from '@rocketflare/kit-examples/example-sales/web/ui/hooks/useLeadRights'
import LeadPage from '@rocketflare/kit-examples/example-sales/web/ui/pages/LeadPage'
import { aguiRun, hangingSseResponse } from '@rocketflare/kit-testkit/fixtures/sse'
import {
  IDS,
  makeSession,
  makeTenant,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

const ID = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const LEAD: LeadDetail = {
  id: ID,
  tenantId: IDS.tenant,
  name: 'Ada',
  company: 'Analytical',
  notes: 'Wants an engine',
  stage: 'contacted',
  score: null,
  ownerUserId: IDS.user,
  owner: { id: IDS.user, name: 'Olive Owner', avatarUrl: null },
  ownerOnLeave: true,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T10:00:00Z'),
}

function Where() {
  const location = useLocation()
  return <output data-testid="where">{location.pathname + location.search}</output>
}

function mount(
  session = makeSession({ features: [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG] }),
  routes: Parameters<typeof stubFetch>[0] = {}
) {
  const fetchMock = stubFetch({
    [`/api/example-sales/leads/${ID}`]: LEAD,
    [`/api/example-sales/leads/${ID}/activity`]: {
      items: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          type: 'example-sales.lead.moved',
          metadata: { from: 'new', to: 'contacted' },
          actorName: 'Olive Owner',
          createdAt: '2026-12-01T11:00:00Z',
        },
      ],
    },
    '/api/members': { items: [], pagination: { page: 1, pageSize: 200, total: 0, totalPages: 1 } },
    [`PATCH /api/example-sales/leads/${ID}`]: { ...LEAD, name: 'Ada Lovelace' },
    [`DELETE /api/example-sales/leads/${ID}`]: undefined,
    [`POST /api/example-sales/leads/${ID}/qualify`]: { runId: RUN },
    ...routes,
  })
  renderWithProviders(
    <>
      <Routes>
        <Route path="/example-sales/:id" element={<LeadPage />} />
        <Route path="/example-sales" element={<p>The board</p>} />
      </Routes>
      <Where />
    </>,
    { route: `/example-sales/${ID}`, session }
  )
  return fetchMock
}

describe('the lead page', () => {
  it('shows the lead, HR’s word on its owner, and its history in words', async () => {
    mount()
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada' })).toBeInTheDocument()
    expect(screen.getByText('On leave today, per HR')).toBeInTheDocument()
    expect(await screen.findByText(/moved it from New to Contacted/)).toBeInTheDocument()
  })

  it('opens a chat about this lead', async () => {
    const fetchMock = mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Ask about this lead' }))
    expect(await screen.findByRole('dialog', { name: 'Chat' })).toBeInTheDocument()
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/chat/contexts/open')).toEqual({
        context: { kind: EXAMPLE_SALES_LEAD_CHAT, ref: { leadId: ID } },
      })
    )
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Chat' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Chat' })).toBeNull()
  })

  it('saves nothing while the chat’s assistant works on the lead', async () => {
    const CHAT = '77777777-7777-4777-8777-777777777777'
    const reply = { conversationId: CHAT, userMessageId: RUN, assistantMessageId: ID }
    const going = hangingSseResponse(aguiRun({ ...reply, text: ['On it'], unterminated: true }))
    const thread = {
      id: CHAT,
      tenantId: IDS.tenant,
      userId: IDS.user,
      title: 'Ada',
      provider: 'anthropic',
      model: 'm',
      contextKind: EXAMPLE_SALES_LEAD_CHAT,
      createdAt: LEAD.createdAt,
      updatedAt: LEAD.updatedAt,
      lastMessageAt: null,
    }
    mount(undefined, {
      '/api/ai/config/readiness/chat': { ready: true, source: 'org' },
      'POST /api/chat/contexts/open': { title: 'Ada', conversation: null, tools: true },
      'POST /api/chat/conversations': thread,
      [`/api/chat/conversations/${CHAT}`]: { ...thread, messages: [] },
      [`POST /api/chat/contexts/conversations/${CHAT}/messages`]: () => going.response,
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const save = screen.getByRole('button', { name: 'Save' })
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this lead' }))
    const box = await screen.findByRole('textbox', { name: 'Message' })
    fireEvent.change(box, { target: { value: 'Move it' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await screen.findByText('On it')
    expect(save).toBeDisabled()
    await act(async () => {
      for (const event of aguiRun({ ...reply, text: ['On it'] }).slice(-2)) going.push(event)
      going.close()
    })
    await waitFor(() => expect(save).toBeEnabled())
  })

  it('edits in place: refuses an empty name with a field error, then saves what changed', async () => {
    const fetchMock = mount()
    await screen.findByRole('heading', { level: 1, name: 'Ada' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const name = screen.getByRole('textbox', { name: 'Name' })
    fireEvent.change(name, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the lead a name')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)

    fireEvent.change(name, { target: { value: 'Ada Lovelace' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Stage' }), {
      target: { value: 'proposal' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PATCH /api/example-sales/leads/${ID}`)).toEqual({
        name: 'Ada Lovelace',
        stage: 'proposal',
      })
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull())
  })

  it('deletes only once confirmed, then returns to the board', async () => {
    const fetchMock = mount()
    await screen.findByRole('heading', { level: 1, name: 'Ada' })
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete Ada?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Delete Ada?' })).getByRole('button', {
        name: 'Delete lead',
      })
    )
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/example-sales$/))
  })

  it('starts the qualify agent from the page and watches the run it started', async () => {
    const fetchMock = mount()
    await screen.findByRole('heading', { level: 1, name: 'Ada' })
    fireEvent.click(screen.getByRole('button', { name: 'Qualify lead' }))
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(`/example-sales/${ID}?run=${RUN}`)
    )
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => init?.method === 'POST' && String(url).endsWith(`/${ID}/qualify`)
      )
    ).toBe(true)
    // The page now reads that run from the kit's run route.
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes(`/api/agents/runs/${RUN}`))
      ).toBe(true)
    )
  })

  it('offers Delete to a member who owns the lead, and not to one who does not', async () => {
    mount(
      makeSession({
        tenant: makeTenant({ role: 'member' }),
        features: [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG],
      })
    )
    // The lead is the session user's: a member who owns it may delete it.
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(
      leadRights({ canUpdate: true, canDelete: false, userId: 'someone', ownerUserId: IDS.user })
    ).toEqual({ edit: true, remove: false })
    expect(
      leadRights({ canUpdate: false, canDelete: false, userId: IDS.user, ownerUserId: IDS.user })
    ).toEqual({ edit: false, remove: false })
  })
})

describe('the edit form’s rule', () => {
  it('sends only what changed', () => {
    expect(
      changedFields(LEAD, { name: 'Ada ', company: 'Analytical', notes: 'x', stage: 'contacted' })
    ).toEqual({ notes: 'x' })
  })
})
