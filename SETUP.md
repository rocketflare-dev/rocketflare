# SETUP — step-by-step walkthrough

Everything needed to take this kit from a fresh copy to a configured, deployed app. Work through
the parts in order; **every step ends with a verification line — do not move on until it passes.**

**This file is instructions, not design.** What the kit does and why is in
[`docs/CONCEPTS.md`](docs/CONCEPTS.md); the Cloudflare topology is in [`docs/DEPLOY.md`](docs/DEPLOY.md);
code conventions are in `.claude/rules/`. If this is a freshly copied kit, do
[`docs/ADAPTING.md`](docs/ADAPTING.md) §1 (renames) before Part 1.

**Where commands run.** The repo is a pnpm workspace (`apps/web`, `apps/cli`, `packages/shared`).
**Every command below runs from the repository root** unless it says otherwise: the root
`package.json` delegates to the packages (`pnpm dev` → web, `pnpm cli …` → the CLI via `tsx`,
`pnpm web <script>` → any `apps/web` script). `wrangler` and `cfld` are devDependencies of
`apps/web`, so they are run as `pnpm web exec wrangler …` (shorthand for
`pnpm --filter @rocketflare/web exec wrangler …`) — `pnpm exec wrangler` at the root does not exist.

Legend: `[ready]` works out of the box · `[config]` needs your configuration

**Fix missing prerequisites proactively rather than reporting them.** If Node is missing or too
old, install 26 (`nvm install` reads `.nvmrc`, or `fnm use`, or the system package manager). If
pnpm is missing, `npm i -g pnpm@<the packageManager version>` from that Node (Node 26 ships no
corepack; where one exists, `corepack enable` also works). If
Docker is unavailable on macOS, `brew install colima docker && colima start`; on Linux install Docker
Engine and add your user to the `docker` group. Confirm the tool works, then carry on.

**Windows (WSL2) — before you start.** Three things stop a fresh Windows PC before the bootstrap
can run, and `bash packages/kit-tools/bin/bootstrap.sh` names each one (`packages/kit-tools/src/setup/prereqs.sh`):
1. **A normal Ubuntu user.** A distro with only `root` is refused (correctly). In it:
   `adduser <name> && usermod -aG sudo <name>`; then from Windows PowerShell
   `wsl -d <distro> -u <name>` (`wsl --manage <distro> --set-default-user <name>` makes it the
   default). Clone the kit into the Linux home (`~`), not under `/mnt/c`.
2. **Docker Desktop's WSL integration.** Settings → Resources → WSL integration → turn on the
   distro → Apply, then **quit Docker Desktop and start it again** — restarting the distro is not
   enough. `docker version` inside the distro must answer.
3. **Node 26 through a version manager.** The bootstrap installs Node only through nvm or fnm
   that is already there: `curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash`,
   open a new shell, `nvm install 26`.
WSL appends Windows' PATH to the distro's, so `corepack`, `pnpm` or `node` may resolve to a
Windows copy under `/mnt/c` (a CRLF script: `/bin/sh^M: bad interpreter`). The bootstrap ignores any
of them on a Windows drive and installs pnpm with the active Node's own `npm`.

---

## Part 1 — First run (local) `[ready]`

> **The short way.** `bash packages/kit-tools/bin/bootstrap.sh` (or `/rf-setup` in Claude Code; `pnpm bootstrap` once
> Node and pnpm exist) does 1.1–1.7 in one go — ten steps, one `✔ n/10 <name> <what it verified>`
> line each, a `✖` line plus a `fix:` hint on the first failure — and ends with the browser open at
> `http://localhost:3000/login?as=owner@example.test`. macOS or Linux (Windows: WSL2). Re-runnable on
> a half-done machine: it inspects before it acts and never overwrites a value you wrote. Flags:
> `--offline` (no Cloudflare account: `DEV_WORKERS_AI=off` in `.dev.vars`, the local Worker
> runs without Workers AI and no tracked file changes, §1.6), `--online` (turn it back on),
> `--no-demo` (plain `pnpm seed`), `--no-plugins` (do not install `defaultPlugins`,
> §1.4b), `--no-dev` (stop after step 8 and print what to run next), `--no-open`,
> `--as <email>`, `--yes`, `--verbose`, `--db-url <url>` (an existing Postgres instead of Docker,
> §1.4); `--check` is `pnpm preflight`. `--offline` never runs `wrangler whoami`, so step 8 makes
> no network call.
> **A caller that did part of the work itself** (a coding sandbox): `--no-install` skips step 2 (it
> still checks `wrangler` is installed); `ROCKETFLARE_BOOTSTRAP_SKIP=<steps>` leaves out any of
> `toolchain,install,secrets,database,migrate,plugins,seed,cloudflare` (each line then reads
> `skipped (ROCKETFLARE_BOOTSTRAP_SKIP)`; an unknown name is exit `2`; a skipped `cloudflare`
> leaves both tomls untouched); `ROCKETFLARE_ALLOW_ROOT=1` lets it run as root. None is for a
> person's own machine.
> Exit codes: `0` ok · `1` a step failed · `2` usage · `3` prerequisite missing · `4` port/container
> held by another checkout · `5` Cloudflare login required
> (`node packages/kit-tools/bin/bootstrap.mjs --help`).
> The numbered steps below are what it runs — for doing it by hand, or for debugging one step.

### 1.1 Toolchain
```bash
node -v            # v26.x — from .nvmrc
corepack enable && pnpm -v   # 10.x — from package.json packageManager
docker info >/dev/null && echo docker-ok
```
Verify: three lines — `v26.*`, `10.*`, `docker-ok`. `pnpm preflight` is the same check as one
read-only command (toolchain, `.dev.vars`, Postgres, Cloudflare login, `pnpm dev:status`; exit 3
when anything is missing) — `bash packages/kit-tools/bin/bootstrap.sh` installs Node through an fnm/nvm that is
already present and pnpm through corepack, and never pipes a URL into a shell.

### 1.2 Dependencies
```bash
pnpm install
```
Verify: exits 0; `ls apps/web/node_modules/.bin/wrangler` exists and `pnpm web exec wrangler --version`
prints a version. `packages/shared` is linked into both apps as TypeScript source — there is nothing
to build for it. (`ls node_modules/.bin` at the root shows only `biome`, `tsc`, `tsx`: that is
expected.)

### 1.3 Local secrets
```bash
cp apps/web/.dev.vars.example apps/web/.dev.vars
openssl rand -hex 32   # → OAUTH_ENCRYPTION_KEY in apps/web/.dev.vars
```
The only secret `.dev.vars` needs is `OAUTH_ENCRYPTION_KEY` (≥ 32 characters); the bootstrap
generates it (`3/9 secrets`), by hand it is the `openssl` line above.
Verify: `grep -c '^[A-Z_]*=.\+' apps/web/.dev.vars` is at least 2 (`DATABASE_URL` and
`OAUTH_ENCRYPTION_KEY` are set). Leave every optional key blank for now — each
feature degrades gracefully (Part 2). `.dev.vars` is git-ignored; never paste other environments'
credentials into it, not even as comments.

### 1.4 Database
```bash
pnpm dev:db:up        # pgvector/pgvector:pg17, first free port from :5432 (packages/kit-tools/bin/dev-db.mjs)
pnpm dev:db:up --port 5682  # or DEV_DB_PORT=5682: that port, or a clear refusal naming who holds it
pnpm dev:db:status    # every dev database on this machine, and which one is this checkout's
pnpm web db:check     # packages/kit-tools/bin/test-db-connection.ts
pnpm db:migrate       # db-roles --phase=role → migrations → db-roles --phase=grants
```
Verify: `db:up` prints the port it chose; `db:check` prints the server version; `db:migrate` ends
with the applied migration count and no `role "rocketflare_app" does not exist` error.

After a schema change, `pnpm db:generate` writes the migration and then applies every migration to
a scratch database it creates beside this one and drops: `✔ scratch check` means the new SQL
applies to an empty database; a `✖` names the statement Postgres refused, in the file not yet
applied anywhere — fix it by hand (`.claude/rules/kit/database.md`), then `pnpm db:generate --check`.
A non-local `DATABASE_URL` skips the check with a note.

**The port is chosen, not fixed.** `dev:db:up` runs `packages/kit-tools/bin/dev-db.mjs`, which gives this
checkout its own compose project, container and port: it keeps the port already in `DATABASE_URL`
whenever that is still free or still this checkout's. A port somebody CHOSE — `--port <n>`,
`DEV_DB_PORT=<n>`, or a `.dev.vars` port other than the example's `5432` — is never moved: when
another container or program holds it, `up` stops and names the holder. Only a fresh checkout
still on `5432` moves, to the next free port from 5432 (skipping 5433, the test database), says
who held it, and writes the new port back to `apps/web/.dev.vars`. A port counts as held when any
running container publishes it, or when a bind or connect test on it fails. So a SECOND
checkout on the same machine starts its own database instead of failing on a taken port or quietly
attaching to the first one's container — and a re-run never moves a database that is working.
Everything downstream reads that one value: `db:migrate`, `seed` and `drizzle-kit` through dotenv,
and the dev Worker from `.dev.vars` too (a copy whose toml has a `[[hyperdrive]]` block also gets it
through `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`, which `pnpm dev` sets).
`pnpm dev:db:down` stops this checkout's database and never another's.

**The local driver is `postgres`, whatever you deploy.** The tomls' `DATABASE_DRIVER` is the
DEPLOYED driver (`neon` in a fresh copy, D35); `.dev.vars` overrides it locally, and the bootstrap
writes `DATABASE_DRIVER=postgres` there — postgres.js over TCP to the compose database, nothing else
running. To run the deployed Neon driver against the same local database, `pnpm dev:db:up --neon`
also starts a Neon proxy in front of it (per-checkout port from :4444, never the test proxy's port, read
from `apps/web/docker-compose.test.yml`) and writes
`DATABASE_DRIVER=neon` + `NEON_LOCAL_PROXY`; `pnpm dev:db:up --postgres` switches back and stops the
proxy. `pnpm bootstrap --driver neon|postgres` sets the same thing. Verify: `pnpm web db:check` prints
`Connected to … (neon driver)` or `(postgres driver)`.

Why three steps: a policy's `TO rocketflare_app` needs the role
before migrations; the `REVOKE`s need the tables after. With `APP_DATABASE_URL` unset the role is
created `NOLOGIN` and RLS stays inert ([`docs/RLS.md`](docs/RLS.md)).

