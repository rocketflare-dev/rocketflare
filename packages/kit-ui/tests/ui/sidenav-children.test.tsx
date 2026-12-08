/**
 * The side nav with nested and drill children: a nested parent's toggle and its automatic opening,
 * the drill swap and its back control's peek, the level the location decides, a data row's drill
 * and its title, focus on drilling in, and every flow inside the mobile drawer.
 */
import { CubeIcon, FolderIcon, HomeIcon } from '@heroicons/react/24/outline'
import {
  makeSession,
  renderWithProviders,
  stubFetch,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Layout from '../../src/components/shell/Layout'
import SideNav from '../../src/components/shell/SideNav'
import type { NavConfig, NavRowsSource } from '../../src/navigation/nav-config'

const link = (to: string, label: string, extra = {}) => ({ to, label, icon: CubeIcon, ...extra })

const projects: NavRowsSource = {
  queryKey: ['orders:projects'],
  path: '/api/orders/projects',
  select: body =>
    (body as { items: { id: string; name: string }[] }).items.map(p => ({
      id: p.id,
      to: `/projects/${p.id}`,
      label: p.name,
    })),
  icon: FolderIcon,
  more: { to: '/projects', label: 'All projects' },
  drill: {
    children: [
      {
        items: [
          link('/projects/:id', 'Overview'),
          link('/projects/:id/tasks', 'Tasks', { badgeKey: 'orders:tasks', badge: 3 }),
        ],
      },
    ],
  },
}

const nav: NavConfig = [
  { items: [link('/', 'Home', { icon: HomeIcon })] },
  { label: 'Work', rows: projects, items: [link('/projects', 'Every project')] },
  {
    label: 'Areas',
    items: [
      {
        label: 'Reports',
        icon: CubeIcon,
        children: [link('/reports/sales', 'Sales'), link('/reports/stock', 'Stock')],
      },
      {
        to: '/stock',
        label: 'Stock room',
        icon: CubeIcon,
        children: [link('/stock/moves', 'Moves')],
      },
      {
        to: '/settings',
        label: 'Settings with a very long name that will not fit',
        icon: CubeIcon,
        display: 'drill',
        children: [
          {
            label: 'General',
            items: [link('/settings', 'Overview'), link('/settings/people', 'People')],
          },
          {
            label: 'Billing',
            icon: CubeIcon,
            display: 'drill',
            children: [link('/settings/billing/plans', 'Plans')],
          },
        ],
      },
      {
        label: 'Help',
        icon: CubeIcon,
        display: 'drill',
        children: [
          {
            label: 'Guides',
            rows: { ...projects, queryKey: ['orders:guides'], drill: undefined },
            items: [],
          },
        ],
      },
    ],
  },
]

const SETTINGS = 'Settings with a very long name that will not fit'

function Where() {
  const location = useLocation()
  return <output data-testid="where">{location.pathname}</output>
}

function stub(items = [{ id: '42', name: 'Apollo' }]) {
  stubFetch({
    '/api/health': { status: 'ok', version: 'dev', env: 'development' },
    '/api/orders/projects': { items },
  })
}

function renderNav(route: string) {
  return renderWithProviders(
    <>
      <SideNav items={nav} />
      <Where />
    </>,
    { route, session: makeSession() }
  )
}

const where = () => screen.getByTestId('where').textContent
const backButton = () => screen.queryByRole('button', { name: /^Back from/ })

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('nested children', () => {
  it('toggles a parent without a page in place, and remembers the choice', () => {
    stub()
    const { unmount } = renderNav('/')
    const reports = screen.getByRole('button', { name: 'Reports' })
    expect(reports).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: 'Sales' })).not.toBeInTheDocument()
    fireEvent.click(reports)
    expect(reports).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Sales' })).toBeInTheDocument()
    expect(where()).toBe('/')
    unmount()
    renderNav('/projects')
    expect(screen.getByRole('button', { name: 'Reports' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('opens while the page is in its subtree; collapsed, the parent shows as active', () => {
    stub()
    renderNav('/reports/stock')
    expect(screen.getByRole('link', { name: 'Stock' })).toHaveAttribute('aria-current', 'page')
    const reports = screen.getByRole('button', { name: 'Reports' })
    expect(reports).toHaveAttribute('aria-expanded', 'true')
    expect(reports).toHaveAttribute('data-active', 'false')
    fireEvent.click(reports)
    expect(screen.queryByRole('link', { name: 'Stock' })).not.toBeInTheDocument()
    expect(reports).toHaveAttribute('data-active', 'true')
    expect(reports).not.toHaveAttribute('aria-current')
  })

  it('gives a parent with a page its own link and a separate chevron', () => {
    stub()
    renderNav('/')
    expect(screen.getByRole('link', { name: 'Stock room' })).toHaveAttribute('href', '/stock')
    const chevron = screen.getByRole('button', { name: 'Expand Stock room' })
    fireEvent.click(chevron)
    expect(screen.getByRole('button', { name: 'Collapse Stock room' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    expect(screen.getByRole('link', { name: 'Moves' })).toBeInTheDocument()
  })
})

describe('drill children', () => {
  it('swaps the panel on a click, titles it, and moves focus to the back control', async () => {
    stub()
    renderNav('/')
    fireEvent.click(screen.getByRole('link', { name: SETTINGS }))
    expect(where()).toBe('/settings')
    await waitFor(() => expect(backButton()).toHaveFocus())
    expect(backButton()).toHaveTextContent(SETTINGS)
    expect(screen.getByRole('heading', { name: SETTINGS })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Home' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
  })

  it('lands drilled on a deep link, deepest level first, without taking focus', () => {
    stub()
    renderNav('/settings/billing/plans/3')
    expect(screen.getByRole('heading', { name: 'Billing' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Plans' })).toHaveAttribute('data-active', 'true')
    expect(backButton()).not.toHaveFocus()
  })

  it('peeks one level up per back press without navigating, until the location changes', async () => {
    stub()
    renderNav('/settings/billing/plans')
    fireEvent.click(backButton() as HTMLElement)
    expect(screen.getByRole('heading', { name: SETTINGS })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Billing/ })).toHaveAttribute('data-active', 'true')
    fireEvent.click(backButton() as HTMLElement)
    expect(backButton()).not.toBeInTheDocument()
    expect(where()).toBe('/settings/billing/plans')
    // Back at the top, focus returns to the item the reader came out of.
    await waitFor(() => expect(screen.getByRole('link', { name: SETTINGS })).toHaveFocus())
    expect(screen.getByRole('link', { name: SETTINGS })).toHaveAttribute('data-active', 'true')
    fireEvent.click(screen.getByRole('link', { name: 'Every project' }))
    expect(where()).toBe('/projects')
    expect(backButton()).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: SETTINGS }))
    expect(screen.getByRole('heading', { name: SETTINGS })).toBeInTheDocument()
  })

  it('opens the first child of a drill item without a page, and peeks into one with none', async () => {
    stub()
    renderNav('/')
    fireEvent.click(screen.getByRole('link', { name: SETTINGS }))
    expect(screen.getByRole('link', { name: 'Billing' })).toHaveAttribute(
      'href',
      '/settings/billing/plans'
    )
    fireEvent.click(screen.getByRole('link', { name: 'Billing' }))
    expect(where()).toBe('/settings/billing/plans')
    expect(screen.getByRole('heading', { name: 'Billing' })).toBeInTheDocument()
    fireEvent.click(backButton() as HTMLElement)
    fireEvent.click(backButton() as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Help' }))
    expect(screen.getByRole('heading', { name: 'Help' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Apollo' })).toHaveAttribute(
      'href',
      '/projects/42'
    )
    expect(where()).toBe('/settings/billing/plans')
  })
})

describe('a data row that drills', () => {
  it('titles the level with the row once the rows load, and fills :id', async () => {
    stub()
    renderNav('/projects/42/tasks')
    expect(screen.getByRole('heading', { name: 'All projects' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Apollo' })).toBeInTheDocument())
    expect(screen.getByRole('link', { name: /Tasks/ })).toHaveAttribute(
      'href',
      '/projects/42/tasks'
    )
    expect(screen.getByRole('link', { name: /Tasks/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: /Tasks/ })).toHaveTextContent('3')
  })

  it('keeps the fallback title and the children when the record is not among the rows', async () => {
    stub([{ id: '1', name: 'Gemini' }])
    renderNav('/projects/42')
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'All projects' })).toBeInTheDocument()
    )
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/projects/42')
  })

  it('drills in from the row', async () => {
    stub()
    renderNav('/')
    fireEvent.click(await screen.findByRole('link', { name: 'Apollo' }))
    expect(where()).toBe('/projects/42')
    expect(await screen.findByRole('heading', { name: 'Apollo' })).toBeInTheDocument()
    await waitFor(() => expect(backButton()).toHaveFocus())
  })
})

describe('the icon rail', () => {
  afterEach(() => localStorage.removeItem('sideNavCollapsed'))

  it('shows a back icon and the level’s items as icons', () => {
    localStorage.setItem('sideNavCollapsed', 'true')
    stub()
    renderNav('/settings/people')
    expect(backButton()).toHaveAttribute('title', `Back from ${SETTINGS}`)
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'People' })).toHaveAttribute('data-active', 'true')
  })
})

describe('in the mobile drawer', () => {
  const width = window.innerWidth
  beforeEach(() => {
    window.innerWidth = 360
  })
  afterEach(() => {
    window.innerWidth = width
  })

  function renderDrawer(route: string) {
    stub()
    renderWithProviders(
      <Layout>
        <Where />
      </Layout>,
      { route, session: makeSession(), kitUi: testKitUi({ nav }) }
    )
    const toggle = document.getElementById('drawer-toggle') as HTMLInputElement
    fireEvent.click(screen.getByLabelText('Open navigation'))
    expect(toggle.checked).toBe(true)
    const main = screen.getByRole('navigation', { name: 'Main' })
    return { toggle, nav: () => within(screen.getByRole('navigation', { name: 'Main' })), main }
  }

  it('drills, goes back and toggles inside the open drawer; a leaf closes it', () => {
    const { toggle, nav: inNav } = renderDrawer('/')
    fireEvent.click(inNav().getByRole('link', { name: SETTINGS }))
    expect(toggle.checked).toBe(true)
    expect(inNav().getByRole('heading', { name: SETTINGS })).toBeInTheDocument()
    fireEvent.click(backButton() as HTMLElement)
    expect(toggle.checked).toBe(true)
    fireEvent.click(inNav().getByRole('button', { name: 'Reports' }))
    expect(toggle.checked).toBe(true)
    fireEvent.click(inNav().getByRole('link', { name: 'Sales' }))
    expect(toggle.checked).toBe(false)
    expect(where()).toBe('/reports/sales')
  })

  it('drills from a data row without closing the drawer', async () => {
    const { toggle, nav: inNav } = renderDrawer('/')
    fireEvent.click(await inNav().findByRole('link', { name: 'Apollo' }))
    expect(toggle.checked).toBe(true)
    expect(backButton()).toBeInTheDocument()
  })

  it('shows the location’s level when reopened after a peek, and Escape closes it at any level', () => {
    const { toggle, nav: inNav } = renderDrawer('/settings/people')
    expect(inNav().getByRole('heading', { name: SETTINGS })).toBeInTheDocument()
    fireEvent.click(backButton() as HTMLElement)
    expect(backButton()).not.toBeInTheDocument()
    fireEvent.keyDown(inNav().getByRole('link', { name: 'Home' }), { key: 'Escape' })
    expect(toggle.checked).toBe(false)
    fireEvent.click(screen.getByLabelText('Open navigation'))
    expect(toggle.checked).toBe(true)
    expect(inNav().getByRole('heading', { name: SETTINGS })).toBeInTheDocument()
    fireEvent.keyDown(backButton() as HTMLElement, { key: 'Escape' })
    expect(toggle.checked).toBe(false)
  })

  it('keeps every control that opens something at the touch-size minimum, truncating a long label', () => {
    renderDrawer('/settings')
    expect(backButton()).toHaveClass('pointer-coarse:min-h-11')
    expect(screen.getByRole('heading', { name: SETTINGS })).toHaveClass('truncate')
    expect(within(backButton() as HTMLElement).getByText(SETTINGS)).toHaveClass('truncate')
    fireEvent.click(backButton() as HTMLElement)
    expect(screen.getByRole('link', { name: SETTINGS })).toHaveClass('pointer-coarse:min-h-11')
    expect(screen.getByRole('button', { name: 'Expand Stock room' })).toHaveClass(
      'pointer-coarse:min-h-11',
      'pointer-coarse:min-w-11'
    )
  })
})
