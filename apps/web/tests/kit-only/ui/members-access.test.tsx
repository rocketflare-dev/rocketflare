/**
 * Who sees which member controls, as a matrix: People's rows (role select and the roles it offers,
 * Remove, Edit groups, the IdP badge), the invite modal's role list, and General's slug field and
 * danger zone — for an owner, an admin, a member, support, and a global admin whose own role in the
 * organisation is only `member`. All cosmetic (the server enforces); this pins what each role SEES.
 */
import { BUILT_IN_ROLE_KEYS } from '@rocketflare/kit-contracts/registry/roles'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import General from '@/ui/pages/settings/General'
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

type Actor = 'owner' | 'admin' | 'member' | 'support' | 'globalAdmin'
const ACTORS: Actor[] = ['owner', 'admin', 'member', 'support', 'globalAdmin']

const now = '2025-06-01T00:00:00Z'
const uuid = (n: number) =>
  `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`
const ME = IDS.user
const row = (userId: string, name: string, role: string, source: 'manual' | 'idp' = 'manual') => ({
  userId,
  email: `${name.toLowerCase()}@example.test`,
  name,
  avatarUrl: null,
  role,
  source,
  joinedAt: now,
  lastLoginAt: now,
  invitedByUserId: null,
  groups: [] as { id: string; name: string; typeName: string }[],
})

function sessionFor(actor: Actor, tenancyMode: 'multi' | 'single' = 'multi') {
  const role = actor === 'globalAdmin' ? 'member' : actor
  return makeSession({
    user: makeUser({ id: ME, isGlobalAdmin: actor === 'globalAdmin' }),
    tenant: makeTenant({ role }),
    tenancyMode,
  })
}

function renderPeople(actor: Actor) {
  const myRole = actor === 'globalAdmin' ? 'member' : actor
  stubFetch({
    '/api/members': paged([
      row(ME, 'Me', myRole),
      row(uuid(2), 'Olive', 'owner'),
      row(uuid(3), 'Adam', 'admin'),
      row(uuid(5), 'Mia', 'member'),
      row(uuid(6), 'Sam', 'support'),
      row(uuid(7), 'Ida', 'member', 'idp'),
    ]),
    '/api/invitations': paged([]),
  })
  renderWithProviders(<People />, { session: sessionFor(actor) })
}

/** One row as the person sees it: the role control, and which actions it offers. */
/** The kit's roles a select offers: a role the app adds is the app's tests' to pin. */
const builtIn = (select: Element) =>
  Array.from(select.querySelectorAll('option'))
    .map(o => o.getAttribute('value') ?? '')
    .filter(v => (BUILT_IN_ROLE_KEYS as readonly string[]).includes(v))

function seen(name: string) {
  const tr = screen.getByText(name).closest('tr') as HTMLTableRowElement
  const select = within(tr).queryByRole('combobox')
  const roles = select ? builtIn(select).join('|') : 'badge'
  const flags = [
    within(tr).queryByRole('button', { name: 'Remove' }) ? 'remove' : '',
    within(tr).queryByRole('button', { name: 'Edit groups' }) ? 'groups' : '',
    within(tr).queryByText('Managed') ? 'managed' : '',
  ].filter(Boolean)
  return [roles, ...flags].join(' ')
}

const NAMES = ['Me', 'Olive', 'Adam', 'Mia', 'Sam', 'Ida'] as const

