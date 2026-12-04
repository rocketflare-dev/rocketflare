/**
 * The seeded development accounts — ONE list, built from the app's domain by `devAccounts(domain)`
 * and read by `scripts/seed.ts` (which creates them, through `packages/kit-tools/src/seed/seed.ts`) and by the login
 * page (its "Dev quick login" buttons and the `?as=` allow-list, `useKitUi().devAccounts`). The
 * domain is the app's `src/brand.ts` `devAccountDomain`, so both read the same addresses.
 *
 * A tenant account is seeded into the main tenant (`acme`, or the single tenant) with its `role`;
 * the global admin, `admin@<domain>`, gets the platform flag instead (and a `member` row in
 * single-tenant mode). The buttons' labels are `devAccountLabel` (`dev-account-label.ts`), apart
 * so the assembly that builds this list pulls no role contracts into the main bundle.
 *
 * The server never reads this list: `/auth/dev-login` 404s outside `APP_ENV=development`, and the
 * list only narrows what the page will do on its own from a URL.
 */
import type { TenantRole } from '@rocketflare/kit-contracts/org/tenants'

export interface DevAccount {
  email: string
  /** The name the seed gives the user. */
  name: string
  /** Their role in the seeded tenant; `null` for the global admin (no tenant role of its own). */
  role: TenantRole | null
  isGlobalAdmin?: true
}

/** The domain an assembly with no brand of its own seeds its global admin under. */
export const NEUTRAL_DEV_ACCOUNT_DOMAIN = 'example.test'

/** The seeded accounts: the three tenant roles at `example.test`, the global admin at `domain`. */
export function devAccounts(domain: string): readonly DevAccount[] {
  const accounts: DevAccount[] = [
    { email: 'owner@example.test', name: 'Olivia Owner', role: 'owner' },
    { email: 'admin@example.test', name: 'Adam Admin', role: 'admin' },
    { email: 'member@example.test', name: 'Mia Member', role: 'member' },
    { email: `admin@${domain}`, name: 'Platform Admin', role: null, isGlobalAdmin: true },
  ]
  return Object.freeze(accounts)
}

/** `true` when `email` is one of `accounts` (case-insensitive). */
export function isDevAccount(
  email: string | null | undefined,
  accounts: readonly DevAccount[]
): boolean {
  if (!email) return false
  const wanted = email.toLowerCase()
  return accounts.some(account => account.email.toLowerCase() === wanted)
}