**No Docker: use an existing database.** Where Docker is not available (a coding sandbox with a
Neon branch, a shared dev server), point the bootstrap at the database you already have:
```bash
bash packages/kit-tools/bin/bootstrap.sh --no-dev --db-url "postgresql://user:pass@ep-x.neon.tech/neondb?sslmode=require"
```
It still runs ten steps. `1/10 toolchain` skips the Docker checks, and `3/10 secrets` writes the URL
to `DATABASE_URL` in `apps/web/.dev.vars` — and, for a `*.neon.tech` URL, `DATABASE_DRIVER=neon`,
which reaches Neon over HTTPS and WebSocket only (what a sandbox with no TCP out allows); any other
URL gets `postgres`, and `--driver` overrides either. `4/10 database` doesn't start a container; it waits for
`db:check` to answer (`external <host>/<db> · Connected to …`). `7/10 seed` runs with
`SEED_ALLOW_REMOTE=1`, because the seed refuses a non-local host otherwise. The seed always prints
`seeding <host>/<db>`, never the credentials. The database needs the pgvector extension available
(Neon has it). Afterwards `pnpm dev` uses that URL unchanged, `pnpm dev:db:up` reports there is
nothing to start, and `pnpm preflight` skips its Docker checks while `DATABASE_URL` points off this
machine. `--db-url` can't be combined with `--check`. A loopback URL (`localhost`, `127.0.0.1`)
still counts as this checkout's Docker database to `pnpm preflight` and `dev:db:*`. The URL, password
included, lands in your shell history.

### 1.4b Plugins `[ready]`
```bash
pnpm plugin list                  # what is installed (id, version, repo, when)
pnpm plugin list --available      # what could be: every published plugin, read live
pnpm plugin check                 # audit them: exit 1 with one line per failure
```
A **plugin** is a git repository copied into this app — never an npm package — that contributes
contracts, schema, routes, jobs, agents, UI and CLI commands through six barrel files
(`docs/CONCEPTS.md` §16), importing the host only through the declared entries
(`docs/plugin-api.md`) and receiving everything else as injected context. `.rocketflare.json`'s `defaultPlugins` lists the ones a fresh clone should
have; the bootstrap's `6/10 plugins` step installs each one that is not already there with
`pnpm plugin add <repo> --apply`, then generates and applies its migration:

> In the kit itself (`app: null` in `.rocketflare.json`) the step records each install in the
> git-ignored `.rocketflare.local.json` sidecar rather than the committed manifest, so a fresh clone
> of the kit never commits a plugin's surface — the installed FILES are not ignored, though, so do not
> `git add -A` them into the kit. In an app (`app` set) the surface goes into `.rocketflare.json`.

```bash
pnpm plugin add <id|repo|path>[@ref]       # prints the plan and stops (a bare id: the published catalogue)
pnpm plugin add <id|repo|path>[@ref] --apply  # copies, writes the barrel lines, records the surface
pnpm db:generate --name plugin-<id>-<version> && pnpm db:migrate   # the HOST's migration, always
```

**It runs before the seed on purpose**: a plugin can contribute demo data, so installing one after
`pnpm seed` leaves the demo workspace missing exactly the rows it exists to show. `pnpm bootstrap
--no-plugins` skips the step; an id already installed is skipped anyway, so a re-run is safe.

Verify: `pnpm plugin list` shows a line per plugin (the kit ships the vendored `example-feature`),
and `pnpm plugin check` prints `✔ n plugin(s) check out` and exits 0. `defaultPlugins` is `[]` in
the kit today, so the bootstrap step reports `no defaultPlugins declared — nothing to install`.

A plugin ships **no migration and no toml edit**: the host runs `pnpm db:generate`, and a binding,
cron or `[vars]` key it declares is written into both tomls by `pnpm provision cloudflare <env>`
(Part 3). `/rf-plugin` drives all of it and always shows the plan before anything is written.

### 1.5 Seed
```bash
pnpm seed             # idempotent: demo tenant, owner/admin/member users, one API key
pnpm seed --demo      # the same, plus a populated workspace (what the bootstrap runs; or SEED_DEMO=1)
pnpm seed --feature hotel                 # + a per-organisation override: on for the seeded tenant
pnpm seed --feature hotel=off@other-org   # off for the tenant with that slug (repeatable)
```
`pnpm seed` creates the tenant `Acme` (`acme`), `owner@` / `admin@` / `member@example.test`, a
pending invitation for `invited@example.test`, the global admin `admin@rocketflare.local` and one API
key. The accounts are `devAccounts(domain)` in `packages/kit-ui/src/components/identity/dev-accounts.ts`, over the
app's `devAccountDomain` in `apps/web/src/brand.ts` (the global admin is `admin@<that domain>`) —
the same list the login page's **Dev quick login** buttons read, so an app edits its accounts there
once. The API key
starts with the app's prefix, `<snake slug>_` from `slug` in the same file (`rocketflare_` in the
kit), and prints on a line labelled `api key:` and the invite link as a `local demo link`: both are values
for this machine's database only, safe to discard. Each installed plugin's `hooks.seed` runs on
every `pnpm seed` (its reference data, and the per-organisation flag that shows it); `--feature
<key>[=on|off][@<tenant-slug>]` writes the same override `/admin/feature-flags` does, after the
plugins and the demo, so it has the last word. `--demo` additionally fills that workspace with a logistics company in use (the tenant is
renamed `Acme Logistics` in `multi` mode) — more members, two
sibling tenants, two weeks of activity, conversations, an indexed knowledge base, finished agent
runs (`summarize-text`, `research-topic`), an AI usage ledger and rebuilt fact tables — so every
page has something to show. Every demo row has a fixed id and is inserted `onConflictDoNothing`, so
re-running adds nothing; the chunk vectors are deterministic stand-ins (`embeddingModel:
'seed:deterministic'`), so a seeded passage is found by the lexical half of the hybrid search, not
the dense half. Local database only — it is a `tsx` script over `DATABASE_URL`.
Verify: the output lists the seeded emails and prints the `api key:` line **once** (on the first run only;
later runs say it already exists); with `--demo` it ends with a "Workspace `acme` now holds" table.
`pnpm db:studio` shows the rows.

### 1.6 Run it
```bash
pnpm dev              # apps/web: vite :3000 with the Worker inside it (strict port; a preflight
                      # clears this repo's leftovers and names any other port holder)
# pnpm dev:stop       # kill this repo's dev tree (parent first, loops until quiet)
# pnpm dev:status     # what is running here + who holds :3000
```