const PEOPLE: Record<Actor, Record<(typeof NAMES)[number], string>> = {
  owner: {
    Me: 'badge groups',
    Olive: 'owner|admin|member groups',
    Adam: 'owner|admin|member remove groups',
    Mia: 'owner|admin|member remove groups',
    Sam: 'badge groups',
    Ida: 'badge groups managed',
  },
  admin: {
    Me: 'badge groups',
    Olive: 'badge groups',
    Adam: 'admin|member remove groups',
    Mia: 'admin|member remove groups',
    Sam: 'badge groups',
    Ida: 'badge groups managed',
  },
  member: {
    Me: 'badge',
    Olive: 'badge',
    Adam: 'badge',
    Mia: 'badge',
    Sam: 'badge',
    Ida: 'badge managed',
  },
  // Support shares the admin grants (`manage TenantMember`, `manage Group`), so it sees what an
  // admin sees; the owner rows stay locked, and its own row (not an assignable role) is a badge.
  support: {
    Me: 'badge groups',
    Olive: 'badge groups',
    Adam: 'admin|member remove groups',
    Mia: 'admin|member remove groups',
    Sam: 'badge groups',
    Ida: 'badge groups managed',
  },
  globalAdmin: {
    Me: 'badge groups',
    Olive: 'owner|admin|member groups',
    Adam: 'owner|admin|member remove groups',
    Mia: 'owner|admin|member remove groups',
    Sam: 'badge groups',
    Ida: 'badge groups managed',
  },
}

describe('People: what each role sees on each row', () => {
  afterEach(() => vi.unstubAllGlobals())

  for (const actor of ACTORS) {
    it(`${actor}`, async () => {
      renderPeople(actor)
      await screen.findByText('Olive')
      const observed = Object.fromEntries(NAMES.map(n => [n, seen(n)]))
      expect(observed).toEqual(PEOPLE[actor])
      const invite = screen.queryByRole('button', { name: /Invite/ })
      expect(Boolean(invite), 'Invite button').toBe(
        ['owner', 'admin', 'support', 'globalAdmin'].includes(actor)
      )
    })
  }
})

const INVITE_ROLES: Partial<Record<Actor, string>> = {
  owner: 'owner|admin|member',
  admin: 'admin|member',
  support: 'admin|member',
  globalAdmin: 'owner|admin|member',
}

describe('Invite: the roles each inviter may give', () => {
  afterEach(() => vi.unstubAllGlobals())

  for (const actor of ['owner', 'admin', 'support', 'globalAdmin'] as const) {
    it(`${actor}`, async () => {
      renderPeople(actor)
      fireEvent.click(await screen.findByRole('button', { name: /Invite/ }))
      const select = screen.getByLabelText('Role')
      expect(builtIn(select).join('|')).toBe(INVITE_ROLES[actor])
    })
  }
})

function renderGeneral(actor: Actor, tenancyMode: 'multi' | 'single') {
  stubFetch({
    '/api/tenant': {
      id: IDS.tenant,
      name: 'Acme',
      slug: 'acme',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    '/api/tenant/settings': {
      tenantId: IDS.tenant,
      timezone: 'UTC',
      notificationsEnabled: true,
      settings: {},
      updatedAt: now,
    },
  })
  renderWithProviders(<General />, { session: sessionFor(actor, tenancyMode) })
}

/** `slug`: editable or locked; `danger`: the delete section shown or not. */
const GENERAL: Record<`${Actor}/${'multi' | 'single'}`, string> = {
  'owner/multi': 'slug editable, danger',
  'owner/single': 'slug locked',
  'admin/multi': 'slug locked',
  'admin/single': 'slug locked',
  'member/multi': 'slug locked',
  'member/single': 'slug locked',
  'support/multi': 'slug locked',
  'support/single': 'slug locked',
  'globalAdmin/multi': 'slug editable',
  'globalAdmin/single': 'slug locked',
}

describe('General: the slug and the danger zone', () => {
  afterEach(() => vi.unstubAllGlobals())

  for (const actor of ACTORS) {
    for (const mode of ['multi', 'single'] as const) {
      it(`${actor} in ${mode} mode`, async () => {
        renderGeneral(actor, mode)
        const slug = (await screen.findByLabelText('URL slug')) as HTMLInputElement
        await screen.findByLabelText('Timezone')
        const parts = [slug.disabled ? 'slug locked' : 'slug editable']
        if (slug.disabled) {
          expect(screen.getByText('Only the owner can change the slug.')).toBeInTheDocument()
        }
        if (screen.queryByRole('button', { name: 'Delete organisation' })) parts.push('danger')
        expect(parts.join(', ')).toBe(GENERAL[`${actor}/${mode}`])
      })
    }
  }
})
