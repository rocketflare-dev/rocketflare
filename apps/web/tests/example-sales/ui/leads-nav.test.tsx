/**
 * `example-sales`' nav group through the app's real side nav: the `New lead` action and the
 * latest leads as rows from data (cut at five, with the `All leads` link), behind the domain's flag.
 */

import { SideNav } from '@rocketflare/kit-sdk/ui-kit'
import { EXAMPLE_HR_FLAG } from '@rocketflare/shared/example-hr/index'
import { EXAMPLE_SALES_FLAG } from '@rocketflare/shared/example-sales/index'
import { screen, within } from '@testing-library/react'
import { makeSession, renderWithProviders, stubFetch } from '@testkit/integration'
import { afterEach, describe, expect, it, vi } from 'vitest'

const lead = (n: number) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  tenantId: '00000000-0000-4000-8000-000000000000',
  name: `Lead ${n}`,
  company: '',
  notes: '',
  status: 'new',
  score: null,
  ownerUserId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

afterEach(() => vi.unstubAllGlobals())

describe("example-sales' nav group", () => {
  it('shows the action and the latest leads as rows, cut at five with a more link', async () => {
    stubFetch({
      '/api/example-sales/leads': {
        items: [1, 2, 3, 4, 5, 6].map(lead),
        pagination: { page: 1, pageSize: 6, total: 6, totalPages: 1 },
      },
    })
    renderWithProviders(<SideNav />, {
      route: `/example-sales?lead=${lead(2).id}`,
      session: makeSession({ features: [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG] }),
    })
    const group = await screen.findByRole('group', { name: 'Sales' })
    expect(within(group).getByRole('link', { name: 'New lead' })).toHaveAttribute(
      'href',
      '/example-sales?new=1'
    )
    expect(await within(group).findByRole('link', { name: 'Lead 2' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(within(group).queryByRole('link', { name: 'Lead 6' })).toBeNull()
    expect(within(group).getByRole('link', { name: 'All leads' })).toBeInTheDocument()
  })

  it('shows nothing of it with the flag off', async () => {
    stubFetch()
    renderWithProviders(<SideNav />, { session: makeSession() })
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('group', { name: 'Sales' })).toBeNull()
  })
})