> **Port taken?** (a Cloudflare Sandbox holds :3000, or another app does.) Set `DEV_PORT` — in the
> shell or in `apps/web/.dev.vars` (the shell wins; unset = 3000) — and change `APP_URL` in
> `.dev.vars` to the same port, because the Worker builds its OAuth redirects, magic links and
> CORS/CSRF allow-list from it. `DEV_UI_PORT` is still read as an alias for one release;
> `DEV_API_PORT` is retired and ignored (there is no second server). `DEV_ALLOWED_HOSTS=a.example,b.example`
> lets Vite answer for extra hostnames (a sandbox preview URL). `pnpm dev`, Vite, the bootstrap and
> the seed all read these through `packages/kit-tools/src/setup/dev-ports.mjs`. Substitute your port
> for 3000 everywhere below; the CLI's default server stays :3000, so pass
> `--server http://localhost:<DEV_PORT>`. `pnpm dev:tunnel` still targets :3000 (cfld reads
> `apps/web/package.json`'s `cfld.port`).

> **This machine only.** `pnpm dev` listens on `127.0.0.1`: in development `POST /auth/dev-login`
> signs in any email address with no password (below), so nothing else on your network can reach
> it. To open it to another device (a phone on the same Wi-Fi, a sandbox preview that connects
> from outside the container), set `DEV_HOST=true` (every interface) or an address, in the shell
> or in `apps/web/.dev.vars`. The ready banner then says the server is on the network and lists
> Vite's `Network:` addresses; anyone who reaches one can sign in as anyone, so use dummy data and
> unset it when done. Whatever the host, the dev server never serves `.env*`, `.dev.vars*` or
> `.provision.env*` (`server.fs.deny` in `apps/web/vite.config.ts`).

> **Cloudflare login and the AI binding.** The dev Worker runs everything locally EXCEPT the Workers AI
> binding (`[ai]` in `apps/web/wrangler.toml`), which always calls Cloudflare — so the first `pnpm dev`
> on a machine that has never run `pnpm web exec wrangler login` will ask you to log in (a free account
> is enough). To stay fully offline, set `DEV_WORKERS_AI=off` in `apps/web/.dev.vars` (or the
> shell): `pnpm bootstrap --offline` writes it and `pnpm bootstrap --online` sets it back to `on`.
> `pnpm dev` then starts the Worker without `[ai]` and without a remote-bindings session (the Vite
> plugin's config customizer, `packages/kit-tools/src/setup/dev-ai.mjs`); the tracked tomls and
> `worker-configuration.d.ts` never change, so there is nothing to keep out of a commit. Chat then
> needs a key or a tenant provider (§2.5) and embeddings resolve to `EMBEDDINGS_API_KEY` or report
> "not configured". Do not comment the `[ai]` block out for this (an older bootstrap did): any
> `pnpm bootstrap` run puts it back in both tomls and moves the choice to `.dev.vars`.

> **Query devtools.** The TanStack Query devtools are off in development unless
> `VITE_QUERY_DEVTOOLS=on` is in `apps/web/.env.local` (Vite reads it; restart `pnpm dev`). A
> production build never holds them.

Verify: `pnpm dev` prints one ready URL; `curl -s localhost:3000/api/health` returns `{"status":"ok",…}`;
http://localhost:3000 renders the shell. Sign in: enter the seeded owner email, copy the magic-link
URL from the **`pnpm dev` console** (no email sender configured → links are logged, not sent), open it,
press **Sign in** on the confirm page, land on Home. Shortcut (dev only): `http://localhost:3000/login?as=owner@example.test` signs in
through `/auth/dev-login` on load — honoured only when the server reports `devLogin`
(`APP_ENV=development`). The page's shortcut acts only for the seeded accounts, but the
endpoint itself has no such list: in development, `POST /auth/dev-login` signs in ANY email
address, with no password or link, and creates the user if it does not exist. It answers 404
everywhere `APP_ENV` is not `development`.

**Analytics check** (still in 1.6 — with `pnpm dev` running). Analytics is an opt-in PLUGIN
(`docs/CONCEPTS.md` §8, §16) that the bootstrap does not install, so this applies only once you
have added it (§2.7):
```bash
pnpm cli analytics check-facts       # fact-table freshness; exits 1 when any table is stale
pnpm cli analytics refresh-facts     # enqueue a rebuild for this organisation
```
Verify: `check-facts` prints `analytics_tenant_activity_daily_facts … fresh` and exits 0.
`refresh-facts` returns a job id, and the `pnpm dev` terminal logs the consumer running it
(the dev Worker runs the queue consumer in-process). The `15 * * * *` cron is still the normal,
cross-tenant path and the dev server never fires it by itself, so a laptop database goes stale two
hours after its last rebuild until you run one of the above or
`curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=15+*+*+*+*"`. Then, signed in, open
**Analytics** in the nav: the seeded **Organisation Overview** page renders with live member and
activity numbers. By hand, `curl -b <cookie> localhost:3000/api/analytics/pages` lists one page with
`templateKey: "tenant-overview"`, and an unauthenticated `curl -i localhost:3000/cubejs-api/v1/meta`
is a JSON 401, never HTML. `GET /api/analytics/facts/status` (owner/admin) shows the same freshness
as the CLI.

**Without the plugin there is no analytics at all** — no nav item, no `/api/analytics`, no
`/cubejs-api`, no `/mcp`, and no drizzle-cube in either bundle. That is the kit's bare shape, and
`/rf-plugin add analytics` (by hand: §2.7) is how you add it.

> **Cookie note.** Deployed, the session cookie is `__Host-session`: `Secure`, `Path=/`, no `Domain`.
> Locally, on an `http://` `APP_URL`, it is `dev-session-<port>` (`dev-session-3000`) and not
> `Secure`: cookies ignore the port, so two apps on one machine would otherwise sign each other out,
> and Safari refuses a `Secure` cookie over `http://localhost`. With `curl`, keep a cookie jar
> (`-c`/`-b`) rather than naming the cookie. `DEV_COOKIE_SCOPE=host` in `.dev.vars` keeps the deployed
> name locally; the HTTPS tunnel (`pnpm dev:tunnel`, §1.10) uses it anyway.

### 1.7 CLI first run
The bootstrap already did this once: its `8/9 cli` step ran `pnpm cli whoami` with the seed's
one-time key (first run only — a re-run finds the key exists and skips; not with `--no-dev`, which
`/rf-setup` uses — run `pnpm cli login` yourself then). To use the CLI yourself, with `pnpm dev` still
running, in a second terminal:
```bash
pnpm cli login --server http://localhost:3000   # opens the browser; sign in, pick the tenant
pnpm cli whoami
```

> **Headless / no browser** (CI, agents): skip `pnpm cli login`. Sign in with the dev-login cookie
> (or any session) and `POST /auth/cli/confirm` with `{"redirectUri":"http://127.0.0.1:8765/callback"}` — the
> `redirectTo` in the answer carries `key=`; export it as `ROCKETFLARE_API_KEY` with `ROCKETFLARE_URL=http://localhost:3000`,
> then `pnpm cli whoami`. In real environments create a tenant API key in Settings → API keys instead.

`login` starts a loopback listener on the first free port in `127.0.0.1:8765–8770` and opens
`/auth/cli?redirect_uri=http://127.0.0.1:<port>/callback&state=<random>`; after login + tenant select
you confirm on a page that names the port and the organisation, and the server mints a tenant API
key named `cli:<your hostname>` and sends the browser back. The key is stored in
`~/.rocketflare/config.json` (mode `0600`) and is never printed in full.
Verify: `whoami` prints your email, the tenant name and a key prefix; `pnpm cli members list --json |
head` prints JSON; `ls -l ~/.rocketflare/config.json` shows `-rw-------`; a wrong key exits `2`. For CI or
scripts, `ROCKETFLARE_API_KEY` + `ROCKETFLARE_URL` in the environment replace the config file (no browser).

### 1.8 Tests
```bash
pnpm test             # starts Postgres on :5433 + the Neon proxy on :4433 (apps/web/docker-compose.test.yml),
                      # then every package: web api + api-isolated + api-fixtures + driver (real DB), ui (jsdom), config (no DB);
                      # cli — and the driver project again under the neon driver (the seam's conformance pass).
                      # Each checkout (worktree, copy) gets its own database there, created on first run;
                      # `pnpm test:db:prune` drops those of removed checkouts (docs/CONCEPTS.md §4)
# No Docker (a coding sandbox's gate): the same command against a throwaway Neon GATE branch —
# DATABASE_URL + TEST_DATABASE_BRANCH=gate-<short>-<n> + TEST_DATABASE_ENDPOINT=ep-… (docs/CONCEPTS.md
# §4) — runs the whole suite under neon. It refuses any other remote database.
```
Verify: all projects green — including every installed plugin's own tests, which run in the host's
projects (`src/plugins/*/tests/{api,ui,config}`). With analytics added, its `cube-isolation.test.ts`
is the one to watch: two tenants, every cube, disjoint rows.
`packages/kit-testkit/checks/config/wrangler-parity.test.ts` passes with the
placeholder ids still in the tomls — the placeholder check only runs with `REQUIRE_PROVISIONED=1`
(Part 3). Single web projects: `pnpm web test:api`, `pnpm web test:ui`, `pnpm web test:config`.
The kit packages' own tests (`packages/<id>/tests/`) run in the package projects (`pkg-*`) over
the test kit's fixture app: every package's in the kit, in an app only those asked for (an edited package's included: `pnpm test` prints one
line saying which, naming each edited one with its command);
`pnpm test --kit <folder>[,<folder>…]|all` (or `TEST_KIT_PACKAGES`) adds packages for one run, each
named by its folder under `packages/` (`kit-ai`, `plugin-<id>`; `docs/CONCEPTS.md` §13.6).

### 1.9 The gate
```bash
pnpm gate
```
Verify: exits 0. This is the pre-commit gate for the whole workspace — `kit:verify` (the
package files the app edited, listed, `docs/CONCEPTS.md` §13), lint, typecheck, test, build, stopping at the first failure (`--keep-going` runs them all, `pnpm gate --list` shows them)
— and the one job a copy's CI runs. `typecheck` regenerates
`apps/web/worker-configuration.d.ts` (commit it if it changed) and `build` produces
`apps/web/dist/{ui,api}` and `apps/cli/dist/cli.js`. The Worker bundle is large — drizzle-cube's
adapter carries its MCP transport, `docs/DEPLOY.md` "Bundle size" — and `pnpm install` prints one
`@duckdb/node-api` peer warning; neither is a problem.

### 1.10 Public URL via tunnel `[ready]` (optional)
For OAuth callbacks, emailed magic links or webhooks against your laptop.

> **While the tunnel runs, your development instance is on the public internet, dev sign-in
> included.** `POST /auth/dev-login` takes no password and accepts any email (§1.6), so anyone who
> learns the tunnel's hostname can sign in as any user — the owner, a global admin — read
> everything in the local database, mint API keys and spend whatever AI and email keys
> `.dev.vars` holds. Use dummy data only, keep real provider keys out of `.dev.vars` while it is
> up, and stop the tunnel (Ctrl-C) as soon as you are done.

```bash
pnpm web cfld setup   # once: picks a Cloudflare zone, stores apps/web/.cfld.json (git-ignored)
pnpm dev:tunnel       # cfld → :3000; packages/kit-tools/bin/tunnel-dev.mjs passes the URL to the Worker as APP_URL
```
Both go through `packages/kit-tools/bin/cfld.mjs`, which needs a `cloudflared` binary. It uses, in cfld's
own order, `CFLD_CLOUDFLARED` / `CLOUDFLARED_BIN`, then a `cloudflared` on PATH (`brew install
cloudflared`), then the copy the `cloudflared` npm package manages. When none exists, the first run
downloads that copy (~38 MB, cloudflared `2026.9.3`; `CLOUDFLARED_VERSION=<tag|latest>` picks
another) into `node_modules` and later runs reuse it. `pnpm install` no longer downloads it: the
package is in `ignoredBuiltDependencies`, not `onlyBuiltDependencies`. Run cfld's other commands
the same way (`pnpm web cfld doctor`); `pnpm web exec cfld …` skips the install.
The tunnel reaches the dev server on loopback, so it needs no `DEV_HOST`.
Verify: the printed `https://…` host opens the app; `/auth/methods` there reports the same providers
as localhost. `.dev.vars` and the tomls are untouched (the tunnel's `APP_URL` goes in the git-ignored
`apps/web/.dev.vars.tunnel`, which the Worker reads under `CLOUDFLARE_ENV=tunnel` and which is
removed on exit); plain `pnpm dev` still uses localhost. Add
the tunnel host to each OAuth app's redirect URIs (Part 2) to test those flows. The CLI can log in
through the tunnel too: `pnpm cli login --server https://<tunnel-host>`.

---

## Part 2 — External services `[config]`

None of these block local development. Each states what happens when it is absent. Secrets go in
`apps/web/.dev.vars` locally and `wrangler secret put` when deployed (Part 3); `[vars]` live in
`apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`.

### 2.1 Email — Resend or Cloudflare Email Sending

`[vars] EMAIL_SENDER` (both tomls) names the one sender: `resend` (the default, and what a toml
without the var means) or `cloudflare`. There is no fallback between them — `docs/DEPLOY.md`
§ Email sender has the comparison and how to switch.

**Resend** (`EMAIL_SENDER = "resend"`):

1. resend.com → verify your sending domain (SPF/DKIM)
2. Create an API key → `RESEND_API_KEY`
3. `EMAIL_FROM` in `[vars]` (both tomls) and `apps/web/.dev.vars`: a verified sender,
   `App <noreply@mail.example.com>`

Scripted (Part 3): with a full-access `RESEND_API_KEY`, `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` in `apps/web/.provision.env` (or exported), `pnpm provision email create --domain mail.example.com` creates the
Resend domain, writes its DNS records into the Cloudflare zone and sets `EMAIL_FROM` in both tomls;
`pnpm provision email verify <env>` polls verification and mints a per-environment sending key into
the Worker's `RESEND_API_KEY`; `email status` shows which records are present.

**Cloudflare Email Sending** (`EMAIL_SENDER = "cloudflare"`, no API key):

1. Cloudflare dashboard → onboard the sending domain for Email Sending. It must be a zone in the
   same account as the Worker, on Cloudflare DNS. `pnpm provision` does not do this step yet.
2. Add the binding to BOTH tomls, and set `EMAIL_SENDER = "cloudflare"` in each:
   ```toml
   [[send_email]]
   name = "EMAIL"
   ```
3. `EMAIL_FROM` in `[vars]` (both tomls): an address on the onboarded domain.
4. Deploy, then `pnpm provision email verify <env>` checks the binding is declared and the Worker
   offers the magic link.

Locally keep `EMAIL_SENDER=resend` in `apps/web/.dev.vars` (the example file has it): `wrangler
dev` simulates the `EMAIL` binding, so under `cloudflare` the sign-in link is not logged.

Absent (no `RESEND_API_KEY` under `resend`, no `EMAIL` binding under `cloudflare`): magic links,
invitations and admin notifications are logged, never sent. Verify: request a magic link — it
arrives by email.

### 2.2 Google OAuth
1. Google Cloud Console → APIs & Services → OAuth consent screen: External; scopes `openid`,
   `email`, `profile` only. While the screen is in *Testing* only listed test users can sign in —
   **Publish** it to let anyone reach the sign-up gate
2. Credentials → OAuth client ID → Web application. Authorized redirect URIs — Google matches
   exactly, add every origin you use:
   `http://localhost:3000/auth/google/callback`, `https://<tunnel-host>/auth/google/callback`,
   `https://<staging-host>/auth/google/callback`, `https://<app-host>/auth/google/callback`
3. `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`

Absent: the button is hidden (`GET /auth/methods`). Verify: "Continue with Google" round-trips.
An account whose `email_verified` is false is refused (`email_unverified`) — for every provider —
unless that identity is already linked to an account, which then signs in as before.

### 2.3 Microsoft OAuth (Entra ID)
1. Azure Portal → App registrations → New; account type "any organizational directory and
   personal accounts" (the kit uses the `common` tenant)
2. Redirect URI (Web): `{APP_URL}/auth/microsoft/callback` for each origin as in 2.2
3. Certificates & secrets → new client secret → `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET`

Account matching uses the user principal name, never the separately editable `mail` attribute,
and only when the signing-in directory lists the UPN's domain among its verified domains (Graph
`/organization`, read with the `User.Read` scope the app already asks for). Someone whose UPN
differs from the address they were invited at signs in as their UPN.

**Personal Microsoft accounts** (outlook.com, hotmail.com, live.com) have no directory to prove
their address, so they are never matched to an account or admitted by it — the callback answers
`email_unverified`. Such a person signs in another way first (magic link, Google), then links
Microsoft from account settings; from then on "Continue with Microsoft" signs them in. The same
holds for a work account whose UPN is on a domain its directory has not verified.

Absent: button hidden. Verify: round trip. Redirect URIs are always derived from `APP_URL`; there
is no `*_REDIRECT_URI` variable to set.

### 2.3b Sign in with any OIDC issuer (Keycloak, Okta, Entra single-tenant, Auth0…)
One generic OpenID Connect issuer per deployment, beside or instead of the buttons above
(`docs/CONCEPTS.md` §2).
1. At the issuer, create a **confidential web client** (or a public one — PKCE only, no secret) with
   the authorization-code flow. Redirect URI: `{APP_URL}/auth/oidc/callback` for each origin, as in
   2.2. Post-logout redirect URI (if the issuer asks): `{APP_URL}/login?signedOut=1`
2. Set `OIDC_ISSUER` to the issuer's `issuer` value **exactly** (open
   `<issuer>/.well-known/openid-configuration` and copy it, trailing slash and all — a mismatch is
   refused), `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` unless the client is public. Optional:
   `OIDC_LABEL` (button text, default "Single sign-on"), `OIDC_SCOPES` (default
   `openid email profile`), `AUTH_OIDC_ONLY=true` (the login page shows only the "Continue with <label>"
   button — signing in is still a click, never an automatic redirect — and every other sign-in method is
   off on the server, magic links included: invitation emails carry an accept URL, so they are unaffected), `OIDC_TRUST_EMAIL=true` (see Entra below). Locally these go in `.dev.vars`; deployed, everything but the secret is a
   `[vars]` entry in **both** tomls (commented templates are there) and `OIDC_CLIENT_SECRET` is a
   Worker secret (3.5)
