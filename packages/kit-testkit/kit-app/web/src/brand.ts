// The test kit's fixture app: a snapshot of the kit's `apps/web/src/brand.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's brand as plain data: what the kit shows before the deployment's `[vars]` answer, and
 * the domain of the seeded development accounts. The app's own file, written by the rename
 * (`packages/kit-tools/bin/rename.mjs`) and edited by hand after it; nothing else names these values.
 *
 * - `slug` is the app's machine name, the one the rename was given. The server reads it as
 *   `APP_SLUG` (`src/config.ts`) and derives two names from it: the jobs queue it consumes
 *   (`<slug>-jobs`, `-staging` on staging: the names both tomls give it) and the prefix of the API
 *   keys it issues (the slug with `-` as `_`, then `_`). Change it only together with the tomls'
 *   queue names; keys issued before keep their old prefix and still work (a key is checked by
 *   its hash).
 * - `name` is the name the UI shows until `GET /api/health` answers with the deployment's
 *   `APP_NAME` (and if it never does), and the server's default `APP_NAME` and `EMAIL_FROM`. The
 *   tab title is the build's, from `APP_NAME` in `wrangler.toml`.
 * - `tagline` is the one line under the name on the sign-in panel's type layout, until the
 *   deployment's `APP_TAGLINE` answers. Write it in the product's own words.
 * - `devAccountDomain` is the domain of the seeded global admin, `admin@<domain>`: `pnpm seed`
 *   creates that user and the sign-in page's "Global admin" quick-login button signs in as it, both
 *   from `brandDevAccounts(BRAND)` (kit-ui's `components/identity/dev-accounts.ts`). Changing it after a seed leaves the old
 *   user in the database without a button; seed again.
 * - `devAccountsExtra` (optional, absent in the kit) adds an account per role the app declares
 *   (`APP_ROLES`), seeded into the tenant and offered as a quick login after the kit's three:
 *   `devAccountsExtra: [{ email: 'reviewer@example.test', name: 'Rae Reviewer', role: 'reviewer' as const }]`.
 * - `words` is what the kit's screens call an organisation (the tenant), lower case, singular and
 *   plural: `{ organisation: 'practice', organisations: 'practices' }`. The forms a screen
 *   writes are derived from it (`orgWords` in `@rocketflare/kit-contracts/branding`). The server
 *   reads it as `ORG_WORD` and `ORG_WORDS` (`src/config.ts`): its emails and the messages of the
 *   errors it answers say the same word.
 *
 * Plain data, importing nothing: the seed reads it under Node, the UI through `ui/brand/`. The
 * drawings (the mark, the sign-in panel's art) are `ui/brand/`.
 */
export const BRAND = Object.freeze({
  slug: 'rocketflare',
  name: 'Rocketflare',
  tagline: "Your team's work, its knowledge and its agents, in one place.",
  devAccountDomain: 'rocketflare.local',
  words: { organisation: 'organisation', organisations: 'organisations' },
})
