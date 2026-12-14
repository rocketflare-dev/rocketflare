/**
 * Settings → Domains: the sub-nav (Overview, Agents and tools, domains, plugins, with state
 * markers) and the one
 * view it selects, kept in `?unit=` (links, back button, the narrow-screen select, a chip in the
 * diagram); each unit's grants by group (add, change role, remove), the data flows a unit
 * declares (`dependsOn`, shown both ways, linking to the other units), the empty states, and each
 * unit's budget (lower only, never above the ceiling).
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLocation, useNavigate } from 'react-router'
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
} from '../../ui/helpers/renderWithProviders'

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

/** The current search string, and the browser's back button. */
function Probe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output data-testid="search">{location.search}</output>
      <button type="button" onClick={() => navigate(-1)}>
        Back
      </button>
    </>
  )
}

function mount(items: unknown[] = [], routes: RouteTable = {}, route = '/settings?tab=domains') {
  const fetchMock = stubFetch({
    '/api/domain-grants': { units: UNITS, items },
    '/api/groups': { items: [group(HR_GROUP, 'HR'), group(SALES_GROUP, 'Sales')] },
    ...routes,
  })
  renderWithProviders(
    <>
      <DomainAccessSettings />
      <Probe />
    </>,
    { session: makeSession({ tenant: makeTenant({ role: 'owner' }) }), route }
  )
  return fetchMock
}

const search = () => screen.getByTestId('search').textContent
const nav = async () => screen.findByRole('navigation', { name: 'Domains and plugins' })
const navLink = async (name: RegExp | string) =>
  within(await nav()).findByRole('link', {
    name: typeof name === 'string' ? new RegExp(`^${name}`) : name,
  })
/** Selects the unit in the sub-nav and returns its view. */
const panel = async (id: string) => {
  const view = screen.queryByRole('region', { name: `${id} access` })
  if (view) return view
  fireEvent.click(await navLink(id))
  return screen.findByRole('region', { name: `${id} access` })
}

