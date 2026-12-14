/**
 * The seed writes the accounts its entry hands it: `seedAccounts` splits the list. What the kit's
 * own entry (`apps/web/scripts/seed.ts`) hands it is kit-only (`tests/kit-only/seed-entry.test.ts`).
 */
import { seedAccounts } from '@rocketflare/kit-tools/seed/seed'
import { devAccounts } from '@rocketflare/kit-ui/components/identity/dev-accounts'
import { describe, expect, it } from 'vitest'

describe('seedAccounts', () => {
  it('splits the accounts it is handed: members by role, the owner, the global admin', () => {
    const split = seedAccounts(devAccounts('acme.example.com'))
    expect(split.members.map(m => [m.email, m.role])).toEqual([
      ['owner@example.test', 'owner'],
      ['admin@example.test', 'admin'],
      ['member@example.test', 'member'],
    ])
    expect(split.owner.email).toBe('owner@example.test')
    expect(split.globalAdmin?.email).toBe('admin@acme.example.com')
  })

  it("seeds an app's extra account into the tenant with its role", () => {
    const reviewer = { email: 'reviewer@example.test', name: 'Rae Reviewer', role: 'reviewer' }
    const split = seedAccounts(devAccounts('acme.example.com', [reviewer as never]))
    expect(split.members.map(m => [m.email, m.role])).toContainEqual([
      'reviewer@example.test',
      'reviewer',
    ])
    expect(split.globalAdmin?.email).toBe('admin@acme.example.com')
  })

  it('refuses a list with no owner', () => {
    expect(() => seedAccounts(devAccounts('x.test').filter(a => a.role !== 'owner'))).toThrow(
      /need an owner/
    )
  })
})
