/**
 * The side nav's richer model and the account menu's extra links, as an app and a unit declare
 * them: section headings, a group's action, rows from data, the extra active paths, unit badge
 * sources with their tones, and `userMenu`. The pure halves (`composeNav`, `filterNavConfig`,
 * `activeNavTarget`) first, then `SideNav` and `UserMenu` over a fixture assembly (`testKitUi`).
 */
import { CubeIcon, FolderIcon, PlusIcon } from '@heroicons/react/24/outline'
import {
  makeSession,
  renderWithProviders,
  stubFetch,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SideNav from '../../src/components/shell/SideNav'
import { UserMenu } from '../../src/components/shell/UserMenu'
import { type KitUiUnit, NavSourceError } from '../../src/kit-ui'
import {
  activeNavTarget,
  composeNav,
  filterNavConfig,
  type NavConfig,
  type NavGroup,
} from '../../src/navigation/nav-config'

const item = (to: string, extra = {}) => ({ to, label: to, icon: CubeIcon, ...extra })
const HIDDEN = 'globalAdmin' as const
const groupsOf = (config: NavConfig) => config.filter((n): n is NavGroup => 'items' in n)

const rows = (extra = {}) => ({
  queryKey: ['orders:projects'] as const,
  path: '/api/orders/projects',
  select: (body: unknown) =>
    (body as { items: { id: string; name: string }[] }).items.map(p => ({
      to: `/orders/projects/${p.id}`,
      label: p.name,
    })),
  icon: FolderIcon,
  ...extra,
})

function unit(id: string, extra: Partial<KitUiUnit> = {}): KitUiUnit {
  return { id, shared: { id }, routes: [], ...extra }
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('sideNavCollapsed')
})

describe('composeNav with the richer groups', () => {
  it('never folds a group with a section, an action or rows into an unlabelled neighbour', () => {
    const core: NavConfig = [{ items: [item('/')] }, { label: 'Organisation', items: [] }]
    const out = composeNav(core, [
      { section: 'Work', items: [item('/a')] },
      { action: { label: 'New', icon: PlusIcon, to: '/b/new' }, items: [item('/b')] },
      { rows: rows(), items: [] },
      { items: [item('/c')] },
    ])
    const groups = groupsOf(out)
    expect(groups.map(g => g.items.map(i => i.to))).toEqual([['/'], ['/a'], ['/b'], [], ['/c'], []])
    expect(groups[1]?.section).toBe('Work')
  })
})

describe('filterNavConfig with the richer groups', () => {
  const allow = (guard: unknown) => guard !== HIDDEN

  it('moves a section heading to the next unlabelled group of its run, never a labelled one', () => {
    const hiddenA = { section: 'Work', label: 'A', items: [item('/a', { guard: HIDDEN })] }
    const moved = groupsOf(
      filterNavConfig(
        [hiddenA, { items: [item('/b')] }, { section: 'Admin', items: [item('/c')] }],
        allow
      )
    )
    expect(moved.map(g => [g.label, g.section])).toEqual([
      [undefined, 'Work'],
      [undefined, 'Admin'],
    ])
    const dropped = groupsOf(filterNavConfig([hiddenA, { label: 'B', items: [item('/b')] }], allow))
    expect(dropped.map(g => [g.label, g.section])).toEqual([['B', undefined]])
  })

  it('drops an action its guard refuses, and never keeps a group for its action alone', () => {
    const action = { label: 'New', icon: PlusIcon, to: '/n', guard: HIDDEN }
    const [kept] = groupsOf(filterNavConfig([{ action, items: [item('/a')] }], allow))
    expect(kept?.action).toBeUndefined()
    const open = { ...action, guard: undefined }
    expect(
      filterNavConfig([{ action: open, items: [item('/a', { guard: HIDDEN })] }], allow)
    ).toEqual([])
  })

  it('keeps a group with rows and no items while the rows guard passes, and not after', () => {
    expect(groupsOf(filterNavConfig([{ rows: rows(), items: [] }], allow))).toHaveLength(1)
    expect(filterNavConfig([{ rows: rows({ guard: HIDDEN }), items: [] }], allow)).toEqual([])
  })
})

