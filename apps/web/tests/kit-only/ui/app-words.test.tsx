/**
 * The app's word for an organisation (`brand.words`) replaces "organisation" on the kit's screens:
 * the organisation picker, a holding page, the admin list, the activity sentences and the side
 * nav's default anchor. With none declared the kit's word stays (every other test's default).
 */

import { activitySentence } from '@rocketflare/kit-ui/display/activity-words'
import { orgWords } from '@rocketflare/kit-ui/display/words'
import type { KitBrand } from '@rocketflare/kit-ui/kit-ui'
import { composeNav } from '@rocketflare/kit-ui/navigation/nav-config'
import { screen } from '@testing-library/react'
import { testKitUi } from '@testkit/integration'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TenantList from '@/ui/pages/admin/TenantList'
import NoAccess from '@/ui/pages/NoAccess'
import SelectTenant from '@/ui/pages/SelectTenant'
import {
  makeSession,
  makeTenant,
  makeUser,
  paged,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const BRAND: KitBrand = {
  name: 'Supper Club',
  words: { organisation: 'household', organisations: 'households' },
}
const kitUi = () => testKitUi({ brand: BRAND })

afterEach(() => vi.unstubAllGlobals())

describe('orgWords', () => {
  it('derives every form, and falls back to the kit word', () => {
    expect(orgWords(BRAND.words)).toMatchObject({
      organisation: 'household',
      Organisations: 'Households',
      anOrganisation: 'a household',
    })
    expect(orgWords({ organisation: 'estate' }).organisations).toBe('estates')
    expect(orgWords().anOrganisation).toBe('an organisation')
  })
})

describe("the app's word on kit screens", () => {
  it('the organisation picker', () => {
    stubFetch()
    renderWithProviders(<SelectTenant />, {
      session: makeSession({ canCreateTenant: false, tenants: [makeTenant()] }),
      route: '/select-tenant',
      kitUi: kitUi(),
    })
    expect(screen.getByText('Choose a household')).toBeInTheDocument()
    expect(screen.queryByText(/organisation/i)).not.toBeInTheDocument()
  })

  it('the no-access page', () => {
    stubFetch({ '/api/invitations/pending': { items: [] } })
    renderWithProviders(<NoAccess />, {
      session: makeSession({ tenant: null, tenants: [] }),
      route: '/no-access',
      kitUi: kitUi(),
    })
    expect(screen.getByText("You're not in a household yet")).toBeInTheDocument()
    expect(screen.queryByText(/organisation/i)).not.toBeInTheDocument()
  })

  it('the admin list', () => {
    stubFetch({ '/api/admin/tenants': paged([]) })
    renderWithProviders(<TenantList />, {
      session: makeSession({ user: makeUser({ isGlobalAdmin: true }) }),
      route: '/admin/tenants',
      kitUi: kitUi(),
    })
    expect(screen.getByText('Households')).toBeInTheDocument()
  })

  it('an activity sentence', () => {
    const event = { type: 'tenant.created', metadata: {}, actor: null, userId: null }
    expect(activitySentence(event, undefined, orgWords(BRAND.words))).toBe(
      'The household was created'
    )
    expect(activitySentence(event)).toBe('The organisation was created')
  })

  it("a unit's nav group lands above the app's word", () => {
    const core = [{ label: 'Household', items: [] }]
    const nav = composeNav(core, [{ label: 'Meals', items: [] }], 'Household')
    expect(nav.map(g => ('label' in g ? g.label : undefined))).toEqual(['Meals', 'Household'])
  })
})
