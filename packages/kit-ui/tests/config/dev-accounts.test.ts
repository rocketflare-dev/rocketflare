/**
 * The seeded development accounts with an app's own (`devAccounts(domain, extra)`, the brand's
 * `devAccountsExtra`): one account per role the app adds, listed after the kit's three and before
 * the global admin, so the seed creates it and the sign-in page offers it as a quick login. No
 * database, no DOM.
 */
import { describe, expect, it } from 'vitest'
import {
  brandDevAccounts,
  type DevAccount,
  devAccounts,
  isDevAccount,
  NEUTRAL_DEV_ACCOUNT_DOMAIN,
} from '../../src/components/identity/dev-accounts'

const REVIEWER = { email: 'reviewer@example.test', name: 'Rae Reviewer', role: 'reviewer' } as never
const extra = (...accounts: unknown[]) => accounts as readonly DevAccount[]

describe('devAccounts with extra accounts', () => {
  it("lists the app's after the kit's three and before the global admin", () => {
    const accounts = devAccounts('acme.example.com', extra(REVIEWER))
    expect(accounts.map(a => [a.email, a.role])).toEqual([
      ['owner@example.test', 'owner'],
      ['admin@example.test', 'admin'],
      ['member@example.test', 'member'],
      ['reviewer@example.test', 'reviewer'],
      ['admin@acme.example.com', null],
    ])
    expect(isDevAccount('Reviewer@Example.test', accounts)).toBe(true)
    expect(Object.isFrozen(accounts)).toBe(true)
  })

  it('is the kit list with none', () => {
    expect(devAccounts('acme.example.com', [])).toEqual(devAccounts('acme.example.com'))
  })

  it('refuses an address listed twice, whatever its case', () => {
    expect(() =>
      devAccounts(
        'acme.example.com',
        extra({ ...(REVIEWER as object), email: 'Owner@example.test' })
      )
    ).toThrow(/Owner@example\.test.*twice/)
    expect(() => devAccounts('acme.example.com', extra(REVIEWER, REVIEWER))).toThrow(/twice/)
    expect(() =>
      devAccounts(
        'acme.example.com',
        extra({ ...(REVIEWER as object), email: 'admin@acme.example.com' })
      )
    ).toThrow(/twice/)
  })

  it('refuses an extra account with no tenant role, or with the platform flag', () => {
    expect(() =>
      devAccounts('acme.example.com', extra({ ...(REVIEWER as object), role: null }))
    ).toThrow(/reviewer@example\.test.*tenant role/)
    expect(() =>
      devAccounts('acme.example.com', extra({ ...(REVIEWER as object), isGlobalAdmin: true }))
    ).toThrow(/reviewer@example\.test.*global admin/)
  })
})

describe('brandDevAccounts', () => {
  it("reads the brand's domain and extra accounts: what the seed and the sign-in page share", () => {
    expect(
      brandDevAccounts({ devAccountDomain: 'acme.example.com', devAccountsExtra: extra(REVIEWER) })
    ).toEqual(devAccounts('acme.example.com', extra(REVIEWER)))
    expect(brandDevAccounts({ devAccountDomain: 'acme.example.com' })).toEqual(
      devAccounts('acme.example.com')
    )
    expect(brandDevAccounts({})).toEqual(devAccounts(NEUTRAL_DEV_ACCOUNT_DOMAIN))
  })
})
