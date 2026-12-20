# Adapt: the rows that need a person

Walk them in order after the rename has run. `<slug>`, `<snake>` and `<UPPER>` are the names it printed
(`my-app`, `my_app`, `MY_APP`).

Contents: [(a) runtime names](#a-the-runtime-names-done-by-the-script) ·
[(b) the database](#b-the-rls-role-and-the-database-a-decision) ·
[(c) Docker](#c-docker-names-done-by-the-script) · [(d) staging](#d-staging-keeps-its--staging-suffix) ·
[(e) colour](#e-brand-colour-the-persons-choice) · [(f) logo](#f-logo-and-the-sign-in-panel) ·
[(g) plugins](#g-installed-plugins) · [(h) licence](#h-licence-whose-app-this-is)

## (a) The runtime names: done by the script

```bash
grep -n "slug:" apps/web/src/brand.ts
grep -n "bin:\|envPrefix:\|configDir:\|apiKeyPrefix:" apps/cli/src/cli.ts
pnpm test config packages/kit-testkit/checks/config/runtime-names.test.ts
```

Expect `<slug>`; `bin` `<slug>`, `envPrefix` `<UPPER>`, `configDir` `.<slug>`, `apiKeyPrefix` `<snake>_`; a
green test. If the script warned about a CLI name, set it by hand to the value it printed.

## (b) The RLS role and the database: a decision

- **The role stays `rocketflare_app` in every app**: never rename it.
- **The database is a new, empty one.** Run `pnpm dev:db:up && pnpm db:migrate`, and check that
  `DATABASE_URL` in `apps/web/.dev.vars` names `<snake>_dev` on the port it chose, without printing the
  password. An old volume left behind: `docker volume rm <project>_rocketflare-dev-data`, on their yes.
- **Choose the embedding dimension now** if they will not use the default model (`EMBEDDING_DIM`,
  `.claude/skills/rf-adapt/adapting.md` §4): after data exists, changing it is a migration and a re-index.

## (c) Docker names: done by the script

```bash
grep -n "^name:\|container_name\|POSTGRES_\|-dev-data\|pg_isready" apps/web/docker-compose.dev.yml apps/web/docker-compose.test.yml
```

Expect `<slug>` in the container, volume and project names, `POSTGRES_USER: <snake>` (the test owner stays
`test`), `<snake>_dev` and `<snake>_test`. To use another owner or password, change the compose file,
`apps/web/.dev.vars.example`, `.dev.vars` and `.env.test` together; the owner takes no hyphen.

## (d) Staging keeps its `-staging` suffix

```bash
grep -n "^name = \|queue = \|bucket_name = " apps/web/wrangler.toml apps/web/wrangler.staging.toml
pnpm test config
```

Expect `<slug>`, `<slug>-jobs`, `<slug>-agent-run`, `<slug>-files`, and the same with `-staging` in the staging
file. The queue must start `<slug>-jobs`. A failing parity test names the key that drifted.

## (e) Brand colour: the person's choice

**With a signed-off `docs/design/brand.css`**, apply it instead of asking (and leave `--colour` off the
rename):

```bash
pnpm design:docs --apply-brand
pnpm test ui
```

A new font also needs its `@fontsource-variable/*` package in `apps/web/package.json` and an import in
`apps/web/src/ui/main.tsx`. Show `git diff --stat` and the swatches in `docs/design/06-brand.md`.

**Without one**, ask for their colour. A hue is enough: write `@theme { --brand-hue: <n>; }` in
`docs/design/brand.css` and run the same commands. `pnpm design:docs --contrast` names a pair below its floor,
which is a warning in an app.

## (f) Logo and the sign-in panel

Settings, not code: `[vars]` in **both** wrangler tomls (`apps/web/.dev.vars` locally), changeable at any time,
so an unsettled mark never holds up the rename.

```bash
grep -n "APP_TAGLINE\|LOGIN_PANEL_ART\|APP_LOGO_URL\|APP_FAVICON_URL" apps/web/wrangler.toml apps/web/wrangler.staging.toml
```

- **Logo**: their files under `apps/web/src/ui/public/` (`brand/logo.svg`, `brand/favicon.svg`), then
  `APP_LOGO_URL = "/brand/logo.svg"` and `APP_FAVICON_URL = "/brand/favicon.svg"`; or an `https://` URL. It must
  read on a light and a dark ground. Until it is set, the app shows the kit's rocket.
- **The panel** (`LOGIN_PANEL_ART`): as `docs/design/06-brand.md` records, or ask. `rocket` keeps the drawing in
  `apps/web/src/ui/brand/LoginArt.tsx`, which they may replace with imagery they own; `type` shows the name and
  tagline; `none` drops the panel.
- **The tagline** (`APP_TAGLINE`), in their words. Check `apps/web/src/brand.ts` too: the name, the tagline and
  the dev accounts' domain.

## (g) Installed plugins

```bash
pnpm plugin list
grep -rn "@rocketflare/\|rocketflare_" apps/web/src/plugins packages/shared/src/plugins apps/cli/src/plugins 2>/dev/null | grep -v "@rocketflare/kit-\|@rocketflare/plugin-\|@rocketflare/shared\|rocketflare_app" | head
pnpm plugin check
```

Expect an empty grep and a clean check. Fix a name left in a scaffold file by hand, then `pnpm typecheck`. Never
edit `packages/plugin-*` or a barrel for this. After (b)'s new database, run `pnpm db:generate` (it should find
nothing to generate) and `pnpm db:migrate`.

## (h) Licence: whose app this is

```bash
head -3 LICENSE; grep -n '"license"' package.json apps/*/package.json packages/shared/package.json
```

Left alone, the app reads as MIT-licensed in the kit author's name. Take the answer from `design.json` `owner`,
or ask: "Who owns this app, by legal name, and may anyone else use its code?" Recommend all rights reserved.

- **All rights reserved**: `LICENSE` is `Copyright (c) <year> <legal name>. All rights reserved.`, a blank line,
  then `This app includes the Rocketflare starter kit, used under the MIT licence. Its notice is in
  LICENSES/kit-MIT.txt.` Set `"license": "UNLICENSED"` in the root, `apps/*` and `packages/shared`
  `package.json`, never in `packages/kit-*`.
- **An open licence**: its text with their name, the same sentence about the kit, and its SPDX id.

**Never edit or delete `LICENSES/kit-MIT.txt`**: the kit's licence requires the app to keep it.
