/**
 * The app's brand as plain data: what the kit shows before the deployment's `[vars]` answer, and
 * the domain of the seeded development accounts. The app's own file, written by the rename
 * (`scripts/rename.mjs`) and edited by hand after it; nothing else names these values.
 *
 * - `name` is the name the UI shows until `GET /api/health` answers with the deployment's
 *   `APP_NAME` (and if it never does). The tab title is the build's, from `APP_NAME` in
 *   `wrangler.toml`.
 * - `tagline` is the one line under the name on the sign-in panel's type layout, until the
 *   deployment's `APP_TAGLINE` answers. Write it in the product's own words.
 * - `devAccountDomain` is the domain of the seeded global admin, `admin@<domain>`: `pnpm seed`
 *   creates that user and the sign-in page's "Global admin" quick-login button signs in as it, both
 *   from `devAccounts(domain)` (`ui/lib/dev-accounts.ts`). Changing it after a seed leaves the old
 *   user in the database without a button; seed again.
 *
 * Plain data, importing nothing: the seed reads it under Node, the UI through `ui/brand/`. The
 * drawings (the mark, the sign-in panel's art) are `ui/brand/`.
 */
export const BRAND = Object.freeze({
  name: 'Rocketflare',
  tagline: "Your team's work, its knowledge and its agents, in one place.",
  devAccountDomain: 'rocketflare.local',
})
