/**
 * `example-sales`' nav group through the app's real side nav: "Sales" with the `New lead` action,
 * drawn first as a quiet row like the `Leads` item, and no lead rows; behind the domain's flag.
 */

import { EXAMPLE_HR_FLAG } from '@rocketflare/kit-examples/example-hr/shared'
import { EXAMPLE_SALES_FLAG } from '@rocketflare/kit-examples/example-sales/shared'
import { SideNav } from '@rocketflare/kit-sdk/ui-kit'
import { makeSession, renderWithProviders, stubFetch } from '@rocketflare/kit-testkit/integration'
import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

describe("example-sales' nav group", () => {
  it('shows the action as a row before the Leads item, and fetches no leads for the nav', async () => {
    let leadsAsked = 0
    stubFetch({
      '/api/example-sales/leads': () => {
        leadsAsked += 1
        return { items: [], pagination: { page: 1, pageSize: 6, total: 0, totalPages: 0 } }
      },
    })
    renderWithProviders(<SideNav />, {
      route: '/example-sales',
      session: makeSession({ features: [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG] }),
    })
    const sales = await screen.findByRole('group', { name: 'Sales' })
    const newLead = within(sales).getByRole('link', { name: 'New lead' })
    expect(newLead).toHaveAttribute('href', '/example-sales?new=1')
    expect(newLead).toHaveClass('nav-item')
    expect(newLead.className).not.toMatch(/\bbtn\b/)
    expect(newLead).not.toHaveAttribute('aria-current')
    expect(
      within(sales)
        .getAllByRole('link')
        .map(l => l.textContent)
    ).toEqual(['New lead', 'Leads'])
    expect(leadsAsked).toBe(0)
  })

  it('shows nothing of it with the flag off', async () => {
    stubFetch()
    renderWithProviders(<SideNav />, { session: makeSession() })
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('group', { name: 'Sales' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'New lead' })).toBeNull()
  })
})
