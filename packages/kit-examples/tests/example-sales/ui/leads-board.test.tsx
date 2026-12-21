/**
 * The pipeline board through the real page: a column per stage with its count, a lead moved by its
 * "Move" menu and by a drag (the browser's drag events) saves one `PATCH` of its stage, shows the
 * move before the server answers, and puts the lead back when the save fails. The table view
 * links each row to the lead, and the funnel reads what reached each stage.
 */

import { EXAMPLE_HR_FLAG } from '@rocketflare/kit-examples/example-hr/shared'
import {
  EXAMPLE_SALES_FLAG,
  type LeadFunnel,
  type LeadListItem,
} from '@rocketflare/kit-examples/example-sales/shared'
import {
  funnelWithMove,
  LEAD_DRAG_TYPE,
  withLeadMoved,
} from '@rocketflare/kit-examples/example-sales/web/ui/board'
import LeadsPage from '@rocketflare/kit-examples/example-sales/web/ui/pages/LeadsPage'
import { useToastStore } from '@rocketflare/kit-sdk/ui-kit'
import {
  errorResponse,
  IDS,
  makeSession,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

const at = '2026-12-01T10:00:00.000Z'
const lead = (id: string, name: string, stage: LeadListItem['stage']): LeadListItem => ({
  id,
  tenantId: IDS.tenant,
  name,
  company: `${name} Ltd`,
  notes: '',
  stage,
  score: stage === 'qualified' ? 80 : null,
  ownerUserId: stage === 'new' ? null : IDS.user,
  owner: stage === 'new' ? null : { id: IDS.user, name: 'Olive Owner', avatarUrl: null },
  createdAt: new Date(at),
  updatedAt: new Date(at),
})

const ADA = lead('11111111-1111-4111-8111-111111111111', 'Ada', 'new')
const GRACE = lead('22222222-2222-4222-8222-222222222222', 'Grace', 'new')
const HEDY = lead('33333333-3333-4333-8333-333333333333', 'Hedy', 'qualified')
const LEADS = [ADA, GRACE, HEDY]

const FUNNEL: LeadFunnel = {
  stages: [
    { stage: 'new', current: 2, reached: 3 },
    { stage: 'contacted', current: 0, reached: 1 },
    { stage: 'qualified', current: 1, reached: 1 },
    { stage: 'proposal', current: 0, reached: 0 },
    { stage: 'won', current: 0, reached: 0 },
  ],
  lost: 0,
  total: 3,
}

const page = { page: 1, pageSize: 200, total: LEADS.length, totalPages: 1 }

/**
 * The page over a server whose list answers what the PATCHes left: `patch` answers each one, and a
 * body it answers with (not an error) is what the next list read sees.
 */
function mount(patch: (init: RequestInit | undefined) => unknown, route = '/example-sales') {
  let items = LEADS
  const fetchMock = stubFetch({
    '/api/example-sales/leads': () => ({ items, pagination: page }),
    '/api/example-sales/leads/funnel': FUNNEL,
    [`PATCH /api/example-sales/leads/${ADA.id}`]: (init: RequestInit | undefined) => {
      const answer = patch(init)
      if (!(answer instanceof Response)) {
        const { stage } = JSON.parse(String(init?.body)) as { stage: LeadListItem['stage'] }
        items = withLeadMoved(items, ADA.id, stage)
      }
      return answer
    },
  })
  renderWithProviders(
    <Routes>
      <Route path="/example-sales" element={<LeadsPage />} />
    </Routes>,
    { route, session: makeSession({ features: [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG] }) }
  )
  return fetchMock
}

const column = (name: string) => screen.getByRole('region', { name: new RegExp(`^${name}`) })
const cardOf = (name: string) =>
  screen.getByRole('link', { name }).closest('li[data-lead]') as HTMLElement

describe('the pipeline board', () => {
  it('draws a column per stage, lost last, each with its count', async () => {
    mount(() => ({ ...ADA }))
    await screen.findByRole('link', { name: 'Ada' })
    const regions = screen.getAllByRole('region').map(r => r.getAttribute('data-stage'))
    expect(regions.filter(Boolean)).toEqual([
      'new',
      'contacted',
      'qualified',
      'proposal',
      'won',
      'lost',
    ])
    expect(within(column('New')).getByText('2')).toBeInTheDocument()
    expect(column('New').querySelectorAll('li[data-lead]')).toHaveLength(2)
    expect(within(column('Qualified')).getByText('Score 80')).toBeInTheDocument()
    expect(within(column('Won')).getByText(/No leads here/)).toBeInTheDocument()
  })

  it('moves a lead with its Move menu: one PATCH of the stage, shown at once', async () => {
    const fetchMock = mount(() => ({ ...ADA, stage: 'contacted' }))
    // Hold every PATCH until the test lets it through, so the board is seen before the answer.
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => (release = resolve))
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') await gate
        return fetchMock(input, init)
      })
    )
    await screen.findByRole('link', { name: 'Ada' })
    fireEvent.click(screen.getByLabelText('Move Ada'))
    fireEvent.click(within(cardOf('Ada')).getByRole('button', { name: 'Contacted' }))
    // Optimistic: in its new column before the server has answered.
    await waitFor(() =>
      expect(within(column('Contacted')).getByRole('link', { name: 'Ada' })).toBeInTheDocument()
    )
    expect(screen.queryByText('Moved Ada to Contacted.')).toBeNull()
    release()
    expect(await screen.findByText('Moved Ada to Contacted.')).toBeInTheDocument()
    expect(requestBody(fetchMock, `PATCH /api/example-sales/leads/${ADA.id}`)).toEqual({
      stage: 'contacted',
    })
  })

  it('moves a lead dragged onto another column', async () => {
    const fetchMock = mount(() => ({ ...ADA, stage: 'proposal' }))
    await screen.findByRole('link', { name: 'Ada' })
    const card = cardOf('Ada')
    const data = new Map<string, string>()
    const dataTransfer = {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      get types() {
        return [...data.keys()]
      },
      dropEffect: 'none',
      effectAllowed: 'all',
    }
    fireEvent.dragStart(card, { dataTransfer })
    expect(data.get(LEAD_DRAG_TYPE)).toBe(ADA.id)
    fireEvent.dragOver(column('Proposal'), { dataTransfer })
    fireEvent.drop(column('Proposal'), { dataTransfer })
    await waitFor(() =>
      expect(requestBody(fetchMock, `PATCH /api/example-sales/leads/${ADA.id}`)).toEqual({
        stage: 'proposal',
      })
    )
    expect(within(column('Proposal')).getByRole('link', { name: 'Ada' })).toBeInTheDocument()
  })

  it('puts the lead back when the save fails', async () => {
    const fetchMock = mount(() => errorResponse(403, 'You may not change leads', 'forbidden'))
    await screen.findByRole('link', { name: 'Ada' })
    fireEvent.click(screen.getByLabelText('Move Ada'))
    fireEvent.click(within(cardOf('Ada')).getByRole('button', { name: 'Won' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true)
    )
    await waitFor(() =>
      expect(within(column('New')).getByRole('link', { name: 'Ada' })).toBeInTheDocument()
    )
    expect(within(column('Won')).queryByRole('link', { name: 'Ada' })).toBeNull()
    // The one toast: the error, from the api client.
    expect(useToastStore.getState().toasts).toContainEqual(
      expect.objectContaining({ type: 'error', message: 'You may not change leads' })
    )
  })

  it('shows the funnel: what reached each stage, lost apart', async () => {
    mount(() => ADA)
    const funnel = await screen.findByRole('region', { name: 'Funnel' })
    expect(within(funnel).getByRole('meter', { name: 'New: 3, 100% of leads' })).toBeInTheDocument()
    expect(
      within(funnel).getByRole('meter', { name: 'Qualified: 1, 33% of leads' })
    ).toBeInTheDocument()
    expect(within(funnel).getByRole('meter', { name: 'Lost: 0, 0% of leads' })).toBeInTheDocument()
  })

  it('lists the leads as a table with ?view=table, each row linking to the lead', async () => {
    mount(() => ADA, '/example-sales?view=table')
    const link = await screen.findByRole('link', { name: 'Grace' })
    expect(link).toHaveAttribute('href', `/example-sales/${GRACE.id}`)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('the board’s pure rules', () => {
  it('moves one lead in a list and in the funnel', () => {
    expect(withLeadMoved(LEADS, ADA.id, 'won').map(l => l.stage)).toEqual([
      'won',
      'new',
      'qualified',
    ])
    const moved = funnelWithMove(FUNNEL, 'new', 'lost')
    expect(moved.stages[0]).toEqual({ stage: 'new', current: 1, reached: 2 })
    expect(moved.lost).toBe(1)
    expect(moved.total).toBe(3)
  })
})
