/**
 * The seeded development accounts — ONE list, built from the app's brand by `brandDevAccounts`
 * (`devAccounts(domain, extra)`) and read by `scripts/seed.ts` (which creates them, through `packages/kit-tools/src/seed/seed.ts`) and by the login
 * page (its "Dev quick login" buttons and the `?as=` allow-list, `useKitUi().devAccounts`). The
 * domain is the app's `src/brand.ts` `devAccountDomain`, and an account for a role the app adds
 * (`APP_ROLES`) is its `devAccountsExtra`, so both read the same addresses.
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

/**
 * The seeded accounts: the three tenant roles at `example.test`, then `extra` (the app's own, one
 * per role it adds: the brand's `devAccountsExtra`), then the global admin at `domain`. Throws on
 * an address listed twice (case-insensitive) and on an extra account that is not a tenant
 * account (no role, or the platform flag; `TenantRole` already leaves `support` out): the global admin is the kit's one.
 */
export function devAccounts(
  domain: string,
  extra: readonly DevAccount[] = []
): readonly DevAccount[] {
  const kit: DevAccount[] = [
    { email: 'owner@example.test', name: 'Olivia Owner', role: 'owner' },
    { email: 'admin@example.test', name: 'Adam Admin', role: 'admin' },
    { email: 'member@example.test', name: 'Mia Member', role: 'member' },
  ]
  const globalAdmin: DevAccount = {
    email: `admin@${domain}`,
    name: 'Platform Admin',
    role: null,
    isGlobalAdmin: true,
  }
  const taken = new Set([...kit, globalAdmin].map(a => a.email.toLowerCase()))
  for (const account of extra) {
    if (account.isGlobalAdmin) {
      throw new Error(
        `devAccounts: ${account.email} is an extra account, never a global admin (the kit seeds one, admin@${domain})`
      )
    }
    if (!account.role) {
      throw new Error(`devAccounts: ${account.email} needs a tenant role (an extra account's role)`)
    }
    if (taken.has(account.email.toLowerCase())) {
      throw new Error(
        `devAccounts: ${account.email} is listed twice: each account needs its own address`
      )
    }
    taken.add(account.email.toLowerCase())
  }
  const accounts: DevAccount[] = [...kit, ...extra.map(account => ({ ...account })), globalAdmin]
  return Object.freeze(accounts)
}

/** What {@link brandDevAccounts} reads of a brand (`src/brand.ts`, `KitBrand`). */
export interface DevAccountsBrand {
  /** The seeded global admin's domain (`admin@<domain>`); the neutral one when absent. */
  readonly devAccountDomain?: string
  /** The app's own seeded accounts, one per role it adds (`APP_ROLES`). */
  readonly devAccountsExtra?: readonly DevAccount[]
}

/**
 * The brand's accounts: `devAccounts(brand.devAccountDomain, brand.devAccountsExtra)`. The ONE call
 * the seed's entry (`scripts/seed.ts`) and the assembly (`createKitUi`) both make, so the accounts
 * the seed creates are the quick logins the sign-in page offers.
 */
export function brandDevAccounts(brand: DevAccountsBrand): readonly DevAccount[] {
  return devAccounts(brand.devAccountDomain ?? NEUTRAL_DEV_ACCOUNT_DOMAIN, brand.devAccountsExtra)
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