describe('activeNavTarget with extra paths', () => {
  const projects = { to: '/projects', activeOn: ['/milestones', '/timesheets'] }
  const orders = { to: '/orders', notActiveOn: ['/orders/archive'] }
  const archive = { to: '/archive', activeOn: ['/orders/archive'] }
  const at = (pathname: string) =>
    activeNavTarget({ pathname }, ['/', projects, orders, archive, '/orders/new'])

  it.each([
    ['/milestones/7', '/projects'],
    ['/timesheets', '/projects'],
    ['/projects', '/projects'],
    ['/orders/12', '/orders'],
    ['/orders/archive/3', '/archive'],
    ['/orders/new', '/orders/new'],
    ['/milestonesX', undefined],
  ])('on %s lights %s', (pathname, expected) => {
    expect(at(pathname)).toBe(expected)
  })
})

describe('SideNav with the richer model', () => {
  const nav: NavConfig = [
    { items: [item('/')] },
    {
      section: 'Work',
      label: 'Projects',
      action: { label: 'New project', icon: PlusIcon, to: '/orders/projects/new' },
      rows: rows({
        max: 2,
        empty: 'No projects yet',
        more: { to: '/orders/projects', label: 'All projects' },
      }),
      items: [item('/orders/board', { label: 'Board' })],
    },
    {
      label: 'Tools',
      action: { label: 'Open the launcher', icon: PlusIcon, event: 'orders:open-launcher' },
      items: [
        item('/orders/tools', { label: 'Toolbox', badgeKey: 'orders:open', badgeTone: 'accent' }),
      ],
    },
  ]
  const three = {
    items: [
      { id: '1', name: 'Alpha' },
      { id: '2', name: 'Beta' },
      { id: '3', name: 'Gamma' },
    ],
  }
  const kitUi = (extra = {}) =>
    testKitUi({
      nav,
      units: [
        unit('orders', {
          navBadges: {
            'orders:open': { queryKey: ['orders:projects', 'open'], path: '/api/orders/open' },
          },
        }),
      ],
      ...extra,
    })

  it('renders the section as a heading, the action, the rows cut at max with a more link, and a unit badge', async () => {
    stubFetch({
      '/api/health': { status: 'ok', version: 'dev', env: 'development' },
      '/api/orders/projects': three,
      '/api/orders/open': {
        items: [],
        pagination: { page: 1, pageSize: 1, total: 4, totalPages: 4 },
      },
    })
    renderWithProviders(<SideNav />, {
      kitUi: kitUi(),
      route: '/orders/projects/2/edit',
      session: makeSession(),
    })
    expect(screen.getByRole('heading', { name: 'Work' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Projects' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'New project' })).toHaveAttribute(
      'href',
      '/orders/projects/new'
    )
    await waitFor(() => expect(screen.getByRole('link', { name: 'Alpha' })).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: 'Gamma' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All projects' })).toBeInTheDocument()
    // A data row takes part in the one-active-item rule.
    expect(screen.getByRole('link', { name: 'Beta' })).toHaveAttribute('aria-current', 'page')
    // The rows come before the group's static items, in keyboard order.
    const links = within(screen.getByRole('group', { name: 'Projects' }))
      .getAllByRole('link')
      .map(l => l.textContent)
    expect(links).toEqual(['New project', 'Alpha', 'Beta', 'All projects', 'Board'])
    await waitFor(() =>
      expect(screen.getByRole('link', { name: /Toolbox.*4 items/ })).toBeInTheDocument()
    )
    expect(screen.getByText('4')).toHaveClass('badge-primary')
  })

  it('reports a badge whose answer has no pagination.total and names no count reader', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      stubFetch({
        '/api/health': { status: 'ok', version: 'dev', env: 'development' },
        '/api/orders/projects': three,
        '/api/orders/open': { count: 4 },
      })
      renderWithProviders(<SideNav />, { kitUi: kitUi(), session: makeSession() })
      await waitFor(() =>
        expect(error).toHaveBeenCalledWith(
          expect.stringMatching(/nav badge 'orders:open': GET \/api\/orders\/open .*count: body/)
        )
      )
      expect(screen.queryByText('4')).not.toBeInTheDocument()
    } finally {
      error.mockRestore()
    }
  })

  it('reads a { count } answer through the source’s own reader', async () => {
    stubFetch({
      '/api/health': { status: 'ok', version: 'dev', env: 'development' },
      '/api/orders/projects': three,
      '/api/orders/open': { count: 4 },
    })
    const count = (body: unknown) => (body as { count: number }).count
    renderWithProviders(<SideNav />, {
      kitUi: testKitUi({
        nav,
        units: [
          unit('orders', {
            navBadges: {
              'orders:open': {
                queryKey: ['orders:projects', 'open'],
                path: '/api/orders/open',
                count,
              },
            },
          }),
        ],
      }),
      session: makeSession(),
    })
    await waitFor(() => expect(screen.getByText('4')).toHaveClass('badge-primary'))
  })

  it('shows the empty line when the source has no rows', async () => {
    stubFetch({
      '/api/health': { status: 'ok', version: 'dev', env: 'development' },
      '/api/orders/projects': { items: [] },
    })
    renderWithProviders(<SideNav />, { kitUi: kitUi(), session: makeSession() })
    await waitFor(() => expect(screen.getByText('No projects yet')).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: 'All projects' })).not.toBeInTheDocument()
  })

  it('dispatches a named action as a window event', () => {
    stubFetch({ '/api/health': { status: 'ok', version: 'dev', env: 'development' } })
    const heard = vi.fn()
    window.addEventListener('orders:open-launcher', heard)
    try {
      renderWithProviders(<SideNav />, { kitUi: kitUi(), session: makeSession() })
      fireEvent.click(screen.getByRole('button', { name: 'Open the launcher' }))
      expect(heard).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('orders:open-launcher', heard)
    }
  })

  it('draws an action as a quiet row like the items, first in its group, never a filled button', () => {
    stubFetch({ '/api/health': { status: 'ok', version: 'dev', env: 'development' } })
    renderWithProviders(<SideNav />, { kitUi: kitUi(), session: makeSession() })
    const board = screen.getByRole('link', { name: 'Board' })
    for (const action of [
      screen.getByRole('link', { name: 'New project' }),
      screen.getByRole('button', { name: 'Open the launcher' }),
    ]) {
      expect(action).toHaveClass('nav-item', 'pointer-coarse:min-h-11')
      expect(action.className).not.toMatch(/\bbtn\b/)
      expect(action).toHaveAttribute('data-active', 'false')
      expect(action).not.toHaveAttribute('aria-current')
      // The same size as an item: the same padding and the same icon.
      expect(action.className).toContain('px-2.5 py-2')
      expect(action.querySelector('svg')).toHaveClass('w-[18px]', 'h-[18px]')
    }
    expect(board.className).toContain('px-2.5 py-2')
    const tools = within(screen.getByRole('group', { name: 'Tools' }))
    expect(tools.getAllByRole('button')[0]).toHaveTextContent('Open the launcher')
  })

  it('collapsed, names an event action by its label on the icon', () => {
    localStorage.setItem('sideNavCollapsed', 'true')
    stubFetch({ '/api/health': { status: 'ok', version: 'dev', env: 'development' } })
    renderWithProviders(<SideNav />, { kitUi: kitUi(), session: makeSession() })
    const launcher = screen.getByRole('button', { name: 'Open the launcher' })
    expect(launcher).toHaveAttribute('title', 'Open the launcher')
    expect(launcher).not.toHaveTextContent('Open the launcher')
  })

  it('collapsed, hides the headings and names the action and the rows by label', async () => {
    localStorage.setItem('sideNavCollapsed', 'true')
    stubFetch({
      '/api/health': { status: 'ok', version: 'dev', env: 'development' },
      '/api/orders/projects': three,
    })
    renderWithProviders(<SideNav />, { kitUi: kitUi(), session: makeSession() })
    expect(screen.queryByRole('heading', { name: 'Work' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'New project' })).toHaveAttribute(
      'title',
      'New project'
    )
    await waitFor(() => expect(screen.getByRole('link', { name: 'Alpha' })).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: 'All projects' })).not.toBeInTheDocument()
  })

  it('never fetches a badge or rows whose guard the reader fails', () => {
    const fetch = stubFetch({ '/api/health': { status: 'ok', version: 'dev', env: 'development' } })
    renderWithProviders(<SideNav />, {
      kitUi: testKitUi({
        nav: [{ rows: rows({ guard: HIDDEN }), items: [item('/x', { badgeKey: 'orders:open' })] }],
        units: [
          unit('orders', {
            navBadges: {
              'orders:open': { queryKey: ['orders:open'], path: '/api/orders/open', guard: HIDDEN },
            },
          }),
        ],
      }),
      session: makeSession(),
    })
    const asked = fetch.mock.calls.map(([input]) => String(input))
    expect(asked.some(u => u.includes('/api/orders/'))).toBe(false)
  })
})

