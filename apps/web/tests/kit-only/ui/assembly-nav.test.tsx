/**
 * What the app's assembly shows each reader, through the REAL guards: the side nav as `SideNav`
 * renders it with no `items` (the app's nav, every unit's groups spliced in), the core settings
 * tabs as `SettingsLayout` renders them, and the kit's destinations `useNavigationEntries` lists
 * (nav, settings tabs, quick links), per role and for a global admin. The kit's own items only:
 * what a unit adds is pinned where the unit lives (`assembly-units.test.tsx` for the slots, the
 * example plugin's and domains' own tests for theirs), so an added plugin never reads as a change.
 */
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import SideNav from '@rocketflare/kit-ui/components/shell/SideNav'
import { useNavigationEntries } from '@rocketflare/kit-ui/hooks/useNavigationEntries'
import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SettingsLayout from '@/ui/pages/settings/SettingsLayout'
import {
  makeSession,
  makeTenant,
  makeUser,
  renderWithProviders,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

/** The kit's nav labels; anything else in the rendered nav is a unit's. */
const KIT_NAV_LABELS = new Set([
  'Home',
  'Chat',
  'Agents',
  'Knowledge',
  'Search',
  'Settings',
  'Activity',
  'Admin',
])
const KIT_TAB_LABELS = new Set([
  'General',
  'People',
  'Groups',
  'Domains',
  'API keys',
  'Providers',
  'Agents',
  'Facts',
  'Prompts',
  'Agent models',
  'Usage',
  'MCP server',
])

function session(
  role: MembershipRole | null,
  opts: { globalAdmin?: boolean; features?: string[] } = {}
): SessionResponse {
  const user = makeUser({ isGlobalAdmin: opts.globalAdmin ?? false })
  return makeSession({
    user,
    tenant: role ? makeTenant({ role }) : null,
    ...(role ? {} : { tenants: [] }),
    permissions: rulesFor(role, user.isGlobalAdmin, opts.features ?? []),
    features: opts.features ?? [],
  })
}

/** The rendered nav as `<group label or —>: item, item`, the kit's items only, in order. */
function navOutline(): string[] {
  const nav = screen.getByRole('navigation', { name: 'Main' })
  return [...nav.children].flatMap(group => {
    // The group's own label, not a section heading above it.
    const label = group.querySelector('[role="group"] > .nav-group-label')?.textContent ?? '—'
    const items = within(group as HTMLElement)
      .queryAllByRole('link')
      .map(a => a.querySelector('span.flex-1')?.textContent ?? '')
      .filter(l => KIT_NAV_LABELS.has(l))
    return items.length > 0 ? [`${label}: ${items.join(', ')}`] : []
  })
}

const ROLES: [string, SessionResponse, string[]][] = [
  [
    'an owner',
    session('owner'),
    ['—: Home, Chat, Knowledge, Search', 'Organisation: Settings, Activity'],
  ],
  [
    'an admin',
    session('admin'),
    ['—: Home, Chat, Knowledge, Search', 'Organisation: Settings, Activity'],
  ],
  ['a member', session('member'), ['—: Home, Chat, Knowledge, Search']],
  [
    'a support visitor',
    session('support'),
    ['—: Home, Chat, Knowledge, Search', 'Organisation: Settings, Activity'],
  ],
  [
    'a global admin who owns the organisation',
    session('owner', { globalAdmin: true }),
    ['—: Home, Chat, Knowledge, Search', 'Organisation: Settings, Activity', 'Platform: Admin'],
  ],
  [
    'a global admin with no organisation',
    session(null, { globalAdmin: true }),
    ['—: Home', 'Platform: Admin'],
  ],
]

afterEach(() => vi.unstubAllGlobals())

describe('the side nav the assembly composes', () => {
  for (const [who, s, expected] of ROLES) {
    it(`shows ${who} the kit's items, grouped and in order`, async () => {
      stubFetch()
      renderWithProviders(<SideNav />, { session: s })
      await screen.findByRole('link', { name: /^Home/ })
      expect(navOutline()).toEqual(expected)
    })
  }

  it('shows a feature-flagged kit surface no differently: the kit nav has no flag', async () => {
    stubFetch()
    renderWithProviders(<SideNav />, {
      session: session('member', { features: ['knowledge-facts', 'mcp'] }),
    })
    await screen.findByRole('link', { name: /^Home/ })
    expect(navOutline()).toEqual(['—: Home, Chat, Knowledge, Search'])
  })
})

/** The core tab labels `SettingsLayout` renders, in order. */
async function tabs(s: SessionResponse): Promise<string[]> {
  stubFetch()
  renderWithProviders(<SettingsLayout />, { session: s, route: '/settings' })
  await screen.findByRole('tab', { name: /General/ })
  return screen
    .getAllByRole('tab')
    .map(t => t.textContent?.trim() ?? '')
    .filter(l => KIT_TAB_LABELS.has(l))
}

const OWNER_TABS = [
  'General',
  'People',
  'Groups',
  'Domains',
  'Providers',
  'Agents',
  'Agent models',
  'Prompts',
  'Usage',
  'API keys',
]

describe('the settings tabs', () => {
  it('gives an owner every core tab but MCP, in order', async () => {
    expect(await tabs(session('owner'))).toEqual(OWNER_TABS)
  })

  it('gives an owner Facts, after Usage, only where Admin has facts on', async () => {
    const on = await tabs(session('owner', { features: ['knowledge-facts'] }))
    expect(on).toEqual(OWNER_TABS.flatMap(tab => (tab === 'Usage' ? [tab, 'Facts'] : [tab])))
  })

  it('adds MCP where the deployment ships it', async () => {
    expect(await tabs(session('owner', { features: ['mcp'] }))).toContain('MCP server')
  })

  for (const role of ['admin', 'support'] as const) {
    it(`gives ${role === 'admin' ? 'an admin' : 'a support visitor'} the owner's tabs`, async () => {
      expect(await tabs(session(role))).toEqual(OWNER_TABS)
    })
  }

  it('gives a member (should the page be reached) only the unguarded tabs', async () => {
    expect(await tabs(session('member'))).toEqual([
      'General',
      'People',
      'Providers',
      'Agents',
      'Prompts',
      'API keys',
    ])
  })
})

function EntriesProbe() {
  const entries = useNavigationEntries()
  return (
    <output data-testid="entries">
      {entries
        .filter(e => e.source === 'kit')
        .map(e => e.id)
        .join(' ')}
    </output>
  )
}

const entries = async (s: SessionResponse) => {
  stubFetch()
  renderWithProviders(<EntriesProbe />, { session: s })
  return ((await screen.findByTestId('entries')).textContent ?? '').split(' ')
}

describe("the kit's destinations", () => {
  it('lists an owner the nav, every tab they may open and the quick links, in order', async () => {
    expect(await entries(session('owner'))).toEqual([
      'nav:/',
      'nav:/chat',
      'nav:/documents',
      'nav:/search',
      'nav:/settings',
      'nav:/activity',
      'settings:general',
      'settings:people',
      'settings:groups',
      'settings:domains',
      'settings:ai',
      'settings:agents',
      'settings:agent-models',
      'settings:prompts',
      'settings:usage',
      'settings:api-keys',
      'link:/profile',
      'link:/notifications',
    ])
  })

  it('lists a member no settings and no admin links', async () => {
    expect(await entries(session('member'))).toEqual([
      'nav:/',
      'nav:/chat',
      'nav:/documents',
      'nav:/search',
      'link:/profile',
      'link:/notifications',
    ])
  })

  it('lists a global admin owner the admin area too', async () => {
    const ids = await entries(session('owner', { globalAdmin: true, features: ['mcp'] }))
    expect(ids).toContain('nav:/admin')
    expect(ids).toContain('settings:mcp')
    expect(ids.indexOf('nav:/admin')).toBeLessThan(ids.indexOf('settings:general'))
  })

  it('lists a global admin with no organisation Home, the admin area and the open links', async () => {
    expect(await entries(session(null, { globalAdmin: true }))).toEqual([
      'nav:/',
      'nav:/admin',
      'link:/profile',
      'link:/notifications',
    ])
  })
})