3. Issuer notes:
   - **Keycloak**: `OIDC_ISSUER=https://<host>/realms/<realm>`; "Client authentication" on for a
     confidential client. A `groups` mapper is optional — the claim is read, not stored
   - **Okta**: `OIDC_ISSUER=https://<org>.okta.com` (org server) or
     `https://<org>.okta.com/oauth2/default`; app type "Web", grant "Authorization Code"
   - **Entra ID, single tenant**: `OIDC_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0`;
     add the optional `email` claim to the ID token (Token configuration) — without it the kit
     falls back to the userinfo endpoint. Entra sends no `email_verified`, and the kit refuses a
     missing flag by default, so set **`OIDC_TRUST_EMAIL=true`** — only for a single tenant whose
     directory controls the `email` claim. (Multi-tenant Entra is the Microsoft button, 2.3)
   - **Auth0**: `OIDC_ISSUER=https://<tenant>.auth0.com/` — **with** the trailing slash, which is
     how Auth0 spells its issuer; Regular Web Application

Absent (`OIDC_ISSUER` blank): no `oidc` provider, the login page is unchanged. `AUTH_OIDC_ONLY=true`
without issuer and client id refuses to boot (config error). Verify: `/auth/methods` shows
`"oidc": { "label": … }`; "Continue with <label>" round-trips; `Sign out` returns to
`/login?signedOut=1` (through the issuer's logout page when it advertises `end_session_endpoint`).
An account whose `email_verified` is `false` — or missing, unless `OIDC_TRUST_EMAIL=true` — is
refused (`?error=email_unverified`) unless that identity is already linked; an existing kit user
is linked by verified email.

### 2.3c IdP-managed tenancy (`OIDC_MANAGED_TENANCY=true`)
For an identity service that decides which organisations a person may use THIS app in, and with
what role, and puts that in the id_token. With it on, every OIDC sign-in reconciles tenants,
memberships and global admin from the claims (`docs/CONCEPTS.md` §1, §2), admission comes from the
claims instead of `SIGNUP_MODE`, and between sign-ins the service can post signed identity events.

The id_token must carry the person's orgs as an array (the claim's name is `OIDC_ORGS_CLAIM`,
default `orgs`):

```json
{ "orgs": [{ "id": "org_123", "name": "Acme", "slug": "acme", "role": "admin" }] }
```

`id` is the org's stable id (the tenant's `external_org_id`), `slug` is optional, and `role` is the
service's own word for the person's role there.

1. Set up OIDC as in 2.3b. `TENANCY_MODE` must be `multi`
2. Set **`OIDC_MANAGED_TENANCY=true`** (in `[vars]` of BOTH tomls, like the 2.3b keys), and map the service's roles with `OIDC_ROLE_MAP`:
   `issuerRole:appRole` pairs, for example `org_admin:admin,org_member:member` (default
   `admin:admin,member:member`). The app role is `admin`, `member` or a role the app declares in
   `APP_ROLES` with `idp` (`docs/ROLES.md` §5); never `owner` or `support`, and an unknown one
   stops the config loading. An org whose role is not in the map is skipped
3. Optional: `OIDC_ADMIT_CLAIM` names a boolean claim that admits a person with no orgs (staff who
   may use every app, say), and `OIDC_GLOBAL_ADMIN_CLAIM` one that makes them a global admin while
   it is true
4. `OIDC_SESSION_MAX_AGE_DAYS` (default 7, at most 30): every session, however the person signed
   in, ends this long after sign-in however active they are, so their claims are re-read at least
   that often
5. Identity events (optional): give the service `{APP_URL}/api/identity/events` as its webhook URL
   and set its signing secret (`whsec_…`) as `IDENTITY_WEBHOOK_SECRET`, a secret
   (`wrangler secret put IDENTITY_WEBHOOK_SECRET`; `.dev.vars` locally). Keep `OIDC_SESSION_MAX_AGE_DAYS` no longer than the service keeps an
   undelivered event, so a missed one is healed by the next sign-in
6. Once everyone signs in through it, set `AUTH_OIDC_ONLY=true`

With Amazon Cognito, a Pre Token Generation Lambda writes the claims; one that throws to refuse a
person lands them on `/login?error=no_access` ("You don't have access to this app"). Register
`{APP_URL}/login?signedOut=1` as the app client's sign-out URL — the kit sends it as `logout_uri`,
the only parameter Cognito returns on.

What a sign-in does: each org in the claim becomes (or finds) the tenant with that
`external_org_id`, named from the claim; the person gets an `idp` membership with the mapped role;
an org no longer in the claim loses its `idp` membership. A tenant created this way has **no
owner** — a global admin can still do owner-only things, and can make an owner from a manual
membership. `idp` memberships are read-only in Settings → People (409 `idp_managed` from the API).

What an event does: `person.suspended` ends the person's sessions, removes their `idp`
memberships and clears a global-admin role the issuer granted (a manual grant stays); `membership.removed`, `grant.revoked` and `org.suspended` remove `idp` memberships;
`membership.role_changed` changes one; `org.renamed` renames the tenant. Each is signed (Standard
Webhooks), applied idempotently and in any order; `docs/CONCEPTS.md` §2 has the details.

Absent (`OIDC_MANAGED_TENANCY` blank): plain OIDC, the claims are not read and
`/api/identity/events` answers 404. Turned on without issuer and client id, or with
`TENANCY_MODE=single`, it refuses to boot. Verify: sign in as a person with one org →
`/auth/session` shows that tenant with the mapped role and `accessRequest: null`; the tenants table
has a row with `external_org_id` = the org id.

### 2.4 First admin
`BOOTSTRAP_ADMIN_EMAILS=you@example.com` (comma-separated). Promoted to global admin on the first
**verified** login, logged loudly. Absent: promote by hand once —
`UPDATE users SET is_global_admin = true WHERE email = '…'` — or every sign-up parks on `/pending`
with nobody to approve it (`SIGNUP_MODE=invite_only` default). Verify: `/admin` is reachable.

