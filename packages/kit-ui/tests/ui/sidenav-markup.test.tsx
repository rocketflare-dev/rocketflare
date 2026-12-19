/**
 * A nav with no children renders exactly the markup it rendered before items could have any (a
 * group's action since drawn as a quiet row, like an item):
 * the file was written by the SideNav of the release before nested and drill children. It renders
 * a fixture brand of its own, so the markup is the same in every app whatever its brand.
 */
import { CubeIcon, FolderIcon, HomeIcon, PlusIcon } from '@heroicons/react/24/outline'
import {
  makeSession,
  makeUser,
  renderWithProviders,
  stubFetch,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import SideNav from '../../src/components/shell/SideNav'
import type { KitBrand } from '../../src/kit-ui'
import type { NavConfig } from '../../src/navigation/nav-config'

const FixtureMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 10 10" className={className} aria-hidden="true" />
)
const BRAND: KitBrand = { name: 'Fixture Brand', Mark: FixtureMark }

const flat: NavConfig = [
  { items: [{ to: '/', label: 'Home', icon: HomeIcon }] },
  {
    section: 'Work',
    label: 'Projects',
    action: { label: 'New project', icon: PlusIcon, to: '/projects/new' },
    rows: {
      queryKey: ['orders:projects'],
      path: '/api/orders/projects',
      select: body =>
        (body as { items: { id: string; name: string }[] }).items.map(p => ({
          to: `/projects/${p.id}`,
          label: p.name,
        })),
      icon: FolderIcon,
      max: 1,
      more: { to: '/projects', label: 'All projects' },
    },
    items: [
      { to: '/projects', label: 'Projects', icon: CubeIcon, activeOn: ['/milestones'] },
      { to: '/agents', label: 'Agents', icon: CubeIcon, badgeKey: 'agentsAwaiting' },
    ],
  },
  { to: '/reports', label: 'Reports', icon: CubeIcon, badge: 4, badgeTone: 'accent' },
]

afterEach(() => vi.unstubAllGlobals())

it('renders a nav without children as it always has', async () => {
  vi.stubGlobal(
    'fetch',
    stubFetch({
      '/api/health': { status: 'ok', version: '1.2.3', env: 'staging' },
      '/api/agents/interrupts': {
        items: [],
        pagination: { page: 1, pageSize: 1, total: 2, totalPages: 2 },
      },
      '/api/orders/projects': {
        items: [
          { id: '1', name: 'Apollo' },
          { id: '2', name: 'Gemini' },
        ],
      },
    })
  )
  const { container } = renderWithProviders(<SideNav items={flat} />, {
    route: '/milestones/3',
    session: makeSession({ user: makeUser({ isGlobalAdmin: true }) }),
    kitUi: testKitUi({ brand: BRAND }),
  })
  await waitFor(() => expect(screen.getByText('v1.2.3')).toBeInTheDocument())
  await waitFor(() => expect(screen.getByText('Apollo')).toBeInTheDocument())
  await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument())
  // React's ids count across every root in the run, so they are compared by shape.
  const markup = container.innerHTML.replace(/_r_[0-9a-z]+_/g, '_r_')
  await expect(markup).toMatchFileSnapshot('./fixtures/sidenav-flat.html')
})
