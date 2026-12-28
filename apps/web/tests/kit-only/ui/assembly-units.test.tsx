/**
 * How the app's assembly places every unit's UI half, through the real `App`: two fixture plugins
 * (the plugin barrel, mocked) and a fixture domain (the app's domain list, mocked), each offering
 * every door a unit can — a route, a nav item, a Home link and card, a header item, a settings tab
 * — and UI extensions.
 *
 * - **The domain gate.** Every door a unit offers is ANDed with `{ domain: <id> }`, so a reader
 *   whose session does not list the unit sees none of them and its page does not open; `noTenant`
 *   and `public` routes are left alone. Plugins and domains alike.
 * - **Placement and order.** An unlabelled unit group joins the kit's first group; a labelled one
 *   lands before the core group it names. Extensions come back in unit order: plugins in barrel
 *   order, then the app's domains.
 * - **Route and nav share one guard.** Each kit page's route opens exactly for the readers whose nav
 *   shows its item.
 */
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import { queryClient } from '@rocketflare/kit-ui/api/queryClient'
import {
  uiExtensionSourcesOf,
  uiExtensionsOf,
} from '@rocketflare/kit-ui/components/plugins/plugin-extensions'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '@/ui/App'
import { kitUi } from '@/ui/kit'
import {
  makeSession,
  makeTenant,
  makeUser,
  rulesFor,
  stubFetch,
  stubSessionFetch,
} from '../../ui/helpers/renderWithProviders'

vi.mock('@/plugins/ui', async () => {
  const { fixtureUnit } = await import('./helpers/assembly-fixtures')
  const uiPlugins = [
    fixtureUnit('alpha', { extensions: { k: ['a1', 'a2'] } }),
    fixtureUnit('beta', {
      group: { label: 'Beta group', before: 'Platform' },
      guard: 'admin',
      extensions: { k: ['b1'], other: ['x'] },
      publicRoute: '/beta-public',
    }),
  ]
  return { uiPlugins, UI_PLUGINS: uiPlugins }
})
vi.mock('@/app-ui', async () => {
  const { fixtureUnit } = await import('./helpers/assembly-fixtures')
  return {
    APP_DOMAIN_UIS: [
      {
        ...fixtureUnit('delta', { extensions: { k: ['d1'] }, noTenantRoute: '/delta-holding' }),
        id: 'delta',
        kind: 'domain',
      },
    ],
  }
})
vi.mock('@rocketflare/kit-ui/components/shell/WebSocketProvider', () => ({
  WebSocketProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

function session(
  role: MembershipRole | null,
  opts: { globalAdmin?: boolean; domains?: string[] } = {}
): SessionResponse {
  const user = makeUser({ isGlobalAdmin: opts.globalAdmin ?? false })
  return {
    ...makeSession({
      user,
      tenant: role ? makeTenant({ role }) : null,
      ...(role ? {} : { tenants: [] }),
      permissions: rulesFor(role, user.isGlobalAdmin),
    }),
    ...(opts.domains ? { domains: opts.domains } : {}),
  }
}

function open(path: string, s: SessionResponse | null) {
  window.history.pushState({}, '', path)
  stubFetch()
  stubSessionFetch(s)
  render(<App />)
}

/** A unit's nav label: its id, capitalised (`assembly-fixtures.tsx`). */
const navName = (id: string) => new RegExp(`^${id.charAt(0).toUpperCase()}${id.slice(1)}`)

const mainNav = () => screen.findByRole('navigation', { name: 'Main' })

/** The rendered nav as `<group label or —>: item, item`, in order. */
async function navOutline(): Promise<string[]> {
  const nav = await mainNav()
  return [...nav.children].map(group => {
    const label = group.querySelector('.nav-group-label')?.textContent ?? '—'
    const items = within(group as HTMLElement)
      .queryAllByRole('link')
      .map(a => a.querySelector('span.flex-1')?.textContent ?? '')
    return `${label}: ${items.join(', ')}`
  })
}

afterEach(() => {
  queryClient.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('UI extensions', () => {
  it('lists every unit’s entries under a key: plugins in barrel order, then domains', () => {
    expect(uiExtensionsOf(kitUi.units, 'k')).toEqual(['a1', 'a2', 'b1', 'd1'])
    expect(uiExtensionSourcesOf(kitUi.units, 'k')).toEqual(['alpha', 'beta', 'delta'])
    expect(uiExtensionsOf(kitUi.units, 'other')).toEqual(['x'])
    expect(uiExtensionSourcesOf(kitUi.units, 'other')).toEqual(['beta'])
    expect(uiExtensionsOf(kitUi.units, 'none')).toEqual([])
    expect(uiExtensionSourcesOf(kitUi.units, 'none')).toEqual([])
  })
})

describe('where a unit’s nav lands', () => {
  it('joins unlabelled groups to the first group, a labelled one before its anchor', async () => {
    open('/', session('owner', { globalAdmin: true }))
    expect(await navOutline()).toEqual([
      '—: Home, Chat, Knowledge, Alpha, Delta',
      'Organisation: Settings, Activity',
      'Beta group: Beta',
      'Platform: Admin',
    ])
  })

  it('hides a unit item whose own guard fails, beside the domain gate', async () => {
    open('/', session('member'))
    expect(await navOutline()).toEqual(['—: Home, Chat, Knowledge, Alpha, Delta'])
  })
})

describe('the domain gate', () => {
  it('shows every door of every unit the session lists', async () => {
    open('/', session('owner', { domains: ['alpha', 'beta', 'delta'] }))
    await mainNav()
    for (const label of ['alpha', 'delta']) {
      expect(
        within(await mainNav()).getByRole('link', { name: navName(label) })
      ).toBeInTheDocument()
      expect(await screen.findByRole('button', { name: `${label} header` })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: new RegExp(`${label} link`) })).toBeInTheDocument()
      expect(await screen.findByText(`${label} card`)).toBeInTheDocument()
    }
  })

  it('hides every door of a unit the session does not list, plugin or domain', async () => {
    open('/', session('owner', { domains: ['beta'] }))
    await mainNav()
    // The listed unit's doors still render, so the absence below is the gate, not a slow load.
    expect(await screen.findByRole('button', { name: 'beta header' })).toBeInTheDocument()
    expect(await screen.findByText('beta card')).toBeInTheDocument()
    for (const label of ['alpha', 'delta']) {
      expect(
        within(await mainNav()).queryByRole('link', { name: navName(label) })
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: `${label} header` })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: new RegExp(`${label} link`) })).toBeNull()
      expect(screen.queryByText(`${label} card`)).not.toBeInTheDocument()
    }
  })

  it('applies to a global admin too: manage all opens no unit', async () => {
    open('/', session('owner', { globalAdmin: true, domains: ['beta'] }))
    expect(await navOutline()).toEqual([
      '—: Home, Chat, Knowledge',
      'Organisation: Settings, Activity',
      'Beta group: Beta',
      'Platform: Admin',
    ])
  })

  it('hides a unit’s settings tab', async () => {
    open('/settings', session('owner', { domains: ['alpha'] }))
    expect(await screen.findByRole('tab', { name: /alpha tab/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /delta tab/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /beta tab/ })).not.toBeInTheDocument()
  })

  it('shows every unit’s settings tab when the session lists them all, a domain’s before the Integrations', async () => {
    open('/settings', session('owner'))
    await screen.findByRole('tab', { name: /delta tab/ })
    const labels = screen.getAllByRole('tab').map(t => t.textContent?.trim())
    expect(labels.filter(l => l?.endsWith(' tab'))).toEqual(['delta tab', 'alpha tab', 'beta tab'])
    expect(labels[0]).toBe('General')
  })

  it('refuses a unit’s page to a reader the session does not list', async () => {
    open('/delta', session('owner', { domains: ['alpha'] }))
    await mainNav()
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(screen.queryByTestId('page-delta')).not.toBeInTheDocument()
  })

  it('opens it to one it does', async () => {
    open('/delta', session('owner', { domains: ['delta'] }))
    expect(await screen.findByTestId('page-delta')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/delta')
  })

  it('leaves a public route alone: it opens signed out', async () => {
    open('/beta-public', null)
    expect(await screen.findByTestId('page-beta-public')).toBeInTheDocument()
  })

  it('leaves a noTenant route alone: it opens for a reader the session does not list', async () => {
    open('/delta-holding', session('owner', { domains: [] }))
    expect(await screen.findByTestId('page-delta-holding')).toBeInTheDocument()
  })

  it('gives a route and the nav item carrying the same guard one guard object', () => {
    const delta = kitUi.units.find(u => u.id === 'delta')
    const beta = kitUi.units.find(u => u.id === 'beta')
    expect(delta?.routes[0]?.guard).toEqual({ domain: 'delta' })
    expect(beta?.routes[0]?.guard).toEqual([{ domain: 'beta' }, 'admin'])
    expect(beta?.routes[0]?.guard).toBe(beta?.nav?.[0]?.items[0]?.guard)
    expect(beta?.routes[0]?.guard).toBe(beta?.homeLinks?.[0]?.guard)
  })
})

