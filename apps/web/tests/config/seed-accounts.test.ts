/**
 * The seed writes the accounts its entry hands it: the library names no account list of its own
 * (it imports nothing from the UI), and the app's entry (`apps/web/scripts/seed.ts`) hands it
 * `devAccounts(BRAND.devAccountDomain)`, the list the login page's quick-login buttons show.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { seedAccounts } from '@rocketflare/kit-tools/seed/seed'
import { devAccounts } from '@rocketflare/kit-ui/components/identity/dev-accounts'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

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

  it('refuses a list with no owner', () => {
    expect(() => seedAccounts(devAccounts('x.test').filter(a => a.role !== 'owner'))).toThrow(
      /need an owner/
    )
  })
})

describe('the seed entry', () => {
  it("hands the library the brand's dev accounts and name; the library imports no UI file", () => {
    const entry = read('scripts/seed.ts')
    expect(entry).toContain("import { BRAND } from '../src/brand'")
    expect(entry).toContain('devAccounts: devAccounts(BRAND.devAccountDomain)')
    expect(entry).toContain('appName: BRAND.name')
    // In a package, a UI import would be the UI package's name, or the app's folder by path.
    const library = read('../../packages/kit-tools/src/seed/seed.ts')
    expect(library).not.toMatch(/from '[./]*\/src\/ui\//)
    expect(library).not.toMatch(/from '@rocketflare\/kit-ui/)
  })
})
