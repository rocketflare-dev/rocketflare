---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/identity/dev-accounts#devAccounts
    change: compatible
  - row: kit-ui/./kit-ui#KitBrand
    change: compatible
  - row: kit-ui/./kit-ui#KitUi
    change: compatible
---

## What changed

A role the app adds (`APP_ROLES`) can have its own seeded development account: `devAccountsExtra` in `src/brand.ts` is seeded into the tenant and offered as a quick login, after the kit's three.

- `devAccounts(domain, extra)` takes the app's accounts as an optional second argument; it throws on an address listed twice and on an extra account with no tenant role or the platform flag.
- `brandDevAccounts(brand)` (beside it) is the one call the seed's entry and `createKitUi` both make: `devAccounts(brand.devAccountDomain, brand.devAccountsExtra)`.
- `KitBrand.devAccountsExtra` (optional): the assembly's `devAccounts` include it.

## How to apply

- Take the kit's `apps/web/scripts/seed.ts` (it now hands the seed `brandDevAccounts(BRAND)`). Where the app edited it, change its `devAccounts:` line to `devAccounts: brandDevAccounts(BRAND)` and import `brandDevAccounts` from `@rocketflare/kit-ui/components/identity/dev-accounts`.
- An app that added an account by editing `packages/kit-ui/src/components/identity/dev-accounts.ts` (or `kit-ui.tsx`): move each account to `devAccountsExtra` in `BRAND` (`apps/web/src/brand.ts`), for example `devAccountsExtra: [{ email: 'reviewer@example.test', name: 'Rae Reviewer', role: 'reviewer' as const }]`, then take the kit's files (`pnpm kit:upgrade --held <path> --resolved --reason "dev accounts moved to devAccountsExtra"` if one was held).
- An app test that compares `kitUi.devAccounts` with `devAccounts(BRAND.devAccountDomain)` compares it with `brandDevAccounts(BRAND)`.

## Conflicts to expect

`packages/kit-ui/src/components/identity/dev-accounts.ts` and `packages/kit-ui/src/kit-ui.tsx` in an app that added an account there: keep the kit's files and move the account to `devAccountsExtra`.

## Verify

- `pnpm seed` lists the extra account (`user  <email>  <role>`), and `/login` in development shows its quick-login button.
- `pnpm gate` passes.