/** Each kit page, and the roles whose nav shows its item. */
const KIT_PAGES: [string, MembershipRole[]][] = [
  ['/chat', ['owner', 'admin', 'member', 'support']],
  ['/documents', ['owner', 'admin', 'member', 'support']],
  ['/settings', ['owner', 'admin', 'support']],
  ['/activity', ['owner', 'admin', 'support']],
  ['/admin', []],
]

describe('a kit page opens exactly where its nav item shows', () => {
  for (const [path, roles] of KIT_PAGES) {
    for (const role of ['owner', 'admin', 'member', 'support'] as const) {
      const opens = roles.includes(role)
      it(`${path} ${opens ? 'opens' : 'is refused'} for ${role}`, async () => {
        open(path, session(role))
        await mainNav()
        const item = within(await mainNav()).queryByRole('link', {
          name: new RegExp(navLabel(path)),
        })
        if (opens) {
          expect(item).toBeInTheDocument()
          expect(window.location.pathname).toBe(path)
        } else {
          expect(item).not.toBeInTheDocument()
          await waitFor(() => expect(window.location.pathname).toBe('/'))
        }
      })
    }
  }

  // Agents has no nav item (it is in Settings), and a member still opens their own runs.
  it.each(['owner', 'admin', 'member', 'support'] as const)('/agents opens for %s', async role => {
    open('/agents', session(role))
    await mainNav()
    expect(await screen.findByRole('heading', { level: 1, name: 'Agents' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/agents')
  })

  // Search has no nav item either: it is the box in the top bar, which its own page does without.
  it.each(['owner', 'member'] as const)('/search opens for %s', async role => {
    open('/', session(role))
    await mainNav()
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
    cleanup()
    open('/search', session(role))
    await mainNav()
    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument()
  })

  it('/admin opens for a global admin', async () => {
    open('/admin/tenants', session('member', { globalAdmin: true }))
    await mainNav()
    expect(within(await mainNav()).getByRole('link', { name: /^Admin/ })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/admin/tenants')
  })
})

function navLabel(path: string): string {
  return {
    '/chat': '^Chat',
    '/agents': '^Agents',
    '/documents': '^Knowledge',
    '/settings': '^Settings',
    '/activity': '^Activity',
    '/admin': '^Admin',
  }[path] as string
}