describe('Settings → Domains', () => {
  it('with no grants, says everyone keeps their organisation role', async () => {
    mount()
    expect(
      await screen.findByText(/everyone keeps their organisation role everywhere/)
    ).toBeInTheDocument()
    const hr = await panel('example-hr')
    expect(search()).toBe('?tab=domains&unit=example-hr')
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

  it('shows declared data flows plainly, in both directions, each unit a link to its own', async () => {
    mount()
    const sales = await panel('example-sales')
    const flows = within(sales).getByRole('list', { name: 'example-sales data flows' })
    expect(flows).toHaveTextContent(
      'example-sales reads from example-hr. Granting example-sales also exposes what it shows of example-hr.'
    )
    fireEvent.click(within(flows).getByRole('link', { name: 'example-hr' }))
    const hr = await screen.findByRole('region', { name: 'example-hr access' })
    expect(search()).toBe('?tab=domains&unit=example-hr')
    expect(within(hr).getByRole('list', { name: 'example-hr data flows' })).toHaveTextContent(
      'example-sales reads from example-hr.'
    )
    // A unit with no flows says so, in one sentence.
    expect(
      within(await panel('analytics')).getByText(
        'analytics reads from no other unit, and none reads from it.'
      )
    ).toBeInTheDocument()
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
    // The overview's diagram: tracing the plugin's chip outlines its entry in the sub-nav, and
    // selecting the chip opens the plugin.
    const chip = await screen.findByRole('button', {
      name: 'analytics, plugin; read by example-sales',
    })
    const entry = await navLink('analytics')
    fireEvent.mouseEnter(chip)
    expect(entry).toHaveAttribute('data-traced', 'true')
    fireEvent.mouseLeave(chip)
    expect(entry).not.toHaveAttribute('data-traced')
    fireEvent.click(chip)
    const analytics = await screen.findByRole('region', { name: 'analytics access' })
    expect(search()).toBe('?tab=domains&unit=analytics')
    // The chip went with the overview, so focus moves to the view rather than to the page.
    expect(document.activeElement).toBe(analytics.closest('#domain-view'))
    expect(within(analytics).getByRole('list', { name: 'analytics data flows' })).toHaveTextContent(
      'example-sales reads from analytics.'
    )
    expect(
      within(await panel('example-sales')).getByRole('list', { name: 'example-sales data flows' })
    ).toHaveTextContent(
      'example-sales reads from example-hr and analytics. Granting example-sales also exposes what it shows of example-hr and analytics.'
    )

    fireEvent.click(within(await panel('analytics')).getByLabelText('On for this organisation'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/example-sales reads from analytics/)).toBeInTheDocument()
  })

  it('draws no diagram when no unit reads from another', async () => {
    mount([], {
      '/api/domain-grants': { units: UNITS.map(u => ({ ...u, dependsOn: [] })), items: [] },
    })
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Data flows' })).not.toBeInTheDocument()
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
    // Marked in the sub-nav and the overview, then in its own view.
    expect(await navLink('analytics, off')).toBeInTheDocument()
    expect(screen.getByText('Off for the organisation:').closest('div')).toHaveTextContent(
      'analytics'
    )
    expect(
      within(await panel('analytics')).getByLabelText('On for this organisation')
    ).not.toBeChecked()
    expect(screen.getByText('Plugin · Off')).toBeInTheDocument()
  })

  describe('the sub-nav', () => {
    it('lists Overview, then domains, then plugins, each with its state markers', async () => {
      mount([grant('example-hr', HR_GROUP, 'HR', 'admin')], {
        '/api/domain-grants': {
          units: UNITS,
          items: [grant('example-hr', HR_GROUP, 'HR', 'admin')],
          settings: [
            { domain: 'analytics', access: 'tenant', defaultAccess: 'tenant', enabled: false },
          ],
        },
      })
      const list = await nav()
      const links = await within(list).findAllByRole('link')
      expect(links.map(l => l.getAttribute('aria-label') ?? l.textContent)).toEqual([
        'Overview',
        'Agents and tools',
        'example-hr, 1 group granted',
        'example-sales',
        'analytics, off',
      ])
      expect(within(list).getByRole('list', { name: 'App domains' })).toHaveTextContent(
        'example-sales'
      )
      expect(within(list).getByRole('list', { name: 'Plugins' })).toHaveTextContent('analytics')
      // The overview is shown first, and it is the current entry.
      expect(links[0]).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: /access$/ })).not.toBeInTheDocument()
    })

    it('opens the unit named in the URL, and only that one', async () => {
      mount([], {}, '/settings?tab=domains&unit=example-sales')
      expect(
        await screen.findByRole('region', { name: 'example-sales access' })
      ).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'example-hr access' })).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Overview' })).not.toBeInTheDocument()
      expect(await navLink('example-sales')).toHaveAttribute('aria-current', 'page')
      expect(await navLink('Overview')).not.toHaveAttribute('aria-current')
    })

    it('keeps each selection in history, so the back button returns to the last one', async () => {
      mount()
      await panel('example-hr')
      await panel('analytics')
      expect(search()).toBe('?tab=domains&unit=analytics')
      fireEvent.click(screen.getByRole('button', { name: 'Back' }))
      expect(await screen.findByRole('region', { name: 'example-hr access' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Back' }))
      expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
      expect(search()).toBe('?tab=domains')
    })

    it('offers the same choices as a select on a narrow screen', async () => {
      mount([], {
        '/api/domain-grants': {
          units: UNITS,
          items: [],
          settings: [
            { domain: 'analytics', access: 'tenant', defaultAccess: 'tenant', enabled: false },
          ],
        },
      })
      const select = await screen.findByLabelText('Domain or plugin to show')
      expect(select).toHaveValue('')
      expect(
        within(select)
          .getAllByRole('option')
          .map(o => o.textContent)
      ).toEqual(['Overview', 'Agents and tools', 'example-hr', 'example-sales', 'analytics (off)'])
      expect(within(select).getByRole('group', { name: 'Plugins' })).toHaveTextContent('analytics')
      fireEvent.change(select, { target: { value: 'example-sales' } })
      expect(
        await screen.findByRole('region', { name: 'example-sales access' })
      ).toBeInTheDocument()
      expect(search()).toBe('?tab=domains&unit=example-sales')
      fireEvent.change(select, { target: { value: '' } })
      expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
    })

    it('says so when the URL names a unit that is not installed', async () => {
      mount([], {}, '/settings?tab=domains&unit=gone')
      expect(await screen.findByText('No domain or plugin called gone')).toBeInTheDocument()
      const missing = screen.getByText('No domain or plugin called gone').closest('section')
      fireEvent.click(within(missing as HTMLElement).getByRole('link', { name: 'Overview' }))
      expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
      expect(search()).toBe('?tab=domains')
    })

    it('summarises the units on the overview, each a link to its own view', async () => {
      mount([grant('example-sales', SALES_GROUP, 'Sales', 'member')])
      const summary = (await screen.findByText('Groups with a role:')).closest('div')
      expect(summary).toHaveTextContent('example-sales')
      fireEvent.click(within(summary as HTMLElement).getByRole('link', { name: 'example-sales' }))
      expect(
        await screen.findByRole('region', { name: 'example-sales access' })
      ).toBeInTheDocument()
    })

    it('shows an empty state and no nav with no domains or plugins', async () => {
      mount([], { '/api/domain-grants': { units: [], items: [] } })
      expect(await screen.findByText('No domains or plugins installed')).toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    })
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
      // The sub-nav marks a unit whose budget the organisation lowered.
      expect(await navLink('example-hr, budget lowered')).toBeInTheDocument()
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

describe('Settings → Domains → Agents and tools', () => {
  const assessment = (over: Record<string, unknown> = {}) => ({
    tier: 'suggest',
    autonomyExceeded: false,
    raisedBy: [],
    trifecta: { violated: false, readers: [], egress: [] },
    tools: 1,
    ...over,
  })
  const tool = (name: string, over: Record<string, unknown> = {}) => ({
    name,
    writes: false,
    egress: false,
    readsContent: true,
    approval: 'none',
    surfaces: ['chat', 'agents', 'mcp'],
    ...over,
  })
  const inventoryUnit = (id: string, kind: string, over: Record<string, unknown> = {}) => ({
    id,
    kind,
    dependsOn: [],
    readBy: [],
    tools: [],
    agents: [],
    crons: [],
    events: { emits: [], handles: [] },
    surfaces: [],
    publicFunctions: [],
    tenantMaxAutonomy: null,
    assessment: assessment(),
    unreadable: null,
    ...over,
  })
  const broken = assessment({
    tier: 'act',
    raisedBy: ['web_fetch'],
    trifecta: { violated: true, readers: ['search_knowledge'], egress: ['web_fetch'] },
  })
  const INVENTORY = {
    units: [
      inventoryUnit('core', 'core', {
        tools: [tool('search_knowledge')],
        agents: [
          {
            key: 'fixture-agent',
            title: 'Fixture agent',
            offeredTier: 'act',
            maxAutonomy: 'approve',
            mayExceed: true,
            triggers: [],
            tenantMaxAutonomy: null,
          },
        ],
      }),
      inventoryUnit('example-hr', 'domain', {
        tools: [tool('example_hr_availability')],
        publicFunctions: [{ name: 'whoIsOnLeave', callers: ['example-sales'] }],
      }),
      inventoryUnit('analytics', 'plugin', {
        tools: [
          tool('web_fetch', { egress: true }),
          tool('web_lookup', {
            egress: true,
            egressAccepted: 'the query goes to the search provider',
          }),
          tool('web_read', {
            egress: true,
            egressGuard: { urlInput: 'url', urlFrom: ['user', 'web_lookup'] },
          }),
        ],
        assessment: broken,
      }),
    ],
    surfaces: { chat: broken, agents: broken },
    trifectaEnforcement: 'refuse',
  }

  it('lists every unit, core first, with tiers, egress and the trifecta in words', async () => {
    mount([], { '/api/agents/inventory': INVENTORY })
    fireEvent.click(await navLink('Agents and tools'))
    expect(search()).toBe('?tab=domains&view=inventory')
    const agents = await screen.findByRole('table', { name: 'core agents' })
    expect(within(agents).getByText('fixture-agent')).toBeInTheDocument()
    expect(within(agents).getByText(/refused if its loop uses them/)).toBeInTheDocument()
    const tools = screen.getByRole('table', { name: 'analytics tools' })
    expect(within(tools).getAllByText('Yes')).toHaveLength(3)
    expect(
      within(tools).getByText('Accepted: the query goes to the search provider')
    ).toBeInTheDocument()
    expect(
      within(tools).getByText(/Only to a URL from the person or web_lookup/)
    ).toBeInTheDocument()
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(
      /send data out with nothing to answer for it.*refused/
    )
  })

  it("shows one unit's agents, tools and public functions inside its own view", async () => {
    mount([], { '/api/agents/inventory': INVENTORY })
    await panel('example-hr')
    const section = await screen.findByRole('region', { name: 'example-hr agents and tools' })
    expect(
      await within(section).findByRole('table', { name: 'example-hr tools' })
    ).toHaveTextContent('example_hr_availability')
    const doors = within(section).getByRole('table', { name: 'example-hr public functions' })
    expect(doors).toHaveTextContent('whoIsOnLeave')
    expect(doors).toHaveTextContent('example-sales')
  })

  it('offers the limits at or below the agent’s own maxAutonomy, and saves the one chosen', async () => {
    const fetchMock = mount([], {
      '/api/agents/inventory': INVENTORY,
      'PUT /api/agents/autonomy-limits/agent/fixture-agent': {
        scope: 'agent',
        key: 'fixture-agent',
        maxAutonomy: 'suggest',
        updatedAt: now,
      },
    })
    fireEvent.click(await navLink('Agents and tools'))
    const select = await screen.findByRole('combobox', { name: 'Autonomy limit for Fixture agent' })
    // maxAutonomy 'approve': neither limit is above it, so both are offered.
    expect(
      within(select)
        .getAllByRole('option')
        .map(o => o.textContent)
    ).toEqual(['As the code allows', 'Ask before acting', 'Suggest only'])
    fireEvent.change(select, { target: { value: 'suggest' } })
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/api/agents/autonomy-limits/agent/fixture-agent') &&
            (init as RequestInit)?.method === 'PUT' &&
            (init as RequestInit)?.body === JSON.stringify({ maxAutonomy: 'suggest' })
        )
      ).toBe(true)
    )
  })
})
