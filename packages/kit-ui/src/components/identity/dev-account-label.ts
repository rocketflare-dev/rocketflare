/**
 * The quick-login button text for a seeded account (`dev-accounts.ts`). Its own file because it
 * reads the role labels: `dev-accounts.ts` is imported by the UI assembly, in the main bundle,
 * and this is needed only by the lazy login page. The labels are the kit's for its four roles
 * (`roleLabel`); no app setting renames a built-in role yet (`docs/ROLES.md`, Known gaps).
 */
import { roleLabel } from '@rocketflare/kit-contracts/org/tenants'
import type { DevAccount } from './dev-accounts'

/** The role's label, or "Global admin". */
export function devAccountLabel(account: DevAccount): string {
  if (account.isGlobalAdmin) return 'Global admin'
  return account.role ? roleLabel(account.role) : account.email
}
