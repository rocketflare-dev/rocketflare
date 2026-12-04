/**
 * A unit's UI doors follow `session.domains`: the unit list ANDs `{ domain: <id> }` into every
 * route, nav item and Home link a unit offers, and `useNavGuard` answers it from the session —
 * never from the ability, so a global admin's `manage all` opens nothing an admin turned off. An
 * older server's session without `domains` opens every unit.
 */

import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import {
  makeSession,
  makeTenant,
  makeUser,
  renderWithProviders,
} from '@rocketflare/kit-testkit/integration'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { kitUi } from '@/ui/kit'
import { type NavGuard, useNavGuard } from '../../src/hooks/useNavGuard'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const GUARDS: Record<string, NavGuard> = {
  hr: { domain: 'example-hr' },
  sales: { domain: 'example-sales' },
  hrAndRead: [{ domain: 'example-hr' }, { action: 'read', subject: 'Invitation' }],
}

function Probe() {
  const canAccess = useNavGuard()
  return (
    <ul>
      {Object.entries(GUARDS).map(([name, guard]) => (
        <li key={name} data-testid={name}>
          {String(canAccess(guard))}
        </li>
      ))}
    </ul>
  )
}

const shows = async (name: string, value: boolean) =>
  waitFor(() => expect(screen.getByTestId(name)).toHaveTextContent(String(value)))

describe('the domain guard', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('opens only the units in session.domains, even for a global admin', async () => {
    renderWithProviders(<Probe />, {
      session: {
        ...makeSession({
          user: makeUser({ isGlobalAdmin: true }),
          tenant: makeTenant({ role: 'owner' }),
        }),
        domains: ['example-sales'],
      },
    })
    await shows('sales', true)
    await shows('hr', false)
    await shows('hrAndRead', false)
  })

  it('opens every unit when the session carries no list', async () => {
    renderWithProviders(<Probe />, {
      session: makeSession({ tenant: makeTenant({ role: 'member' }) }),
    })
    await shows('hr', true)
    await shows('hrAndRead', true)
  })

  it('is on every shell route and nav item a unit offers', () => {
    for (const unit of kitUi.units) {
      const own = (guard: NavGuard | undefined) =>
        JSON.stringify(guard).includes(JSON.stringify({ domain: unit.id }))
      for (const route of unit.routes) {
        if (route.tier === 'noTenant' || route.tier === 'public') continue
        expect(own(route.guard), `${unit.id} ${route.path}`).toBe(true)
      }
      for (const item of (unit.nav ?? []).flatMap(g => g.items)) {
        expect(own(item.guard), `${unit.id} ${item.to}`).toBe(true)
      }
    }
  })
})
