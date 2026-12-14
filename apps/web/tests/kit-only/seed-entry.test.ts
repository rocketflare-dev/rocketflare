/**
 * The kit's seed entry (`apps/web/scripts/seed.ts`) hands the library
 * `brandDevAccounts(BRAND)` (the brand's domain and its extra accounts), the list the login page's quick-login buttons show, and the
 * library names no account list of its own (it imports nothing from the UI). Kit-only: the entry is
 * the kit's scaffold, an app's to rewrite.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

describe('the seed entry', () => {
  it("hands the library the brand's dev accounts and name; the library imports no UI file", () => {
    const entry = read('scripts/seed.ts')
    expect(entry).toContain("import { BRAND } from '../src/brand'")
    expect(entry).toContain('devAccounts: brandDevAccounts(BRAND)')
    expect(entry).toContain('appName: BRAND.name')
    // In a package, a UI import would be the UI package's name, or the app's folder by path.
    const library = read('../../packages/kit-tools/src/seed/seed.ts')
    expect(library).not.toMatch(/from '[./]*\/src\/ui\//)
    expect(library).not.toMatch(/from '@rocketflare\/kit-ui/)
  })
})
