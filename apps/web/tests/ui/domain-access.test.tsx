/**
 * Settings → Domains: each unit's grants by group (add, change role, remove), the data flows a
 * unit declares (`dependsOn`, shown both ways), the empty state that says nothing changes
 * until a group is granted a role, and each unit's budget (lower only, never above the ceiling).
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import DomainAccessSettings from '@/ui/pages/settings/DomainAccess'
import {
  IDS,
  makeSession,
  makeTenant,
  type RouteTable,
  renderWithProviders,
  requestBody,
  stubFetch,
} from './helpers/renderWithProviders'

const TYPE_ID = '11111111-1111-4111-8111-111111111111'
const HR_GROUP = '22222222-2222-4222-8222-222222222222'
const SALES_GROUP = '33333333-3333-4333-8333-333333333333'
const now = '2025-06-01T00:00:00Z'

const group = (id: string, name: string) => ({
  id,
  tenantId: IDS.tenant,
  groupTypeId: TYPE_ID,
  typeName: 'Department',
  name,
  description: null,
  memberCount: 2,
  createdAt: now,
  updatedAt: now,
})

const grant = (domain: string, groupId: string, groupName: string, role: 'member' | 'admin') => ({
  domain,
  groupId,
  groupName,
  groupTypeName: 'Department',
  role,
  createdAt: now,
  updatedAt: now,
})

const UNITS = [
  { id: 'example-hr', kind: 'domain', dependsOn: [] },
  { id: 'example-sales', kind: 'domain', dependsOn: ['example-hr'] },
  { id: 'analytics', kind: 'plugin', dependsOn: [] },
]

function mount(items: unknown[] = [], routes: RouteTable = {}) {
  const fetchMock = stubFetch({
    '/api/domain-grants': { units: UNITS, items },
    '/api/groups': { items: [group(HR_GROUP, 'HR'), group(SALES_GROUP, 'Sales')] },
    ...routes,
  })
  renderWithProviders(<DomainAccessSettings />, {
    session: makeSession({ tenant: makeTenant({ role: 'owner' }) }),
  })
  return fetchMock
}

const panel = async (id: string) => screen.findByRole('region', { name: `${id} access` })

describe('Settings → Domains', () => {
  it('with no grants, says everyone keeps their organisation role', async () => {
    mount()
    expect(
      await screen.findByText(/everyone keeps their organisation role everywhere/)
    ).toBeInTheDocument()
    const hr = await panel('example-hr')
    expect(within(hr).getByText('No groups granted')).toBeInTheDocument()
    expect(
      within(hr).getByText('Everyone keeps their organisation role in example-hr.')
    ).toBeInTheDocument()
    // Plugins are units too, and are listed with the domains.
    const analytics = await panel('analytics')
    expect(
      within(analytics.closest('.surface-panel') as HTMLElement).getByText('Plugin')
    ).toBeInTheDocument()
  })

  it('lists a unit’s grants by group with their role', async () => {
    mount([grant('example-hr', HR_GROUP, 'HR', 'admin')])
    const hr = await panel('example-hr')
    expect(within(hr).getByText('HR')).toBeInTheDocument()
    expect(within(hr).getByLabelText('Role for HR in example-hr')).toHaveValue('admin')
    // The other units have none, and the lead sentence no longer claims nobody has a role.
    expect(within(await panel('example-sales')).getByText('No groups granted')).toBeInTheDocument()
    expect(screen.queryByText(/No group has a role in any domain yet/)).not.toBeInTheDocument()
  })

  it('shows declared data flows plainly, in both directions', async () => {
    mount()
    const sales = await panel('example-sales')
    expect(
      within(sales).getByText(
        'example-sales reads from example-hr. Granting example-sales also exposes what it shows of example-hr.'
      )
    ).toBeInTheDocument()
    const hr = await panel('example-hr')
    expect(within(hr).getByText('example-sales reads from example-hr.')).toBeInTheDocument()
    // A unit with no flows says nothing about them.
    expect(within(await panel('analytics')).queryByText(/reads from/)).not.toBeInTheDocument()
  })

  it('grants a group a role in a unit', async () => {
    const fetchMock = mount([], {
      [`PUT /api/domain-grants/example-hr/${HR_GROUP}`]: grant(
        'example-hr',
        HR_GROUP,
        'HR',
        'member'
      ),
    })
    const hr = await panel('example-hr')
    const groupSelect = await within(hr).findByLabelText('Group to grant in example-hr')
    fireEvent.change(groupSelect, { target: { value: HR_GROUP } })
    fireEvent.change(within(hr).getByLabelText('Role to grant in example-hr'), {
      target: { value: 'member' },
    })
    fireEvent.click(within(hr).getByRole('button', { name: 'Grant' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/domain-grants/example-hr/${HR_GROUP}`)).toEqual({
        role: 'member',
      })
    )
  })

  it('offers only groups not already granted in that unit', async () => {
    mount([grant('example-hr', HR_GROUP, 'HR', 'admin')])
    const hr = await panel('example-hr')
    const options = within(
      await within(hr).findByLabelText('Group to grant in example-hr')
    ).getAllByRole('option')
    expect(options.map(o => o.textContent)).toEqual(['Choose a group', 'Sales (Department)'])
  })

  it('changes a grant’s role', async () => {
    const fetchMock = mount([grant('example-hr', HR_GROUP, 'HR', 'admin')], {
      [`PUT /api/domain-grants/example-hr/${HR_GROUP}`]: grant(
        'example-hr',
        HR_GROUP,
        'HR',
        'member'
      ),
    })
    const hr = await panel('example-hr')
    fireEvent.change(within(hr).getByLabelText('Role for HR in example-hr'), {
      target: { value: 'member' },
    })
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/domain-grants/example-hr/${HR_GROUP}`)).toEqual({
        role: 'member',
      })
    )
  })

  it('removes a grant', async () => {
    const fetchMock = mount([grant('example-hr', HR_GROUP, 'HR', 'admin')], {
      [`DELETE /api/domain-grants/example-hr/${HR_GROUP}`]: new Response(null, { status: 204 }),
    })
    const hr = await panel('example-hr')
    fireEvent.click(within(hr).getByRole('button', { name: 'Remove HR from example-hr' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith(`/api/domain-grants/example-hr/${HR_GROUP}`) &&
            (init as RequestInit)?.method === 'DELETE'
        )
      ).toBe(true)
    )
  })

  it('points to the Groups tab when there are no groups to grant', async () => {
    mount([], { '/api/groups': { items: [] } })
    const hr = await panel('example-hr')
    expect(await within(hr).findByRole('link', { name: 'create a group' })).toHaveAttribute(
      'href',
      '/settings?tab=groups'
    )
  })

  it('restricts a unit to granted groups', async () => {
    const fetchMock = mount([], {
      'PATCH /api/domain-grants/example-hr': {
        domain: 'example-hr',
        access: 'groups',
        defaultAccess: 'tenant',
        enabled: true,
      },
    })
    const hr = await panel('example-hr')
    const access = within(hr).getByLabelText('Who can open it')
    expect(access).toHaveValue('tenant')
    fireEvent.change(access, { target: { value: 'groups' } })
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PATCH /api/domain-grants/example-hr')).toEqual({
        access: 'groups',
      })
    )
  })

  it('asks before turning off a unit others read from, naming them, and not otherwise', async () => {
    const fetchMock = mount([], {
      'PATCH /api/domain-grants/example-hr': {
        domain: 'example-hr',
        access: 'tenant',
        defaultAccess: 'tenant',
        enabled: false,
      },
      'PATCH /api/domain-grants/example-sales': {
        domain: 'example-sales',
        access: 'tenant',
        defaultAccess: 'tenant',
        enabled: false,
      },
    })
    const sales = await panel('example-sales')
    fireEvent.click(within(sales).getByLabelText('On for this organisation'))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PATCH /api/domain-grants/example-sales')).toEqual({
        enabled: false,
      })
    )

    const hr = await panel('example-hr')
    fireEvent.click(within(hr).getByLabelText('On for this organisation'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/example-sales reads from example-hr/)).toBeInTheDocument()
    expect(requestBody(fetchMock, 'PATCH /api/domain-grants/example-hr')).toBeUndefined()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PATCH /api/domain-grants/example-hr')).toEqual({
        enabled: false,
      })
    )
  })

  it('treats a plugin a domain reads from like a domain: flows, the off warning, the diagram', async () => {
    mount([], {
      '/api/domain-grants': {
        units: [
          ...UNITS.filter(u => u.id !== 'example-sales'),
          { id: 'example-sales', kind: 'domain', dependsOn: ['example-hr', 'analytics'] },
        ],
        items: [],
      },
    })
    const analytics = await panel('analytics')
    expect(within(analytics).getByText('example-sales reads from analytics.')).toBeInTheDocument()
    expect(
      within(await panel('example-sales')).getByText(
        'example-sales reads from example-hr and analytics. Granting example-sales also exposes what it shows of example-hr and analytics.'
      )
    ).toBeInTheDocument()

    // The diagram on top: tracing the plugin's chip highlights its panel below.
    const chip = screen.getByRole('button', { name: 'analytics, plugin; read by example-sales' })
    fireEvent.mouseEnter(chip)
    expect(analytics.closest('.surface-panel')?.className).toContain('outline-2')
    fireEvent.mouseLeave(chip)
    expect(analytics.closest('.surface-panel')?.className).not.toContain('outline-2')

    fireEvent.click(within(analytics).getByLabelText('On for this organisation'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/example-sales reads from analytics/)).toBeInTheDocument()
  })

  it('draws no diagram when no unit reads from another', async () => {
    mount([], {
      '/api/domain-grants': { units: UNITS.map(u => ({ ...u, dependsOn: [] })), items: [] },
    })
    await panel('example-hr')
    expect(screen.queryByText('Data flows')).not.toBeInTheDocument()
  })

  it('shows a unit that is off', async () => {
    mount([], {
      '/api/domain-grants': {
        units: UNITS,
        items: [],
        settings: [
          { domain: 'analytics', access: 'tenant', defaultAccess: 'tenant', enabled: false },
        ],
      },
    })
    expect(await screen.findByText('Plugin · Off')).toBeInTheDocument()
    expect(
      within(await panel('analytics')).getByLabelText('On for this organisation')
    ).not.toBeChecked()
  })

  describe('the budget', () => {
    const target = (key: string, over: Record<string, unknown> = {}) => ({
      scope: 'domain',
      key,
      ceiling: { dailyCostUsd: 10, maxActiveRuns: 50 },
      override: null,
      effective: { dailyCostUsd: 10, maxActiveRuns: 50 },
      spentTodayUsd: 1.5,
      activeRuns: 2,
      ...over,
    })
    const overview = (targets: unknown[]) => ({
      targets,
      tenant: { dailyCostUsd: null, maxActiveRuns: 50, spentTodayUsd: 0, activeRuns: 0 },
      chat: { tenantDailyCostUsd: null, userDailyCostUsd: null, spentTodayUsd: 0 },
    })
    const budgetForm = async (id: string) =>
      within(await panel(id)).findByRole('form', { name: `${id} budget` })

    it('shows the cap in force, the ceiling and today’s spend', async () => {
      mount([], { '/api/budget-overrides': overview([target('example-hr')]) })
      const form = await budgetForm('example-hr')
      expect(
        within(form).getByText(
          'In force: $10.00 a day · 50 runs at once. Today: $1.50 spent, 2 runs active.'
        )
      ).toBeInTheDocument()
      // Without an answer for a unit, its panel shows no budget at all.
      expect(
        within(await panel('analytics')).queryByRole('form', { name: 'analytics budget' })
      ).not.toBeInTheDocument()
    })

    it('saves a lower cap', async () => {
      const fetchMock = mount([], {
        '/api/budget-overrides': overview([target('example-hr')]),
        'PUT /api/budget-overrides/domain/example-hr': {
          scope: 'domain',
          key: 'example-hr',
          dailyCostUsd: 4,
          maxActiveRuns: null,
          updatedAt: now,
        },
      })
      const form = await budgetForm('example-hr')
      fireEvent.change(within(form).getByLabelText('Per day (USD)'), { target: { value: '4' } })
      fireEvent.click(within(form).getByRole('button', { name: 'Save budget' }))
      await waitFor(() =>
        expect(requestBody(fetchMock, 'PUT /api/budget-overrides/domain/example-hr')).toEqual({
          dailyCostUsd: 4,
          maxActiveRuns: null,
        })
      )
    })

    it('will not save a value above the ceiling', async () => {
      mount([], { '/api/budget-overrides': overview([target('example-hr')]) })
      const form = await budgetForm('example-hr')
      fireEvent.change(within(form).getByLabelText('Runs at once'), { target: { value: '51' } })
      expect(within(form).getByRole('alert')).toHaveTextContent(/can only lower it/)
      expect(within(form).getByRole('button', { name: 'Save budget' })).toBeDisabled()
    })

    it('removes an override', async () => {
      const fetchMock = mount([], {
        '/api/budget-overrides': overview([
          target('example-hr', { override: { dailyCostUsd: 2, maxActiveRuns: null } }),
        ]),
        'DELETE /api/budget-overrides/domain/example-hr': new Response(null, { status: 204 }),
      })
      const form = await budgetForm('example-hr')
      expect(within(form).getByLabelText('Per day (USD)')).toHaveValue(2)
      fireEvent.click(within(form).getByRole('button', { name: 'Remove override' }))
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(
            ([url, init]) =>
              String(url).endsWith('/api/budget-overrides/domain/example-hr') &&
              (init as RequestInit)?.method === 'DELETE'
          )
        ).toBe(true)
      )
    })
  })
})
