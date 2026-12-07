# Adapt — the rows that need a person

`packages/kit-tools/bin/rename.mjs` prints these as "Careful rows (a)–(f)" and fixes what is mechanical. Walk
them in order after the rename has run, then (g) — which the script does not print — when this app
has a plugin installed. Paths are repository-relative; `<slug>` / `<snake>` /
`<UPPER>` are the names the script printed on its first line (`my-app` / `my_app` / `MY_APP`).

---

## (a) The runtime names — done by the script

**What to check.** The app's runtime names come from two places. `slug` in `apps/web/src/brand.ts`
is the server's `APP_SLUG`: the jobs queue it consumes is `<slug>-jobs` and the API keys it issues
start `<snake>_` (the stored handle is that prefix and 8 more). The CLI's names are the `NAMES`
literal in `apps/cli/src/cli.ts`: `bin` `<slug>` (also the `package.json` `bin` key), `envPrefix`
`<UPPER>`, `configDir` `.<slug>`, `apiKeyPrefix` `<snake>_` (a key shows that prefix and 4 more).

**How to check.**
```
grep -n "slug:" apps/web/src/brand.ts
grep -n "bin:\|envPrefix:\|configDir:\|apiKeyPrefix:" apps/cli/src/cli.ts
pnpm web test:config tests/config/runtime-names.test.ts
```
Expect the values above and a green test (it also checks both tomls' queue names against the slug).

**What to change.** Nothing if the values match. If the script warned about a CLI name, set it by
hand to the value it printed. Existing keys keep working: a key is verified by its hash, never by
its prefix.

## (b) The RLS role and the database — a decision, not a find/replace

**What to check.** The RLS role keeps the kit's name in every app: `rocketflare_app`, in every
policy of `apps/web/migrations/*.sql` and in `APP_ROLE` (`packages/kit-core/src/db/internal/rls.ts`,
a kit package the rename never touches). The dev database's container and volume move to the
app's name. `EMBEDDING_DIM` (`packages/kit-contracts/src/ai/config.ts`,
1024) is a column type in the same migrations — a different embedding model with another width
must be chosen now, not after data exists (`docs/ADAPTING.md` §3).

**How to check.**
```
docker ps --format '{{.Names}}' | grep -- -postgres
docker volume ls --format '{{.Name}}' | grep -- -dev-data
grep -n "APP_ROLE" packages/kit-core/src/db/internal/rls.ts
grep -c "rocketflare_app" apps/web/migrations/0000_*.sql
```
Expect: no container or volume with the OLD kit name (only `<slug>-dev-postgres` /
`<slug>-dev-data` once you have run `pnpm dev:db:up`); `APP_ROLE = 'rocketflare_app'`; a non-zero
count.

**What to change.** If the old container/volume exists, remove them — the renamed compose file
cannot: `docker rm -f <old>-dev-postgres && docker volume rm <old>-dev-data` (same for
`-test-postgres`). Then `pnpm dev:db:up && pnpm db:migrate` builds a fresh database under the new
names. Also `apps/web/.dev.vars` — the script renames its `DATABASE_URL` when the file exists;
confirm it reads `postgresql://<snake>:<snake>_pass@localhost:5432/<snake>_dev`. Decide the
embedding dimension now if you will not use the default `@cf/baai/bge-m3`.

## (c) Docker names — done by the script, confirm once

**What to check.** `container_name` and the volume in `apps/web/docker-compose.dev.yml` and
`docker-compose.test.yml` are pinned names; two checkouts of the same kit on one machine collide
on them. The Postgres owner is `<snake>` (never `<slug>` — `db-roles.ts` refuses a hyphenated
identifier), the databases `<snake>_dev` / `<snake>_test`.