### 2.4b Only your organisation's addresses (`ALLOWED_EMAIL_DOMAINS`)
`ALLOWED_EMAIL_DOMAINS=acme.com,acme.co.uk` (comma-separated, any case, a leading `@` dropped) lets
only those domains sign in, by every method, and be invited. The match is exact: `acme.com` does
not admit `eu.acme.com`, list it too. `BOOTSTRAP_ADMIN_EMAILS` addresses always get in. With one
domain, Google and Microsoft open on that organisation's accounts. With any number, Google has to
say the account belongs to a listed Workspace (the id_token's `hd` claim), so a personal Google
account using a company address is refused, and Microsoft has to have verified the domain in the
organisation's directory. A refused sign-in lands on `/login?error=email_domain_not_allowed`.
Turning it on stops the API keys and AI-client connections of people outside it, but does not end
their sessions: block them in `/admin` to sign them out now. Absent: every domain, as
before. Verify: a magic link requested for another domain never arrives, and inviting one answers
"Only addresses at … can be invited". `/auth/methods` names the domains (`allowedEmailDomains`), so
the login page asks for an address in one and stops the first request for another; pressing again
sends it, since the page is only a hint (a bootstrap admin may use any address) and the server is
the control.

### 2.4c Who joins a single tenant as admin (`TENANT_ADMIN_EMAILS`)
Under `TENANCY_MODE=single`, `TENANT_ADMIN_EMAILS=ada@acme.com,bob@acme.com` (comma-separated, any
case) names the people who auto-join the one tenant as `admin`; everyone else joins with the app's
join role (`member` unless `docs/ROLES.md` says otherwise). The whole address must match, and only
the kit's own verified sign-in earns it (a magic link, Google, Microsoft, the OIDC issuer, dev
login), never a plugin's identity provider. It decides the role at the FIRST join only: someone
already in the tenant is not promoted when added (make them admin in Settings → People), and nobody
is demoted when removed. It admits nobody on its own: `SIGNUP_MODE` must let the person in (`open`
for an auto-join; an invitation's role or an approval decides the rest), and `ALLOWED_EMAIL_DOMAINS`
still applies. It refuses to boot under `multi` or for an address outside `ALLOWED_EMAIL_DOMAINS`.
Set it as a `[vars]` entry in both tomls, or as a secret (`wrangler secret put TENANT_ADMIN_EMAILS`)
to keep the addresses out of git; `.dev.vars` locally. Verify: a listed person's first sign-in
shows them as Admin in Settings → People, and the activity log's `member.joined` says `role: admin`.

### 2.4d Who creates organisations (`TENANT_CREATION`)
Under `TENANCY_MODE=multi`, anyone signed in may create an organisation (`self_service`, the
default), up to `MAX_OWNED_TENANTS_PER_USER`. `TENANT_CREATION = "admin_only"` leaves that to
global admins: everyone else gets 403 `tenant_creation_admin_only` from `POST /api/tenants` and no
"Create organisation" in the UI. The app's own code, approving an access request into a new
organisation and IdP-managed tenancy still create them. It refuses to boot with `SIGNUP_MODE=open`
(open sign-up creates an organisation for each new person): use `invite_only` or `approval`. Set
it in `[vars]` of both tomls (each carries it as a comment); `.dev.vars` to try it locally. Verify:
a member's org switcher offers no "Create organisation", and a global admin's still does.

### 2.5 AI — chat, agents, embeddings
Resolution (`docs/CONCEPTS.md` §9): a per-agent assignment → the tenant's default provider in
Settings → AI → the platform `ANTHROPIC_API_KEY` → **Workers AI through the `AI` binding**. That last
tier means **chat and agents work on a fresh workspace with nothing configured**: Settings → AI shows
chat readiness `Cloudflare Workers AI · glm-4.7-flash · platform default`. Read the
cost line before relying on it, then pick any of these:

0. **Zero-key default — Workers AI.** Nothing to do; `pnpm dev` proxies the binding to your
   logged-in Cloudflare account and a deployed Worker uses its own. **Every call is billed to that
   account** (10 000 free neurons a day on any plan, then metered — GLM-4.7-Flash is about
   $0.06 / $0.40 per million input / output tokens); the `ai_usage` ledger counts the tokens. The
   floor is a model that can run the AGENTS, not just the chat box, so it needs real tool use: this
   one accepts `tool_choice`, carries tool calls in its event stream (so chat still streams token by
   token with tools on) and has a 131k context window, which is what stops one over-eager search
   poisoning the next turn. To make
   the kit zero-spend instead, comment the `[ai]` block out of BOTH tomls (the parity test keeps them
   in sync) — chat then answers 503 until a key or tenant provider exists. Any tenant can still add
   Workers AI explicitly as a chat provider (no key) to pick another model — cheaper and weaker,
   `@cf/mistralai/mistral-small-3.1-24b-instruct`, or anything else with function calling. Verify: `curl -b <cookie>
   localhost:3000/api/ai/config/readiness` → `"chat":{"ready":true,"source":"platform","provider":"workers_ai"…}`
   and `/chat` streams a reply.
1. **Platform key (optional).** `ANTHROPIC_API_KEY=` in `apps/web/.dev.vars` (deployed:
   `wrangler secret put`, Part 3). Every tenant without its own chat provider then uses it with
   `claude-haiku-5-5` (`DEFAULT_MODELS.anthropic`; set `AI_PLATFORM_CHAT_MODEL` in both tomls'
   `[vars]` to run another Claude model the kit prices) — it ranks above Workers AI. Verify: Settings → AI (as owner/admin) shows chat
   readiness `Anthropic · claude-haiku-5-5 · platform default`; `curl -b <cookie>
   localhost:3000/api/ai/config/readiness` → `"chat":{…,"source":"platform","provider":"anthropic"…}`.
2. **Tenant provider (no platform key).** Settings → AI → *Add provider*: scope `chat`, a label (it is
   the upsert key — renaming later means delete + re-add), provider `anthropic` / `anthropic_compatible`
   (Fireworks, Moonshot presets; base URL required) / `openai` / `openai_compatible`, model, API key
   (encrypted with `OAUTH_ENCRYPTION_KEY`, never shown again — the row reports `hasCredential`). The
   first row in a scope becomes the default. Press **Test connection** before saving (a 10-token
   completion; 10 per minute per IP). Verify: the test reports `ok` and a latency; readiness reads
   `tenant`.
3. **Local mock — develop with no key at all.** Run any OpenAI-compatible server (Ollama, vLLM, a
   proxy) and add an `openai_compatible` chat config with its base URL **including `/v1`**
   (e.g. `http://localhost:11434/v1`), the model name it serves, and **any non-empty placeholder as
   the API key** (the adapter refuses an empty key; a local server ignores the bearer). Chat, the
   `summarize-text` agent and the usage table all work against it. Verify: `/chat` streams a reply.

Absent everywhere (no `[ai]` binding, no key, no tenant provider): `/chat` shows "configure AI";
`POST /api/chat/conversations` answers 503 `ai_not_configured`, and so does an agent run at its
first model call (the enqueue still returns 202 and the run settles `failed`). An agent that calls
no model — the example sales domain's `qualify-lead` — runs to `succeeded`. Thinking is OFF unless a config
enables it with a budget (cost decision).

**Embeddings** (documents / hybrid search, `index: true` on the example agent): the `AI` Workers AI
binding (both tomls, and `pnpm dev` proxies it) is the zero-key default — `@cf/baai/bge-m3`,
1024-dim. Alternatives: an `embeddings`-scope tenant config (`openai`, `openai_compatible`,
`workers_ai`) or `EMBEDDINGS_API_KEY` for platform OpenAI `text-embedding-3-small` (reduced to 1024
dims). Verify: `POST /api/ai/documents/ingest` `{ "title": "t", "text": "hello world" }` → `status:
"indexed"`; `pnpm web db:check` reports the pgvector extension installed. Changing the dimension is a
new table (`docs/ADAPTING.md` §3).

**Document uploads** (Knowledge → Upload file): Markdown/text/CSV/JSON index straight away; PDF,
Word, Excel, OpenDocument, HTML and XML are converted by Workers AI Markdown Conversion on the same
`AI` binding (`pnpm dev` proxies it to Cloudflare, so `wrangler login` is needed; conversion of
documents is free) in the `document.convert` queue job. Verify: upload a small PDF on `/documents`,
watch the row go `Indexing → Indexed` within the 5 s poll (the `pnpm dev` terminal logs
`document.convert: indexed`), search a phrase from it, and click the download icon to get the
original back from R2. Without `[ai]` a binary upload answers 503 `conversion_not_configured`.

**Reranking** (knowledge search reorders its top 20 fused candidates by relevance): with the `AI`
binding it is on by default — Workers AI `@cf/baai/bge-reranker-base`, about $0.003 per million
input tokens, one extra call per search. For a stronger reranker add one per tenant in Settings →
AI → *Add reranker provider*: provider *OpenAI-compatible endpoint* with a preset (Fireworks
`fireworks/qwen3-reranker-8b`, Cohere `rerank-v3.5`, Voyage `rerank-2.5-lite`) and the vendor's key;
**Test connection** reranks two short documents. Without the binding or a row search keeps its
fused order. `RERANK_MIN_SCORE=` (0–1, blank = off) drops reranked hits scored below it; its scale is
per model, so set it from an eval run (`docs/EVALS.md`). `RERANK_CANDIDATES=` (5–100, blank = 20)
is how many chunks go to the reranker: its latency grows with it. Verify: `curl -b <cookie>
localhost:3000/api/ai/config/readiness` → `"rerank":{"ready":true,…}`, and a `POST
/api/ai/documents/search` hit carries a `rerankScore`.

**Knowledge spend**: every embedding, rerank, fact-extraction and contextual-prefix call is an
`ai_usage` row (`knowledge.embeddings`, `knowledge.rerank`, `knowledge.extraction`,
`knowledge.context`), shown on Settings → Usage. `KNOWLEDGE_TENANT_DAILY_COST_USD=` (blank = no
cap) caps what one tenant's knowledge work may spend per UTC day; only fact extraction and
contextual prefixes pause at it (they resume the next UTC day), indexing and search never do.
Deployed, put it in BOTH tomls' `[vars]`.

**Contextual search** (`docs/CONCEPTS.md` §9 "Contextual prefixes" — a model writes a line placing
each passage in its document, so search finds passages that never name what they are about): off
until the `knowledge-context` flag is on for the tenant (**Admin → Feature flags → Contextual
search**, §2.8). New and changed documents are then contextualised by a `document.contextualize`
job — one call per passage to the model assigned to the `knowledge-context` prompt in Settings →
agent models (point it at a cheap one), else the tenant's chat model. Existing documents: as an
admin, open **Search** — a notice counts the documents with no context yet — and click **Add
context** (or `POST /api/ai/documents/contextualize`, up to 200 a call, `remaining` says how many
are left). Verify: Settings → Usage shows
`knowledge.context` rows, and `pnpm eval retrieval --context` measures what it does on the fixture.

**Knowledge facts** (D43, `docs/CONCEPTS.md` §9 — typed facts read from documents, with conflicts
and doubtful facts sent to a person for review): off until two things are true.

1. **An entity type is registered** — the kit registers none. Add one to a domain's
   `knowledgeEntityTypes` in `defineDomain` (type `<domain id>.<name>`; the header of
   `packages/kit-ai/src/knowledge/facts/types.ts` shows a type over one of your tables and one
   with no table), or from a plugin through `ServerPlugin.knowledgeEntityTypes`. kit-ai's `knowledge-entity-types.test.ts` refuses a bad registration.
   In an app the gate never runs it; run it for one pass with
   `pnpm test --kit kit-ai config packages/kit-ai/tests/config/knowledge-entity-types.test.ts`.
2. **The `knowledge-facts` flag is on for the tenant** — default off. As a global admin, open
   **Admin → Feature flags → Knowledge facts** and set it On (every tenant), to Rollout, or force it
   on for one organisation (§2.8).

Extraction then runs on every new or changed document: one call per heading-bounded section to the
tenant's chat model, or to the model assigned to the `knowledge-extract` prompt in Settings → agent
models; about $0.0009 a document on Haiku. Set `KNOWLEDGE_TENANT_DAILY_COST_USD` before turning it on
widely. Documents indexed before the flag was on are not extracted until their text changes. Verify:
`pnpm cli features list --json` shows `knowledge-facts` on; upload a document naming one of your
entities, then open Knowledge → **To review** or ask chat about the entity — the answer cites the
facts with their source.

**Decisions** (`ctx.decide`, D37 — typed questions agents ask, e.g. the `triage-research` example's
relevance screen): with nothing configured the chat model answers them with its own probabilities,
recorded `llm_self_report` and shown as *self-reported* (uncalibrated). For calibrated answers from
TypeSafe's Jev, either set `TYPESAFE_API_KEY=` in `apps/web/.dev.vars` (deployed: `wrangler secret
put`, Part 3) or add one per tenant in Settings → AI → *Add decision provider* (provider TypeSafe,
model `jev-latest`, the key; **Test connection** asks one yes/no question). Verify: `curl -b <cookie>
localhost:3000/api/ai/config/readiness` → `"decisions":{"ready":true,"source":"platform","provider":"typesafe"…}`
(`"source":"fallback"` without a key), and a `triage-research` run's timeline shows *Decided* rows
badged `Jev`.

Agent runs need the `AGENT_RUN_WORKFLOW` binding (declared in both tomls; `pnpm dev` runs
instances locally). Without it `POST /api/agents/runs` is 503 `agent_runs_not_configured`. Verify
(from the Agents page in the nav, or by hand):
`POST /api/agents/runs` `{ "agentKey": "summarize-text", "input": { "text": "<a paragraph>" } }` →
202; `GET /api/agents/runs/<id>` reaches `succeeded` with `output.summary` and `usage` (D39).
A batch (D39) takes a non-exclusive agent: `pnpm cli agents run triage-research --batch q.jsonl`
with one `{ "question": "…" }` per line, then `pnpm cli agents runs list --batch <id>`.

**Human-in-the-loop walkthrough** (`docs/CONCEPTS.md` §9). A run can stop and ask a person, and
**`pnpm dev` (or a deployed Worker) is the only way to exercise that** — the suspend is `step.waitForEvent`, which the
Node test suite drives with a fake. Nothing extra to configure; `AGENT_INTERRUPT_TIMEOUT`
(`168 hours`) is already in both tomls. With `pnpm dev` running and signed in at
`/login?as=owner@example.test`:

1. **Agents → Summarise text**, paste a paragraph, turn *index the result* ON, run it. Watch the
   timeline fill **live** (token-by-token it is not — the stream carries durable rows — but it
   arrives in well under a second, not in 3-second lumps), then stop on *"Add this summary to the
   knowledge base?"*. The Agents nav item shows a badge of 1, and the notification bell deep-links
   to the run.
   Verify: `GET /api/agents/runs/<id>` reports `status: "awaiting_input"` with one pending interrupt.
2. **Answer it from a second browser** signed in as `admin@example.test`, then answer the same one
   in the first. One gets a 200, the other a 409 `interrupt_not_pending` rendered as *"somebody else
   answered"* — not an error toast. The run resumes on its own.
   Verify: the run reaches `succeeded` and the document appears in `/documents` **exactly once**
   (the write is behind `ctx.once`; a second copy means that broke).
3. **Restart `pnpm dev` while a run is parked**, then answer it. The run resumes across the
   restart — the dev server loses the instance, so this also exercises the `sendEvent → not_found`
   path that creates `<runId>-r1`. This is the durability claim; if anything is going to be wrong,
   it is this.
4. **Cancel a parked run.** It settles `cancelled` with `error` NULL and its interrupts `expired` —
   a refusal is a status, not a fault.
5. **Ask `research-topic` something ambiguous.** It calls `ask_human` and raises a `choice` from
   inside a tool handler; answer it, then type a **steering note** into the still-running run and
   watch it appear in the timeline and change the answer. Ask it to *save* what it finds and it
   calls `index_finding`, which is gated by `Tool.requiresApproval` — approve it (editing the text
   first, which `allowEdits` permits) and the note lands in the knowledge base.
6. **Reload a settled run**: identical to the streamed version.
   `curl -N -H 'Accept: text/event-stream' "http://localhost:3000/api/agents/runs/<id>/agui/stream"`
   shows `data:`-only frames with `id:` on group boundaries only.

### 2.6 Tracing (D32)
Nothing to set up: every chat turn, agent run, tool call, retrieval and embeddings batch is
recorded as spans in the local `ai_spans` table, with zero credentials. Verify: send a chat message
or run the example agent, then (as an owner/admin, logged in with `pnpm cli login`):
```bash
pnpm cli traces list                  # newest first; --agent chat · --status error · --run <id>
pnpm cli traces show <traceId|runId>  # the span tree: model, tokens, latency, tool args/results
```
A chat turn shows `invoke_agent chat` with `chat <model>` and `execute_tool <name>` children, and
retrieval/embeddings under the tool. Prompts and tool I/O appear only with
`OBSERVABILITY_CAPTURE_CONTENT=true` (off by default). Optional backend (Langfuse keys keep working with no new setting; Phoenix locally is
`docker run -p 6006:6006 arizephoenix/phoenix` + `OBSERVABILITY_PRESET=phoenix` +
`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:6006` in `.dev.vars`): `docs/DEPLOY.md` § Tracing.

### 2.6b Evals (D33)
Optional, and it costs tokens: put `ANTHROPIC_API_KEY` in `apps/web/.dev.vars`, then
```bash
pnpm test:db:up     # evals run against the TEST database and migrate it themselves
pnpm eval           # three starter suites: knowledge chat, summarize-text, research-topic
pnpm eval:view      # the score diff against the previous run, then the report UI
```
Without a key every suite skips and says why. Thumbs on chat replies and run output are live with
no setup; `pnpm cli feedback list --rating down` then `pnpm cli evals promote <id> --dataset <name>`
turns a bad answer into a case. Everything else — suites, judges, baselines, CI — is in
`docs/EVALS.md`.

### 2.7 Plugins `[ready]` (D31)

**What exists:** `pnpm plugin list --available` prints every published plugin — id, version,
whether it is installed here, and its one-line description — read live from
`rocketflare-dev/rocketflare-plugins` at its newest release tag (exit 3 if it cannot be reached;
there is no cached list). When your git credentials can read
`rocketflare-dev/rocketflare-commercial-plugins`, its plugins follow under a separate
`Commercial plugins` heading with a `licence:` line: they are licensed separately. To browse rather
than install, see https://rocketflare.dev/plugins. Check it before building a feature: the order is
an existing plugin, else build it in the app, and write a plugin only for something meant to be
installed in another app too.

`.rocketflare.json` `defaultPlugins` is empty, so the bootstrap installs nothing and a fresh clone
has none — not even analytics (dashboards, cubes, the drizzle-cube API), which is an opt-in plugin
like the rest. Add one with `/rf-plugin add <id>` (`/rf-plugin add` alone shows the list), or by
hand — with no `@ref`, a repository is read at its newest release tag:

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git \
  --subdir plugins/analytics                       # read the plan; re-run with --apply
pnpm db:generate --name plugin-analytics-<version> && pnpm db:migrate   # the host's migration
```

Then run the plan's numbered steps (below). An app that wants it on every fresh clone lists it in
its own `defaultPlugins` (§1.4b).

```bash
pnpm plugin list                                   # what is installed, and from where
pnpm plugin check                                  # anchors, kit range, barrel lines, migrations
pnpm plugin remove analytics --apply               # then pnpm db:generate && pnpm db:migrate
pnpm plugin add <id|repo|path>[@ref]               # read the plan; --apply installs it
```

**Every command prints its plan and stops until `--apply`.** Installing a plugin gives it full
Worker and database access — it is as trusting as merging a pull request — and the plan is what you
say yes to. It will never generate a migration, edit a wrangler toml or write a resource id: those
arrive as numbered steps you run yourself. The analytics plugin's are the `15 * * * *` cron and the
`/cubejs-api` prefix in both tomls; its `resolve` alias is in its manifest's `dev` block,
which `apps/web/vite.config.ts` reads.

**The drizzle-cube CLI / Claude Code plugin** (optional, with analytics installed): create
`apps/web/.drizzle-cube.json` — git-ignored, and the plugin repository's README has the shape —
with `apiToken` set to a tenant API key from Settings → API keys and `serverUrl` your `pnpm dev`
origin or a deployed host. It is an ordinary Bearer key: every query it makes is scoped to that
tenant by the cubes and it is revoked in the same place. Verify: the CLI's `meta` lists
`ActivityEvents`, `TenantActivityDaily`, `TenantUsers`, `Users`.

**An SSO / SCIM plugin under `TENANCY_MODE=single`** (the identity seam, `docs/CONCEPTS.md` §16):
the one organisation is the whole deployment, so a person the plugin's directory deactivates is
**blocked**, not just removed — every session ends, API keys answer 403, and no other sign-in
method lets them back in. Admin → Users shows them as "blocked by identity provider";
reactivating them in the directory lifts it, and so does Unblock. A block you set by hand is
yours: no directory sync lifts it. Under `multi` a deactivation only removes that organisation's
membership. Verify (single mode): deactivate a test person in the directory → their next request
answers 401 and a magic link lands on `/login?error=blocked`.

Writing one of your own: `/rf-plugin`, or `apps/web/src/plugins/KIT.md` and
`packages/plugin-example-feature/` (its scaffold in `apps/web/src/plugins/example-feature/`) — the
vendored reference plugin, a plugin package, which exists to be read and then deleted.

### 2.8 Feature flags `[ready]` (D30)

Nothing to configure — flags work out of the box. The kit core ships two: `knowledge-facts`
(default off; §2.5 "Knowledge facts") and `mcp` (environment-gated; §2.10). The inert demo flag (`example-feature`, a nav item, a page
and a notes API) belongs to the reference PLUGIN of the same name (D31,
`packages/plugin-example-feature/`), which is installed by default and safe to delete. As a global admin, open **Admin → Feature flags**: set it to On and the nav item appears; to
Rollout and the percentage decides deterministically; force it on or off for one organisation and
that beats the percentage either way.

Two things worth knowing before you add your own:

- **`FEATURES_ENABLED` is the release gate, and the dev Worker reads `[vars]` from
  `wrangler.toml`** — the PRODUCTION value. So a flag you mark `environmentGated` and ship dark in
  production is dark on your laptop too unless `.dev.vars` lists it. That is why
  `.dev.vars.example` carries the key.
- **A flag is not a permission.** Gate with `requireFeature` / `{ feature: 'x' }`, never with
  `access Feature:x` — a global admin's `manage all` satisfies the CASL form and would show them a
  surface the deployment does not ship. `docs/CONCEPTS.md` §15 has the incident this rule came from.

Verify: `pnpm cli features list --json` prints the effective flags for your tenant; flipping one in
`/admin` changes it on the next call.

### 2.9 Rebrand checklist
See [`docs/ADAPTING.md`](docs/ADAPTING.md) §1 — package names (`@rocketflare/*`), worker names, DB names,
CLI bin / config dir / env prefix, themes, logo, `EMAIL_FROM`.

### 2.10 MCP server — let AI clients connect `[ready]`

The app is an MCP server at `<APP_URL>/mcp` (`docs/CONCEPTS.md` §19). It ships dark:

1. Add `mcp` to `FEATURES_ENABLED` — in `apps/web/.dev.vars` locally, and in BOTH tomls' `[vars]`
   for a deployed environment (comma-separated with any other key).
2. As an owner or admin, open **Settings → MCP**, turn it on, and choose what is exposed (all
   read-only tools by default) and who may connect (everyone by default).
3. Paste the server URL into the client (Claude: Settings → Connectors → Add custom connector;
   Claude Code: `claude mcp add --transport http <name> <APP_URL>/mcp`; ChatGPT: a custom
   connector). The client finds the app's authorization server itself, opens the app's own sign-in
   page, and shows a consent screen where the person picks the organisation. `<APP_URL>/mcp/t/<slug>`
   is the same server pinned to one organisation — use it to connect a second organisation from a
   client that allows one connector per URL (claude.ai).
4. A client must reach the app on a public https URL to sign in (`APP_URL`); locally that means a
   tunnel. Clients identify themselves with a metadata document (CIMD) — Claude and ChatGPT do;
   clients that only support dynamic registration (Cursor) cannot connect.
   `pnpm dev:tunnel` gives a persistent public URL. Claude and Claude Code connect to it;
   ChatGPT does not, because chatgpt.com refuses the metadata fetch from the local dev Worker
   (workerd) with a 403 — a deployed Worker fetches it fine, so test ChatGPT on staging.
   **The tunnel makes the whole development instance public, its password-less dev sign-in
   included** (§1.10): anyone with the URL can sign in as any user. Connect a client with dummy
   data only and stop the tunnel when you are done; test with real data on staging.

Optional vars, undeclared = the default: `MCP_GRANT_IDLE_DAYS` (30), `MCP_GRANT_MAX_DAYS` (90),
`MCP_CALL_RETENTION_DAYS` (90), `MCP_CALLS_PER_GRANT_PER_MINUTE` (60),
`MCP_CALLS_PER_USER_PER_MINUTE` (120 — one person across all their connections in an
organisation), `MCP_CALLS_PER_TENANT_PER_MINUTE` (600).

Verify: `curl -si -X POST <APP_URL>/mcp` answers 401 with a `WWW-Authenticate: Bearer
resource_metadata="…"` header, and `curl -s <APP_URL>/.well-known/oauth-authorization-server`
answers the metadata with `"client_id_metadata_document_supported": true` (404 for either means
`mcp` is not in `FEATURES_ENABLED`).

---

## Part 3 — Cloudflare deploy `[config]`

Two environments, two standalone tomls (`apps/web/wrangler.staging.toml`, `apps/web/wrangler.toml`),
one Neon project with a branch per environment, one GitHub Actions release flow. Only `apps/web` is
deployed; the CLI is built by CI but not published (publishing it is an app decision —
[`docs/DEPLOY.md`](docs/DEPLOY.md)). Reference: [`docs/DEPLOY.md`](docs/DEPLOY.md).

**Before anything — three accounts you create yourself:**

1. **Cloudflare** on **Workers Paid** (Workflows, `[limits]`, and Hyperdrive if you deploy on
   `postgres`), **with your domain on the
   account** — registered there (https://dash.cloudflare.com/?to=/:account/domains/register) or added
   as a site with its nameservers moved (https://dash.cloudflare.com/?to=/:account/add-site). The
   app hosts (`routes`) and the Resend DNS records are created in that zone; `pnpm provision
   preflight` refuses a host or sending domain whose zone is not on the account. No domain yet →
   `--staging-host workers.dev --production-host workers.dev --skip-email`.
2. **Neon** — the free tier is fine for the two branches. (Deploying on another Postgres instead
   means `DATABASE_DRIVER = "postgres"` and Hyperdrive — `docs/DEPLOY.md` § Database driver; the
   provisioning below assumes Neon.)
3. **Resend** — the free tier is fine; it verifies the domain from (1). `--skip-email` skips it
   (magic links are logged in `wrangler tail`). It is also skipped when the tomls set
   `EMAIL_SENDER = "cloudflare"`: no Resend token is asked for, `email create|status` exit 2, and
   `email verify <env>` checks the `EMAIL` binding instead (§2.1).

**Recommended: `/rf-provision`** in Claude Code, or `pnpm provision all` by hand
(`packages/kit-tools/bin/provision.ts`; `pnpm provision --help` lists every phase and flag). It is REST
over `fetch` plus `wrangler` and `gh` — no vendor CLIs — idempotent (find-or-create), and every
phase ends in one `Verify:` line. The four tokens go in `apps/web/.provision.env` (git-ignored,
mode 0600): run **`pnpm provision tokens`** in your own terminal — it shows where to mint each one,
prompts with hidden input, verifies each against its vendor and writes the file — or copy
`apps/web/.provision.env.example` and fill it in. An exported variable of the same name overrides
the file (that is how CI runs it); never paste a token into a chat, and never put these in
`.dev.vars` (`pnpm dev` would load them into the Worker, and its `RESEND_API_KEY` is the app's
sending key, not this full-access one).

**The deployed driver** comes from the tomls' `DATABASE_DRIVER` — `neon` in a fresh copy: no
Hyperdrive, and the Worker holds the pooled Neon URI as its `DATABASE_URL` secret. Pass
`--driver postgres` to `pnpm provision cloudflare <env>` (or `all`) for Hyperdrive instead — any
Postgres, a read cache, one Hyperdrive config per environment. Either writes BOTH tomls.
`docs/DEPLOY.md` § Database driver has the table and the switch:

| Variable | Mint at | Scope |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Manage Account → API Tokens (account-owned), or https://dash.cloudflare.com/profile/api-tokens | Account: Workers Scripts (it covers Workflows and Durable Objects), Workers KV Storage, Queues, Workers R2 Storage (+ Hyperdrive under `postgres`) — Edit; Workers AI, Account Analytics — Read. Zone: DNS — Edit on the zone holding your hosts and the sending domain. Add if you use them: Workers Routes — Edit and Zone — Read (custom domains), Email Sending — Edit (`EMAIL_SENDER=cloudflare`). An account-owned token works and suits the GitHub secrets (`docs/DEPLOY.md` § Cloudflare API token scopes) |
| `CLOUDFLARE_ACCOUNT_ID` | Workers & Pages → Overview (right-hand column / the URL) | the 32-hex account id |
| `NEON_API_KEY` | https://console.neon.tech/app/settings/api-keys | personal or organisation key; creates the project and branches, in the key's organisation (found with `GET /users/me/organizations`; an organisation key Neon refuses that list sends none, and Neon infers it) |
| `NEON_ORG_ID` (optional) | Neon console → organisation settings | only when the key belongs to more than one organisation: the `org-…` id to create the project in |
| `RESEND_API_KEY` | https://resend.com/api-keys | Full access (creates the domain, mints a `sending_access` key per environment); or `--skip-email` |

Then `gh auth login` and `pnpm web exec wrangler login` in your own terminal (browser steps), and:

```bash
pnpm provision tokens [--skip-email]   # once, in your terminal: hidden prompts → apps/web/.provision.env (0600)
pnpm provision preflight --domain mail.example.com --staging-host workers.dev --production-host app.example.com --admin-email you@example.com
pnpm provision all [--deploy staging|both] [--skip-email] [--rotate]   # 10–20 minutes; stops at the first failed Verify
```

| Phase | Creates / does | Verify line |
|---|---|---|
| `tokens` | (a terminal, not an agent) prompts for the four tokens with hidden input, verifies each, writes `apps/web/.provision.env` (0600) | `tokens ok — set: CLOUDFLARE_API_TOKEN, … → apps/web/.provision.env (0600)` |
| `preflight` | checks tools, tokens (environment, then the file) and accounts; resolves every custom host and the sending domain to a zone on the Cloudflare account (DNS readable by the token) — a missing zone fails with the registrar / add-site links; caches the four answers and the zone ids in `apps/web/.provision.json` (git-ignored, non-secret) | `preflight ok — app=… account=… neon=… resend=… zone=<zone> (<id>)` |
| `email create` | Resend domain, its DNS records in the Cloudflare zone, `EMAIL_FROM` in both tomls | `email create ok — domain=… zone=… records=… EMAIL_FROM="…"` |
| `neon` | Neon project (pg 17) + `staging` branch from the default branch, direct hosts, a password per branch; writes `[placement] region` (the project's region) and `DATA_JURISDICTION` (`eu` for an EU or UK region) into both tomls | `neon ok — production=<host> staging=<host> (SELECT 1 on both)` |
| `cloudflare <env> [--driver d]` | `cf-provision.sh <env> --apply`: KV, Queue, R2 (+ Hyperdrive under `postgres`); ids patched into the toml; `--driver` rewrites `DATABASE_DRIVER` and the `[[hyperdrive]]` block in both tomls | `cloudflare <env> ok — <toml> patched; REQUIRE_PROVISIONED=1 parity test passed for both tomls` (once both are done) |
| `migrate <env>` | `pnpm db:migrate:ci` against that branch; applied count == journal entries | `migrate <env> ok — n/n migrations applied on <host>` |
| `github <env>` | GitHub Environment + `DATABASE_URL`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` secrets (stdin) | `github <env> ok — environment <env> on <repo> has …` |
| `urls` | `APP_URL` + `routes` (custom host) or the `workers.dev` host in both tomls; parity test | `urls ok — staging=… production=…; parity test passed` |
| `deploy <env>` | `pnpm run deploy[:staging]` (under `neon` it puts the Worker's `DATABASE_URL` right after the first deploy), then `/api/health` and `/api/ready` | `deploy <env> ok — <url>/api/health ok (version …), /api/ready ok, deployments listed` |
| `secrets <env>` | `OAUTH_ENCRYPTION_KEY` (generated) + every optional secret exported or in `apps/web/.provision.env`, over stdin; under `neon` also `DATABASE_URL` (the pooled Neon URI; `--rotate` re-puts it) | `secrets <env> ok — wrangler secret list shows n secret(s): …` |
| `email verify <env>` | Resend verification (polls ≤ 10 min), a per-environment sending key into `RESEND_API_KEY`; under `EMAIL_SENDER = "cloudflare"` only checks the `EMAIL` binding is declared | `email verify <env> ok — domain=… verified, RESEND_API_KEY set, …/auth/methods reports magic link` |
| `all` | every phase in order (`--deploy staging` by default), then a close-out checklist | `all ok — n phases passed; deployed …` |

Close-out: sign in with the admin's magic link — with `SIGNUP_MODE=invite_only` the first login lands
on `/pending`; as the global admin create the first organisation at `/admin` — add OAuth redirect
URIs, commit the two tomls (ids and URLs are not secrets), push, `pnpm cli login --server <APP_URL>`.
Known limits: `.claude/skills/rf-provision/reference.md`. The manual sequence below is the reference for
what each phase does.

### 3.1 Accounts and access
1. Cloudflare account on **Workers Paid** (Workflows and `[limits]` need it, and Hyperdrive under
   `postgres` — Hyperdrive's plan availability has changed over time; the Hyperdrive create step
   reports if the plan refuses it) **with your domain as a zone on it** (registered there, or its nameservers moved — the two
   links at the top of Part 3): the custom-domain `routes` and the email DNS records live in that
   zone. Without one, both hosts are `workers.dev` and email is `--skip-email`. `pnpm web exec
   wrangler login`.
   Verify: `pnpm web exec wrangler whoami` prints the account, and the dashboard lists the domain
   as an active zone.
2. CI API token, account-owned (Manage Account → API Tokens), with the scopes in the token table
   above (`docs/DEPLOY.md` § Cloudflare API token scopes).
   Verify: `CLOUDFLARE_API_TOKEN=… pnpm web exec wrangler whoami` succeeds.
3. Neon: one project; branches `production` (main) and `staging` — create `staging` **before** the
   first migration, so each branch is migrated with its own password rather than inheriting a
   migrated main (the database's default owner role is kept on both). Record the **direct** and `-pooler` connection strings for each. Under `neon` the
   Worker gets the pooled one (3.5); under `postgres` Hyperdrive gets the direct host; `packages/kit-tools/src/database/migrate.ts` strips `-pooler` itself. Never put these strings in
   a file in this repo. Verify: `psql "<direct url>" -c 'select 1'` on both branches.

### 3.2 Provision Cloudflare resources
```bash
pnpm web provision:cloudflare staging --apply        # DATABASE_DRIVER = "neon" (the kit's tomls)
pnpm web provision:cloudflare production --apply
# tomls already on postgres (Hyperdrive needs the direct host):
NEON_DATABASE_URL='<staging direct url>' pnpm web provision:cloudflare staging --apply
```
`pnpm web provision:cloudflare` runs `packages/kit-tools/bin/cf-provision.sh` with `apps/web` as its
working directory (the script also `cd`s there itself, so `bash packages/kit-tools/bin/cf-provision.sh
staging --apply` from the root works too). It creates (or finds, by name) the resources: the KV
namespace `<APP>_RATE_LIMIT[_STAGING]`, the Queue `<app>-jobs[-staging]`, the R2 bucket
`<app>-files[-staging]` (the last two are name-referenced — nothing to paste) and, under
`postgres` only, the Hyperdrive config `<app>-<env>`. Switching the driver (the var and the
`[[hyperdrive]]` block, in both tomls) is `pnpm provision cloudflare <env> --driver neon|postgres`.
`--apply` writes the KV (and Hyperdrive) ids into the toml through
`packages/kit-tools/src/provision/patch-toml.ts` (byte-preserving; a DIFFERENT existing id is refused unless
`--force`); without it the script prints the ids and a `sed` line to run yourself. The Workflow
(`[[workflows]]` `AGENT_RUN_WORKFLOW`), the Workers AI binding (`[ai]`) and the DO need no create
step — `wrangler deploy` registers them — but the Workflow `name` is account-scoped: staging MUST be
`<app>-agent-run-staging` (`docs/DEPLOY.md`, "Account-scoped names").
Verify: `REQUIRE_PROVISIONED=1 pnpm web test:config` passes — no `<PLACEHOLDER>` left, every
account-scoped staging name ends in `-staging`, ids differ. Commit the tomls (ids are not secrets).

### 3.3 GitHub Environments and secrets
Repository → Settings → Environments → create `staging` and `production`. In **each**:

| Secret | Value |
|---|---|
| `DATABASE_URL` | that branch's Neon connection string (owner role; pooled or direct) |
| `CLOUDFLARE_API_TOKEN` | the token from 3.1 (may be shared) |
| `CLOUDFLARE_ACCOUNT_ID` | account id |

Verify: both environments list three secrets. Optionally add required reviewers to `production` if
your plan supports it; otherwise publishing the Release is the gate (3.6).

### 3.4 First deploy (the worker must exist before secrets can be set)
Actions → **Deploy** → Run workflow → environment `staging` (uses the ref you dispatch from). It
runs CI, the provisioned parity test, migrations against the staging branch, builds the UI and
deploys `wrangler.staging.toml` from inside `apps/web`. Runtime 500s are expected until 3.5.
Verify: the run is green; `pnpm web exec wrangler deployments list -c wrangler.staging.toml` shows it.

### 3.5 Worker secrets
**Under `neon`, first** put the Worker's database connection — the branch's **pooled** URI:
`printf '%s' "$POOLED_URL" | pnpm web exec wrangler secret put DATABASE_URL -c wrangler.staging.toml`
(`pnpm provision secrets <env>` does it from the Neon API). Then, for every other non-`[vars]` name
in `apps/web/.dev.vars.example` (skip `DATABASE_DRIVER` and `NEON_LOCAL_PROXY` — local only —
`DATABASE_URL` under `postgres`, which uses Hyperdrive, and `APP_DATABASE_URL` unless enabling RLS; the `OIDC_*` names other than
`OIDC_CLIENT_SECRET`, and `AUTH_OIDC_ONLY`, are `[vars]` — Part 2.3b):
```bash
# one per name: OAUTH_ENCRYPTION_KEY RESEND_API_KEY BOOTSTRAP_ADMIN_EMAILS GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET
#   MICROSOFT_CLIENT_ID MICROSOFT_CLIENT_SECRET OIDC_CLIENT_SECRET ANTHROPIC_API_KEY EMBEDDINGS_API_KEY LANGFUSE_PUBLIC_KEY LANGFUSE_SECRET_KEY
#   OTEL_EXPORTER_OTLP_HEADERS TYPESAFE_API_KEY R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY
printf '%s' "$OAUTH_ENCRYPTION_KEY" | pnpm web exec wrangler secret put OAUTH_ENCRYPTION_KEY -c wrangler.staging.toml
```
`wrangler secret put NAME` reads the value from stdin when stdin is not a terminal — pipe it with
`printf '%s' "$V"`, never `--body` or an argument, so the value stays out of argv and shell history
(interactively it prompts). `pnpm provision secrets <env>` does exactly this for every name exported
in the shell. Repeat without `-c` for production after its first deploy. Use different keys per
environment. `ANTHROPIC_API_KEY`, `EMBEDDINGS_API_KEY`, `TYPESAFE_API_KEY`, the two `LANGFUSE_*` keys and `OTEL_EXPORTER_OTLP_HEADERS` are optional
(Part 2.5/2.6): skip them and the features degrade as described there. `R2_ACCESS_KEY_ID` /
`R2_SECRET_ACCESS_KEY` are an R2 API token's key pair (`docs/DEPLOY.md` § Direct uploads): without
them uploads go through the Worker instead, capped at 10 MB a file deployed; locally they stay
blank.
Verify: `pnpm web exec wrangler secret list -c wrangler.staging.toml` shows the names;
`curl https://<staging-host>/api/health` returns ok, `curl https://<staging-host>/api/ready` returns
ok (it runs a query — a 503 there means the Worker cannot reach Neon: under `neon` a missing or
wrong `DATABASE_URL` secret, under `postgres` Hyperdrive pointing at the wrong host or SSL), and `/auth/methods` lists your providers. With `SIGNUP_MODE=invite_only` (the default) the
admin's first login lands on `/pending`; the first organisation is created at `/admin`.
Point the CLI at it: `pnpm cli login --server https://<staging-host>`.

### 3.6 Custom domains
Uncomment `routes = [{ pattern = "<host>", custom_domain = true }]` in each toml (staging host in
the staging file). Wrangler creates the DNS record on the next deploy. Set `[vars] APP_URL` to
`https://<host>` in the same file. Update OAuth redirect URIs (Part 2).
Verify: the host serves the app over HTTPS; the parity test still passes (`routes` may differ).

### 3.7 The release dance (every subsequent deploy)
1. Bump the **root** `package.json` `version` to `X.Y.Z`, add its section to your `CHANGELOG.md`,
   commit. (The `apps/*` versions are informational; one tag ships web and cli together.)
   *Kit repository only:* `pnpm kit:release X.Y.Z` does this step instead — it also folds the
   fragments in `docs/upgrades/unreleased/` and `docs/upgrades/unreleased.md` into
   `docs/upgrades/X.Y.Z.md` and stamps `.rocketflare.json`
   `kit.version`, and the deploy refuses a kit tag whose porting note is missing, because that note
   is how every copy absorbs the release. An app has neither the command nor the check.
2. `git tag X.Y.Z && git push origin X.Y.Z` → **staging** deploys (`deploy.yml`: CI gate — skipped
   when that commit already has a green CI run, or is a version-only bump over a parent that has
   one, so a commit is gated once → parity
   with `REQUIRE_PROVISIONED=1` → `pnpm db:migrate:ci` on the staging branch →
   `pnpm --filter @rocketflare/web build:staging` → `wrangler deploy -c dist/api/wrangler.json --var
   RELEASE_VERSION:X.Y.Z` through `wrangler-deploy.mjs`, which then reads the startup figure:
   docs/DEPLOY.md, "Worker startup"). The job fails if tag ≠ root version.
3. Check staging: `/api/health`, the version in the nav footer, the flow you changed.
4. `gh release create X.Y.Z --title X.Y.Z --generate-notes` → **production** deploys the release's
   tag with `wrangler.toml`. Publishing the Release is the promotion gate.

> [!IMPORTANT]
> **Deploying through a deployer (`DEPLOYER_URL` set)? Publish the draft — never create a release.**
> On that path staging leaves a **draft** release for the tag carrying `launch-bundle-X.Y.Z.tgz`,
> the exact bytes staging runs. Step 4 is then `gh release edit X.Y.Z --draft=false` (or Publish on
> the draft in GitHub's UI), and production deploys that bundle with no build. `gh release create`
> beside the draft deploys too, but from a fresh build of the tag — so Live no longer runs what
> Staging validated — and leaves the draft behind. No draft (an older tag, or the attach warned in
> the staging run): create the release as above; production builds. `docs/DEPLOYER.md` → Build
> once.

Verify: production `/auth/session` reports `releaseVersion: "X.Y.Z"`; `pnpm cli status` against it
prints the same version.

### 3.8 Rollback
- Fast: `pnpm web exec wrangler rollback [-c wrangler.staging.toml]` — redeploys the previous Worker
  version (code + bindings; **not** the database).
- Deliberate: re-run Actions → Deploy → `production` from the previous tag, or publish a Release on
  the previous tag again. Migrations are forward-only; write a compensating migration if a schema
  change must be undone.
Verify: `/auth/session` shows the expected version; `pnpm web exec wrangler tail` shows healthy requests.

### 3.9 What the parity test demands, in one place
`packages/kit-testkit/checks/config/wrangler-parity.test.ts` runs in `pnpm test` (placeholders allowed) and in
`deploy.yml` with `REQUIRE_PROVISIONED=1` (placeholders forbidden). It reads both tomls relative to
`apps/web` (not the process cwd), so it behaves the same from the root and from the package. It
requires: identical binding names and DO `class_name`s, `compatibility_date`/`flags`, `[limits]`,
`[triggers].crons`, `[assets]`, `[[migrations]]` and `[vars]` keys across both files; staging `name`
= production `name` + `-staging`; every Workflow `name`, queue `queue`, R2 `bucket_name` in staging
ends in `-staging` and differs from production; Hyperdrive/KV ids differ; a `[[hyperdrive]]` block
is in both files or neither, and never in a `neon` file. When you add a binding, add
it to both files, run `pnpm types`, and commit `apps/web/worker-configuration.d.ts`.
