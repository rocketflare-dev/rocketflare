import { HomeIcon } from '@heroicons/react/24/outline'
import {
  makeSession,
  makeUser,
  renderWithProviders,
  stubFetch,
  stubHealthFetch,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SideNav, { badgeValueFor } from '../../src/components/shell/SideNav'
import {
  activeNavTarget,
  composeNav,
  DEFAULT_NAV_ANCHOR,
  filterNavConfig,
  isPathActive,
  type NavConfig,
} from '../../src/navigation/nav-config'

const config: NavConfig = [
  { items: [{ to: '/', label: 'Home', icon: HomeIcon }] },
  {
    label: 'Organisation',
    items: [{ to: '/settings', label: 'Settings', icon: HomeIcon, guard: 'admin' }],
  },
  {
    label: 'Platform',
    items: [{ to: '/admin', label: 'Admin', icon: HomeIcon, guard: 'globalAdmin' }],
  },
  {
    to: '/reports',
    label: 'Reports',
    icon: HomeIcon,
    guard: { action: 'read', subject: 'Report' },
  },
  {
    to: '/agents',
    label: 'Agents',
    icon: HomeIcon,
    badgeKey: 'agentsAwaiting',
    badgeTone: 'warning',
  },
]

/** `GET /api/agents/interrupts` is the badge's only source; it reads `pagination.total`. */
function stubAwaiting(total: number) {
  return stubFetch({
    '/api/health': { status: 'ok', version: '1.2.3', env: 'staging' },
    '/api/agents/interrupts': {
      items: [],
      pagination: { page: 1, pageSize: 1, total, totalPages: total },
    },
  })
}

describe('filterNavConfig', () => {
  it('drops guarded items and empties groups', () => {
    const visible = filterNavConfig(config, guard => guard === undefined || guard === 'admin')
    const labels = visible
      .flatMap(item => ('items' in item ? item.items : [item]))
      .map(i => i.label)
    expect(labels).toEqual(['Home', 'Settings', 'Agents'])
    // The Platform group vanished entirely rather than rendering an empty heading
    expect(visible.some(item => 'label' in item && item.label === 'Platform')).toBe(false)
  })
})

describe('composeNav', () => {
  // Where a plugin's nav group lands. Pure, so it is tested rather than reasoned about — the
  // failure mode is a plugin whose pages exist and have no way in, which nothing else would catch.
  const item = (to: string) => ({ to, label: to, icon: HomeIcon })
  const plugin = { items: [item('/orders')] }

  it('puts a group before the anchor group by default', () => {
    const out = composeNav(config, [plugin])
    const labels = out.map(e => ('items' in e ? (e.label ?? '(unlabelled)') : e.label))
    expect(labels.indexOf('(unlabelled)')).toBeLessThan(labels.indexOf(DEFAULT_NAV_ANCHOR))
  })

  it('honours an explicit anchor, and keeps declaration order for several', () => {
    const out = composeNav(config, [
      { label: 'A', items: [item('/a')], before: 'Platform' },
      { label: 'B', items: [item('/b')], before: 'Platform' },
    ])
    const labels = out.filter(e => 'items' in e).map(e => e.label)
    expect(labels.indexOf('A')).toBeLessThan(labels.indexOf('B'))
    expect(labels.indexOf('B')).toBeLessThan(labels.indexOf('Platform'))
  })

  it('appends when the anchor is not there — an app that deleted it still gets the pages', () => {
    const out = composeNav([{ items: [item('/')] }], [{ label: 'A', items: [item('/a')] }])
    expect(out).toHaveLength(2)
    expect((out[1] as { label?: string }).label).toBe('A')
  })

  it('folds unlabelled groups into the unlabelled group above them — one list, no gaps', () => {
    const out = composeNav(config, [
      { items: [item('/analytics')] },
      { items: [item('/inbox')] },
      { label: 'Books', items: [item('/books')] },
    ])
    const groups = out.filter(e => 'items' in e) as { label?: string; items: { to: string }[] }[]
    expect(groups[0]?.items.map(i => i.to)).toEqual(['/', '/analytics', '/inbox'])
    // A labelled group still gets its own heading, before the anchor.
    expect(groups.map(g => g.label)).toEqual([undefined, 'Books', 'Organisation', 'Platform'])
    // …and the core's first group was copied, not edited.
    expect((config[0] as { items: unknown[] }).items).toHaveLength(1)
  })

  it('does not mutate the core config', () => {
    const before = config.length
    composeNav(config, [plugin, plugin])
    expect(config).toHaveLength(before)
  })

  it('is the identity with no plugins installed — which is the default today', () => {
    expect(composeNav(config)).toEqual(config)
  })
})

describe('isPathActive', () => {
  it('matches "/" exactly and other paths by segment', () => {
    expect(isPathActive('/', '/')).toBe(true)
    expect(isPathActive('/settings', '/')).toBe(false)
    expect(isPathActive('/settings/people', '/settings')).toBe(true)
    expect(isPathActive('/settingsx', '/settings')).toBe(false)
  })
})

describe('activeNavTarget', () => {
  const at = (pathname: string, targets: string[], search = '') =>
    activeNavTarget({ pathname, search }, targets)

  it('picks the child over its parent, and the parent alone on its own page', () => {
    const targets = ['/', '/acme', '/acme/stock']
    expect(at('/acme/stock', targets)).toBe('/acme/stock')
    expect(at('/acme/stock/42', targets)).toBe('/acme/stock')
    expect(at('/acme', targets)).toBe('/acme')
    expect(at('/acme/orders', targets)).toBe('/acme')
  })

  it('picks the deepest of three levels, whatever order they are listed in', () => {
    const targets = ['/acme/stock/products', '/acme', '/acme/stock']
    expect(at('/acme/stock/products/7', targets)).toBe('/acme/stock/products')
    expect(at('/acme/stock/moves', targets)).toBe('/acme/stock')
    expect(at('/acme/billing', targets)).toBe('/acme')
  })

  it('keeps sibling prefixes apart on the segment boundary', () => {
    const targets = ['/acme', '/acme-labs', '/acme/stock', '/acme/stockroom']
    expect(at('/acme-labs/x', targets)).toBe('/acme-labs')
    expect(at('/acmeX', targets)).toBeUndefined()
    expect(at('/acme/stockroom', targets)).toBe('/acme/stockroom')
    expect(at('/acme/stocks', targets)).toBe('/acme')
  })

  it('keeps a lone parent active on its unlisted children, and "/" exact', () => {
    expect(at('/agents/123', ['/', '/agents'])).toBe('/agents')
    expect(at('/', ['/', '/agents'])).toBe('/')
    expect(at('/nowhere', ['/', '/agents'])).toBeUndefined()
  })

  it('matches a query target only when its parameters are present, and prefers it', () => {
    const targets = ['/settings', '/settings?tab=ai']
    expect(at('/settings', targets, '?tab=ai&x=1')).toBe('/settings?tab=ai')
    expect(at('/settings', targets, '?tab=people')).toBe('/settings')
    expect(at('/settings', targets)).toBe('/settings')
    expect(at('/settings', ['/settings?tab=ai'], '?tab=people')).toBeUndefined()
  })
})

describe('SideNav', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // The real guard (`useNavGuard`) over the session: a global admin who owns the organisation
  // passes every guard in `config`.
  it('shows everything to a global admin who owns the organisation', async () => {
    vi.stubGlobal('fetch', stubHealthFetch())
    renderWithProviders(<SideNav items={config} />, {
      session: makeSession({ user: makeUser({ isGlobalAdmin: true }) }),
    })

    expect(screen.getByRole('link', { name: /^Home/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Settings/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Admin/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Reports/ })).toBeInTheDocument()
    // The version footer comes from /api/health
    await waitFor(() => expect(screen.getByText('v1.2.3')).toBeInTheDocument())
  })

  it('shows no version on a dev server, which reports no release number', async () => {
    stubHealthFetch({ version: 'dev', env: 'development', name: 'Health Name' })
    renderWithProviders(<SideNav items={config} />, { session: makeSession() })
    // The name arrives in the same /api/health answer as the version.
    await waitFor(() => expect(screen.getByLabelText('Health Name')).toBeInTheDocument())
    expect(screen.queryByText(/^v/)).not.toBeInTheDocument()
    expect(screen.queryByTitle('Deployed release')).not.toBeInTheDocument()
  })

  it.each(['upgrade/kit-1.1.0-c843c94', '0.52-c843c94', '123-fix-login-c843c94'])(
    'shows the branch deploy %s by its name and commit, with no v prefix',
    async version => {
      stubHealthFetch({ version, env: 'staging', name: 'Health Name' })
      renderWithProviders(<SideNav items={config} />, { session: makeSession() })
      await waitFor(() => expect(screen.getByTitle('Deployed release').textContent).toBe(version))
    }
  )

  it.each([
    ['an empty version', { version: '' }],
    ['no version at all', { version: undefined }],
  ])('shows no version when /api/health gives %s', async (_, health) => {
    stubHealthFetch({ ...health, env: 'production', name: 'Health Name' })
    renderWithProviders(<SideNav items={config} />, { session: makeSession() })
    await waitFor(() => expect(screen.getByLabelText('Health Name')).toBeInTheDocument())
    expect(screen.queryByTitle('Deployed release')).not.toBeInTheDocument()
  })

  it('hides items whose guard is denied: without an organisation only unguarded items show', () => {
    vi.stubGlobal('fetch', stubHealthFetch())
    renderWithProviders(<SideNav items={config} />, {
      route: '/settings/people',
      session: makeSession({ tenant: null }),
    })

    expect(screen.getByRole('link', { name: /^Home/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Settings/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Admin/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Reports/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Platform')).not.toBeInTheDocument()
  })

  it('marks the current section active', () => {
    vi.stubGlobal('fetch', stubHealthFetch())
    renderWithProviders(<SideNav items={config} />, {
      route: '/settings/people',
      session: makeSession(),
    })
    expect(screen.getByRole('link', { name: /Settings/ })).toHaveAttribute('data-active', 'true')
    expect(screen.getByRole('link', { name: /^Home/ })).toHaveAttribute('data-active', 'false')
  })

  // A unit's nested entries, split across a plugin-style group and a domain-style one: only the
  // closest match lights, wherever it sits.
  const nested: NavConfig = [
    { items: [{ to: '/', label: 'Home', icon: HomeIcon }] },
    {
      label: 'Acme',
      items: [
        { to: '/acme', label: 'Acme', icon: HomeIcon },
        { to: '/acme/stock', label: 'Stock', icon: HomeIcon },
      ],
    },
    {
      label: 'Catalogue',
      items: [{ to: '/acme/stock/products', label: 'Products', icon: HomeIcon }],
    },
    { to: '/acme-labs', label: 'Labs', icon: HomeIcon },
  ]

  function activeLinks() {
    return screen
      .getAllByRole('link')
      .filter(link => link.getAttribute('data-active') === 'true')
      .map(link => link.textContent)
  }

  it.each([
    ['/acme', ['Acme']],
    ['/acme/orders', ['Acme']],
    ['/acme/stock', ['Stock']],
    ['/acme/stock/moves/3', ['Stock']],
    ['/acme/stock/products/7', ['Products']],
    ['/acme-labs', ['Labs']],
    ['/acmeX', []],
  ])('on %s marks only %j active', (route, expected) => {
    vi.stubGlobal('fetch', stubHealthFetch())
    renderWithProviders(<SideNav items={nested} />, { route, session: makeSession() })
    expect(activeLinks()).toEqual(expected)
    const current = screen
      .getAllByRole('link')
      .filter(link => link.getAttribute('aria-current') === 'page')
    expect(current.map(link => link.textContent)).toEqual(expected)
  })

  it('marks the same single item active in the collapsed rail', () => {
    localStorage.setItem('sideNavCollapsed', 'true')
    try {
      vi.stubGlobal('fetch', stubHealthFetch())
      renderWithProviders(<SideNav items={nested} />, {
        route: '/acme/stock/products',
        session: makeSession(),
      })
      expect(screen.getByRole('link', { name: 'Products' })).toHaveAttribute('data-active', 'true')
      expect(activeLinks()).toHaveLength(1)
    } finally {
      localStorage.removeItem('sideNavCollapsed')
    }
  })

  it('renders the live badge, and a DOT on the icon when collapsed', async () => {
    // Without the dot the whole "something is waiting on you" feature is invisible to everyone who
    // collapsed the sidebar — which is most people who have used the app for a week.
    stubAwaiting(3)
    renderWithProviders(<SideNav items={config} />, { session: makeSession() })
    await waitFor(() => expect(screen.getByText('3')).toBeInTheDocument())
    expect(screen.queryByTestId('nav-badge-dot-agentsAwaiting')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }))
    await waitFor(() =>
      expect(screen.getByTestId('nav-badge-dot-agentsAwaiting')).toBeInTheDocument()
    )
    // The count is still announced, so it is not dot-only for a screen reader.
    expect(screen.getByRole('link', { name: /3 waiting for you/ })).toBeInTheDocument()
  })

  it('words a quiet count with its badgeLabel, shown and spoken; a warning keeps its own', () => {
    vi.stubGlobal('fetch', stubHealthFetch())
    const items: NavConfig = [
      { to: '/deals', label: 'Deals', icon: HomeIcon, badge: 5, badgeLabel: 'open' },
      {
        to: '/queue',
        label: 'Queue',
        icon: HomeIcon,
        badge: 2,
        badgeTone: 'accent',
        badgeLabel: 'new',
      },
      {
        to: '/asks',
        label: 'Asks',
        icon: HomeIcon,
        badge: 4,
        badgeTone: 'warning',
        badgeLabel: 'asks',
      },
      { to: '/plain', label: 'Plain', icon: HomeIcon, badge: 7 },
    ]
    renderWithProviders(<SideNav items={items} />, { session: makeSession() })
    const deals = screen.getByRole('link', { name: /Deals/ })
    expect(deals).toHaveTextContent(/^Deals5 open5 open$/)
    expect(screen.getByText('5 open', { selector: '.sr-only' })).toBeInTheDocument()
    // An accent count is drawn as a badge: its word is spoken only.
    expect(screen.getByRole('link', { name: /Queue/ })).toHaveTextContent(/^Queue22 new$/)
    expect(screen.getByRole('link', { name: /Asks/ })).toHaveTextContent(/^Asks44 waiting for you$/)
    expect(screen.getByRole('link', { name: /Plain/ })).toHaveTextContent(/^Plain77 items$/)
  })

  it('renders no badge when nothing is waiting — an empty inbox is not a nought', async () => {
    stubAwaiting(0)
    renderWithProviders(<SideNav items={config} />, { session: makeSession() })
    await waitFor(() => expect(screen.getByRole('link', { name: /Agents/ })).toBeInTheDocument())
    expect(
      badgeValueFor({ to: '/x', label: 'x', icon: HomeIcon, badgeKey: 'agentsAwaiting' }, {})
    ).toBeUndefined()
    expect(screen.queryByTestId('nav-badge-dot-agentsAwaiting')).not.toBeInTheDocument()
  })

  it('persists the collapsed preference', () => {
    vi.stubGlobal('fetch', stubHealthFetch())
    renderWithProviders(<SideNav items={config} />)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }))
    expect(localStorage.getItem('sideNavCollapsed')).toBe('true')
  })
})