**How to check.**
```
grep -n "^name:\|container_name\|POSTGRES_\|-dev-data\|pg_isready" apps/web/docker-compose.dev.yml apps/web/docker-compose.test.yml
```
Expect `<slug>-dev-postgres`, `<slug>-test-postgres`, `<slug>-dev-data`, `name: <slug>-test` (the test
file's Compose project), `POSTGRES_USER: <snake>`,
`POSTGRES_DB: <snake>_dev` / `<snake>_test`, and `pg_isready -U <snake> -d <snake>_dev`.

**What to change.** Nothing, normally. If you want a different owner or password, change the
compose file, `apps/web/.dev.vars.example`, `.dev.vars` and `.env.test` together.

## (d) Staging keeps its `-staging` suffix — the parity test proves it

**What to check.** Workflow, queue and R2 names are unique per Cloudflare account. Staging must
be `<slug>-staging`, `<slug>-jobs-staging`, `<slug>-agent-run-staging`, `<slug>-files-staging` in
`apps/web/wrangler.staging.toml`; production the same names without the suffix in
`apps/web/wrangler.toml`. The queue names must start `<slug>-jobs` — the consumer matches the queue
by that prefix, built from `APP_SLUG` (`src/brand.ts` `slug`).

**How to check.**
```
grep -n "^name = \|queue = \|bucket_name = \|^name = \"" apps/web/wrangler.toml apps/web/wrangler.staging.toml
grep -n "slug:" apps/web/src/brand.ts
pnpm web test:config
```
Expect the names above and a green `tests/config/wrangler-parity.test.ts`.

**What to change.** Nothing unless the test fails; it names the key that drifted. Cloudflare
resources are created later (`SETUP.md` Part 3), with these names.

## (e) Brand colour — the user's choice

**What to check.** The palette is `oklch()` on one hue (the kit's default, ember, is 35) in
`apps/web/src/shared/theme-tokens.css` and the two `[data-theme]` blocks of
`apps/web/src/ui/theme.css`. With `--colour <#hex|hue>`, the script turned every one of those
literals to the colour's hue, keeping each lightness and chroma (which is what keeps contrast),
and set `<meta name="theme-color">` in `apps/web/src/ui/index.html` to the new light primary. The
flare (the logo's gold, in the sign-in drawing) and the state colours keep their own hue. It takes
only the HUE: an exact primary of the user's own lightness is a brand.css job. Without `--colour`,
the kit's ember (a warm rust at low chroma) is still there. The header comment block of `theme.css`
("REBRANDING — change these and nothing else") lists every knob.

**How to check.**
```
grep -n "color-primary\|rail-surface\|series-1\|flare" apps/web/src/shared/theme-tokens.css apps/web/src/ui/theme.css
pnpm web test:ui
```
Expect the new hue as each literal's third number (the flare unchanged), and
`tests/ui/contrast.test.ts` green (WCAG AA: text 4.5:1, controls, focus ring and chart series 3:1).

**From the design.** If `docs/design/brand.css` exists (the `rf-design` style step, signed off),
apply it instead of asking: `pnpm design:docs --apply-brand` writes each property into whichever of
`theme-tokens.css` and `theme.css` defines it (a `--brand-hue` turns the whole palette first), plus
`<meta name="theme-color">`. A brand.css that names a new font also needs its
`@fontsource-variable/*` package added to `apps/web/package.json` and imported in
`apps/web/src/ui/main.tsx`. Then run `pnpm web test:ui`. Show the user `git diff --stat` and the
swatches from `docs/design/06-brand.md`. Skip `--colour` on the rename in that case, because the
brand already sets the hue.

**What to change.** Ask the user for their colour. The simplest answer is a hue: the rename has
already run, so write `@theme { --brand-hue: <n>; }` in `docs/design/brand.css` and run
`pnpm design:docs --apply-brand`. Re-run `pnpm web test:ui` after
every change; a failing contrast test names the token and the ratio.

## (f) Logo and the sign-in panel — report only

These are settings, not code: `[vars]` in `apps/web/wrangler.toml` and `wrangler.staging.toml`
(`.dev.vars` locally). They can change after the rename, per deployment, without a rebuild, so an
unsettled name or mark is no reason to postpone the rename.

**What to check.** The app still shows the kit's rocket until `APP_LOGO_URL` and `APP_FAVICON_URL`
are set. The script never sets them.

Beside them, the sign-in page's right-hand panel:
- **the image:** `LOGIN_PANEL_ART` — `rocket` is `apps/web/src/ui/brand/LoginArt.tsx` (the app's
  own file, like the mark beside it, `BrandMark.tsx`), the kit's rocket as tonal linework. It takes its colours from the rail and flare tokens, so it
  already wears the new hue, but it is still the kit's picture; `type` shows the name and tagline;
  `none` drops the panel and centres the form;
- **the tagline:** `APP_TAGLINE`. The rename set it in both tomls from
  `docs/design/design.json` `app.tagline` when the design has one (the report says which);
  otherwise it is still the kit's neutral line. The rename also wrote `apps/web/src/brand.ts`
  (the name and tagline the UI shows before the deployment's answer arrives, and the dev
  accounts' domain, `admin@<--domain>`): check it reads as the app.

**How to check.**
```
grep -n "APP_TAGLINE\|LOGIN_PANEL_ART\|APP_LOGO_URL\|APP_FAVICON_URL" apps/web/wrangler.toml apps/web/wrangler.staging.toml
curl -s http://localhost:3000/api/health
```
Open http://localhost:3000 once the app runs: the mark in the header and the browser tab, then sign
out to see the sign-in panel.

**What to change.** For the logo, put the user's files under `apps/web/src/ui/public/` (for
example `brand/logo.svg` and `brand/favicon.svg`) and set `APP_LOGO_URL = "/brand/logo.svg"` and
`APP_FAVICON_URL = "/brand/favicon.svg"` in both tomls, or point them at an `https://` URL. The
logo is shown as one image in both themes, so it must read on a light and a dark ground. For the
panel, do what `docs/design/06-brand.md` recorded, or ask: keep the rocket in their colours,
replace the SVG in `apps/web/src/ui/brand/LoginArt.tsx` with imagery they own (colours from
`currentColor` and the `.login-art*` rules at the end of `apps/web/src/ui/index.css`, so it follows
the theme), set `LOGIN_PANEL_ART = "type"` for the name
and tagline alone, or `LOGIN_PANEL_ART = "none"` for no panel — the choice for an app with no
artwork of its own. Write `APP_TAGLINE` in their words if the rename did not. Locally the same
names go in `apps/web/.dev.vars`.

## (g) Installed plugins — translated on the way in, and again on the way forward

**What to check.** A plugin is a git repository copied into this app, and it is written in the
**kit's** vocabulary — the kit's own name in package names, strings and comments. The kit
packages' scope (`@rocketflare/kit-*`), the contracts package they import (`@rocketflare/shared`)
and the RLS role (`rocketflare_app`) are the kit's names in every app and stay as they are. `packages/kit-tools/bin/rename.mjs` walks every tracked file, so a plugin's three directories are
renamed exactly like core code; the dry-run table shows them as ordinary file rows under
`apps/web/src/plugins/<id>/`, not as a group of their own. What matters here is that it actually
reached them, because a missed import is a `typecheck` failure with a confusing message
(`Cannot find module '@rocketflare/web/...'`) rather than an obvious rename bug.

The same is true **later**: `pnpm plugin add` and `pnpm plugin upgrade` run the identical
`applyReplacements()` translation on every file they copy in, reading the token map back out of
`.rocketflare.json`'s `app` block. So a plugin installed after the rename arrives already in this
app's names, and you never translate one by hand.

**How to check.**
```
pnpm plugin list
grep -rn "@rocketflare/\|rocketflare_" apps/web/src/plugins packages/shared/src/plugins apps/cli/src/plugins 2>/dev/null | grep -v "@rocketflare/kit-\|@rocketflare/shared\|rocketflare_app" | head
pnpm plugin check
```
Expect: `No plugins installed.` (then there is nothing to do here), or one line per plugin and an
**empty** grep — every app token translated — and `✔ n plugin(s) check out`.

**What to change.** Nothing, normally. A surviving `@rocketflare/…` import means the rename could
not see that file: fix it by hand, then `pnpm typecheck`. Never edit the six barrels
(`apps/web/src/plugins/{server,ui,schema,worker-exports}.ts`,
`packages/shared/src/plugins/index.ts`, `apps/cli/src/plugins/index.ts`) to make something pass — `pnpm plugin` writes those lines, and
`check` comparing them to the tree is what proves the install is real. If `check` reports a missing
migration for a plugin's tables, that is (b)'s fresh database, not a rename problem: `pnpm
db:generate --name plugin-<id>-<version>` then `pnpm db:migrate`.

## (h) Licence — whose app this is

**What to check.** The root `LICENSE` is still the kit's MIT notice, and every `package.json` says
`"license": "MIT"`. Left alone, the app's own code reads as MIT-licensed, with copyright in the kit
author's name. `LICENSES/kit-MIT.txt` holds the kit's notice, which the MIT licence requires the
app to keep.

**How to check.**
```
head -3 LICENSE; grep -n '"license"' package.json apps/*/package.json packages/shared/package.json
cat docs/design/design.json 2>/dev/null | grep -A2 '"owner"'
```

**What to change.** Take the owner and licence from `design.json` `owner`, or ask: "Who owns this
app, by legal name, and may anyone else use its code?" Recommend all rights reserved.
- **All rights reserved:** write `LICENSE` as
  `Copyright (c) <year> <legal name>. All rights reserved.`, then a blank line, then
  `This app includes the Rocketflare starter kit, used under the MIT licence. Its notice is in
  LICENSES/kit-MIT.txt.`. Set `"license"` to `"UNLICENSED"` (npm's word for "not licensed to
  others") in the root, `apps/*` and `packages/shared` `package.json` files. Leave the
  `packages/kit-*` ones as they are: they are the kit's, and an edit there is one more file
  `pnpm kit:verify` lists and every upgrade has to merge.
- **An open licence:** write that licence's text with their name, add the same sentence about the
  kit, and set `"license"` to its SPDX id.

Never edit or delete `LICENSES/kit-MIT.txt`. `kit:upgrade` never replaces a file the app changed
or added, so both stay as written.

---

When all of them (seven, or eight with a plugin installed) are done: `pnpm gate`, commit, then update `docs/ADAPTING.md` §1 (or delete the table) so the next reader
knows the rename happened.
