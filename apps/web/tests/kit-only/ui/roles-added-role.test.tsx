/**
 * An app that adds a role (`reviewer`, declared once in its contracts) sees it everywhere the
 * screens show or offer roles, read from `useContracts().roles` — no kit file edited: People's
 * badge and label, the role select (the roles THIS person may give, highest first), the invite
 * modal's picker; and a row holding a role the app no longer declares stays editable, so an owner
 * can repair it. Under the kit's own contracts (`testKitUi()`), none of it is offered.
 */
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { screen, within } from '@testing-library/react'
import { testKitUi } from '@testkit/integration'
import { describe, expect, it } from 'vitest'
import { InviteModal } from '@/ui/pages/settings/InviteModal'
import People from '@/ui/pages/settings/People'
import {
  IDS,
  makeSession,
  makeTenant,
  makeUser,
  paged,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

// Under the kit's default cells, on purpose: this file pins the screen for each of the kit's
// built-in roles, and what a role may do to whom (rank, and who manages members) has one answer
// only for fixed cells. The session is the page's whole input here (the server is stubbed), so
// this tests the page's code, not the app's matrix: the roles conformance suite holds the app's
// matrix, and kit-ui's `member-access-rules.test.tsx` the rules per permission.
withKitDefaultRoles()

const withReviewer = () =>
  testKitUi({
    contracts: buildKitContracts([], {
      fixtureReviewer: { label: 'Reviewer', rank: 150, like: 'member', tone: 'info' },
    }) as never,
  })

const now = '2025-06-01T00:00:00Z'
const row = (userId: string, name: string, role: string) => ({
  userId,
  email: `${name.toLowerCase()}@example.test`,
  name,
  avatarUrl: null,
  role,
  source: 'manual' as const,
  joinedAt: now,
  lastLoginAt: now,
  invitedByUserId: null,
  groups: [] as { id: string; name: string; typeName: string }[],
})
const OTHER = '22222222-2222-4222-8222-222222222222'
const GHOST = '33333333-3333-4333-8333-333333333333'

function people(role: 'owner' | 'admin' | 'member', kitUi = withReviewer()) {
  stubFetch({
    '/api/members': paged([
      row(IDS.user, 'Me', role),
      row(OTHER, 'Rita', 'fixtureReviewer'),
      row(GHOST, 'Gus', 'ghost'),
    ]),
    '/api/invitations': paged([]),
  })
  renderWithProviders(<People />, {
    session: makeSession({ user: makeUser({ id: IDS.user }), tenant: makeTenant({ role }) }),
    kitUi,
  })
}

const optionsOf = (select: HTMLElement) =>
  Array.from(select.querySelectorAll('option')).map(
    o => `${o.getAttribute('value')}${(o as HTMLOptionElement).disabled ? '(locked)' : ''}`
  )

async function rowControl(name: string) {
  const tr = (await screen.findByText(name)).closest('tr') as HTMLTableRowElement
  return { tr, select: within(tr).queryByRole('combobox') }
}

describe('an app that adds a role, in the UI', () => {
  it('an owner is offered it in the role select, highest first, with its label', async () => {
    people('owner')
    const { select } = await rowControl('Rita')
    expect(optionsOf(select as HTMLElement)).toEqual([
      'owner',
      'admin',
      'fixtureReviewer',
      'member',
    ])
    expect((select as unknown as HTMLSelectElement).selectedOptions[0]?.textContent).toBe(
      'Reviewer'
    )
  })

  it('an admin is offered it, but never the owner role', async () => {
    people('admin')
    const { select } = await rowControl('Rita')
    expect(optionsOf(select as HTMLElement)).toEqual(['admin', 'fixtureReviewer', 'member'])
  })

  it('a member sees its badge, labelled as the app declared it', async () => {
    people('member')
    const { tr, select } = await rowControl('Rita')
    expect(select).toBeNull()
    expect(within(tr).getByText('Reviewer')).toHaveClass('badge-info')
  })

  it('a row holding a role the app does not declare stays editable, and is never offered', async () => {
    people('owner')
    const { select } = await rowControl('Gus')
    expect(optionsOf(select as HTMLElement)).toEqual([
      'ghost(locked)',
      'owner',
      'admin',
      'fixtureReviewer',
      'member',
    ])
  })

  it('under the kit’s own contracts the role is neither offered nor labelled', async () => {
    people('owner', testKitUi())
    const { select } = await rowControl('Rita')
    expect(optionsOf(select as HTMLElement)).toEqual([
      'fixtureReviewer(locked)',
      'owner',
      'admin',
      'member',
    ])
  })

  it('an external role’s holder keeps their role: a badge, in no group, removable', async () => {
    const contracts = buildKitContracts([], {
      fixtureReviewer: { label: 'Partner', rank: 50, like: 'member', external: true },
    })
    people('owner', testKitUi({ contracts: contracts as never }))
    const { tr, select } = await rowControl('Rita')
    expect(select).toBeNull()
    expect(within(tr).getByText('Partner')).toBeInTheDocument()
    expect(within(tr).queryByRole('button', { name: 'Edit groups' })).toBeNull()
    expect(within(tr).getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    // Beside a member of staff, whose groups are edited and who is never offered the role.
    const staff = await rowControl('Gus')
    expect(within(staff.tr).getByRole('button', { name: 'Edit groups' })).toBeInTheDocument()
    expect(optionsOf(staff.select as HTMLElement)).not.toContain('fixtureReviewer')
  })

  it('the invite modal offers it', async () => {
    stubFetch({ '/api/groups': paged([]) })
    renderWithProviders(<InviteModal open onClose={() => {}} />, {
      session: makeSession({ tenant: makeTenant({ role: 'admin' }) }),
      kitUi: withReviewer(),
    })
    const picker = await screen.findByLabelText(/role/i, { selector: 'select' })
    expect(optionsOf(picker)).toEqual(['admin', 'fixtureReviewer', 'member'])
  })
})