describe('the assembly refuses a source outside its unit', () => {
  it('a badge key, a badge root and a rows root must carry the unit id; a key is declared once', () => {
    const badge = (key: string, root = 'orders:x') => ({
      [key]: { queryKey: [root] as const, path: '/api/orders/x' },
    })
    expect(() => testKitUi({ units: [unit('orders', { navBadges: badge('open') })] })).toThrow(
      NavSourceError
    )
    expect(() =>
      testKitUi({ units: [unit('orders', { navBadges: badge('orders:open', 'projects') })] })
    ).toThrow(/query key root/)
    expect(() =>
      testKitUi({
        units: [unit('orders', { nav: [{ rows: rows({ queryKey: ['projects'] }), items: [] }] })],
      })
    ).toThrow(/nav rows/)
    expect(() =>
      testKitUi({
        navBadges: badge('orders:open'),
        units: [unit('orders', { navBadges: badge('orders:open') })],
      })
    ).toThrow(/declared twice/)
    expect(() => testKitUi({ navBadges: badge('agentsAwaiting') })).toThrow(/the kit's/)
  })

  it('a badge under the kit’s agent-run root names the unit, the rule and the way out', () => {
    const agentRuns = {
      'orders:runs': { queryKey: ['agent-run', 'orders'] as const, path: '/api/agents/runs' },
    }
    expect(() => testKitUi({ units: [unit('orders', { navBadges: agentRuns })] })).toThrow(
      /the unit 'orders': nav badge 'orders:runs' query key root 'agent-run' must start with 'orders:'.*'orders:<name>'.*subject/
    )
  })
})

describe('UserMenu with extra links', () => {
  it("lists the app's then each unit's links after Notifications, each behind its guard", () => {
    stubFetch({ '/api/health': { status: 'ok', version: 'dev', env: 'development' } })
    renderWithProviders(<UserMenu />, {
      kitUi: testKitUi({
        userMenu: [{ to: '/projects', label: 'My projects', icon: CubeIcon }],
        units: [
          unit('orders', {
            userMenu: [
              { to: '/orders/prefs', label: 'Order preferences', icon: CubeIcon },
              { to: '/orders/secret', label: 'Hidden', icon: CubeIcon, guard: HIDDEN },
            ],
          }),
        ],
      }),
      session: makeSession(),
    })
    const labels = screen.getAllByRole('link').map(l => l.textContent?.trim())
    expect(labels).toEqual([
      'Profile',
      'Notifications',
      'My projects',
      'Order preferences',
      'Settings',
    ])
  })
})
