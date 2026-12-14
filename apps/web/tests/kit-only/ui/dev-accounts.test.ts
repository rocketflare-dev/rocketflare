/**
 * The one seeded-account list (`devAccounts(domain)` in `ui/lib/dev-accounts.ts`) and the role
 * labels it shows: the quick-login buttons are named by the app's role labels, the `?as=` allow-list is
 * exactly the list, the global admin sits at the app's domain, and the app's assembly builds the
 * list from its brand's domain (`src/brand.ts`), the same one the seed's entry hands the seed.
 */
import { roleLabelIn } from '@rocketflare/kit-contracts/registry/roles'
import { readKitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { devAccountLabel } from '@rocketflare/kit-ui/components/identity/dev-account-label'
import {
  brandDevAccounts,
  devAccounts,
  isDevAccount,
  NEUTRAL_DEV_ACCOUNT_DOMAIN,
} from '@rocketflare/kit-ui/components/identity/dev-accounts'
import { createKitUi } from '@rocketflare/kit-ui/kit-ui'
import { testKitUi } from '@testkit/integration'
import { describe, expect, it } from 'vitest'
import { BRAND } from '@/brand'
import { kitUi } from '@/ui/kit'

const ACME = devAccounts('acme.example.com')

describe('devAccounts', () => {
  it('seeds the tenant roles at example.test and the global admin at the domain', () => {
    expect(ACME.map(a => a.email)).toEqual([
      'owner@example.test',
      'admin@example.test',
      'member@example.test',
      'admin@acme.example.com',
    ])
    expect(ACME.filter(a => a.isGlobalAdmin).map(a => a.role)).toEqual([null])
    expect(ACME.filter(a => a.role === 'owner')).toHaveLength(1)
  })

  it('labels each tenant account by its role label, and the platform account "Global admin"', () => {
    const label = (role: string) => roleLabelIn(kitUi.contracts.roles, role)
    expect(ACME.map(a => devAccountLabel(a, label))).toEqual(
      ACME.map(a => (a.isGlobalAdmin ? 'Global admin' : label(a.role ?? '')))
    )
    // A label, never the raw key: the app's roles name every seeded role.
    for (const a of ACME.filter(a => !a.isGlobalAdmin))
      expect(devAccountLabel(a, label), a.email).not.toBe(a.role)
  })

  it('allows exactly the listed addresses, case-insensitively', () => {
    expect(isDevAccount('OWNER@example.test', ACME)).toBe(true)
    expect(isDevAccount('Admin@Acme.Example.com', ACME)).toBe(true)
    expect(isDevAccount('admin@rocketflare.example', ACME)).toBe(false)
    expect(isDevAccount('someone@example.test', ACME)).toBe(false)
    expect(isDevAccount(null, ACME)).toBe(false)
  })
})

describe("the assembly's accounts", () => {
  it("are the app's brand domain's: the global admin is admin@<devAccountDomain>", () => {
    expect(kitUi.devAccounts).toEqual(brandDevAccounts(BRAND))
    expect(kitUi.devAccounts).toEqual(devAccounts(BRAND.devAccountDomain))
    expect(kitUi.devAccounts.at(-1)?.email).toBe(`admin@${BRAND.devAccountDomain}`)
  })

  it('follow the brand handed in, and the neutral domain with none', () => {
    const base = {
      units: [],
      nav: [],
      quickLinks: [],
      settings: { guard: 'admin' as const, tabs: [] },
      contracts: testKitUi().contracts,
    }
    const acme = createKitUi({
      ...base,
      brand: { name: 'Acme', devAccountDomain: 'acme.example.com' },
    })
    expect(acme.devAccounts).toEqual(ACME)
    expect(createKitUi(base).devAccounts.at(-1)?.email).toBe(`admin@${NEUTRAL_DEV_ACCOUNT_DOMAIN}`)
  })

  it("add the brand's own accounts, one per role the app adds, before the global admin", () => {
    const reviewer = { email: 'reviewer@example.test', name: 'Rae Reviewer', role: 'reviewer' }
    const withExtra = createKitUi({
      units: [],
      nav: [],
      quickLinks: [],
      settings: { guard: 'admin' as const, tabs: [] },
      contracts: testKitUi().contracts,
      brand: {
        name: 'Acme',
        devAccountDomain: 'acme.example.com',
        devAccountsExtra: [reviewer as never],
      },
    })
    expect(withExtra.devAccounts.map(a => a.email)).toEqual([
      ...ACME.slice(0, 3).map(a => a.email),
      'reviewer@example.test',
      'admin@acme.example.com',
    ])
  })
})

describe('dev-accounts.ts in the main bundle', () => {
  // The assembly builds the list at start, so this module is in the main bundle: a value import
  // (the role labels' contracts) would pull its module into the main bundle too.
  it('imports types only', () => {
    const source = readKitFile('kit-ui/components/identity/dev-accounts')
    const imports = source.match(/^import .*$/gm) ?? []
    expect(imports.filter(line => !line.startsWith('import type '))).toEqual([])
  })
})
