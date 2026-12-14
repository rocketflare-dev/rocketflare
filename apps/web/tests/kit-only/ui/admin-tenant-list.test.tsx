import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TenantList from '@/ui/pages/admin/TenantList'
import {
  IDS,
  makeSession,
  makeUser,
  paged,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const org = (id: string, name: string, slug: string) => ({
  id,
  name,
  slug,
  status: 'active',
  memberCount: 3,
  seedDataCreated: false,
  externalOrgId: null,
  lastAccessedAt: null,
  createdAt: '2025-01-01T00:00:00Z',
})

function renderAs(tenancyMode: 'multi' | 'single', items: ReturnType<typeof org>[]) {
  stubFetch({ '/api/admin/tenants': paged(items) })
  renderWithProviders(
    <Routes>
      <Route path="/admin/tenants" element={<TenantList />} />
      <Route path="/admin/tenants/:id" element={<p>detail</p>} />
    </Routes>,
    {
      route: '/admin/tenants',
      session: makeSession({ user: makeUser({ isGlobalAdmin: true }), tenancyMode }),
    }
  )
}

describe('Admin → Organisations', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('single mode: opens the one organisation', async () => {
    renderAs('single', [org(IDS.tenant, 'Acme', 'acme')])
    expect(await screen.findByText('detail')).toBeInTheDocument()
  })

  it('multi mode: lists every organisation', async () => {
    renderAs('multi', [org(IDS.tenant, 'Acme', 'acme'), org(IDS.otherTenant, 'Beta', 'beta')])
    expect(await screen.findByText('Beta')).toBeInTheDocument()
    expect(screen.queryByText('detail')).not.toBeInTheDocument()
  })
})
