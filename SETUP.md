# SETUP: step-by-step walkthrough

From a fresh copy to a configured, deployed app. Work through the parts in order. **Every step ends with a
verification: do not move on until it passes.**

- What the kit does: [`docs/CONCEPTS.md`](docs/CONCEPTS.md). Topology, secrets, releases and troubleshooting:
  [`docs/DEPLOY.md`](docs/DEPLOY.md). Renaming a fresh copy: [`.claude/skills/rf-adapt/adapting.md`](.claude/skills/rf-adapt/adapting.md) §1
- Every command runs from the repository root. `pnpm web <script>` runs an `apps/web` script and `pnpm cli …` the
  CLI. `wrangler` is run as `pnpm web exec wrangler …`; `pnpm exec wrangler` at the root does not exist
- `[ready]` works out of the box, `[config]` needs your configuration

**A missing prerequisite: install it, do not only report it.**

| Missing | Install |
|---|---|
| Node 26 | `nvm install` (it reads `.nvmrc`) or `fnm use --install-if-missing` |
| pnpm 10 | `npm i -g pnpm@<version>`, the version in `package.json`'s `packageManager`. Node 26 ships no corepack |
| Docker | macOS: `brew install colima docker && colima start`, or Docker Desktop. Linux: Docker Engine, with your user in the `docker` group |

**Windows (WSL2).** The bootstrap runs inside a WSL2 distro and needs three things there:

1. **A normal user.** A distro with only `root` is refused. In it: `adduser <name> && usermod -aG sudo <name>`;
   then in PowerShell `wsl -d <distro> -u <name>` (`wsl --manage <distro> --set-default-user <name>` makes it the
   default). Clone into the Linux home (`~`), not under `/mnt/c`.
2. **Docker Desktop's WSL integration.** Settings → Resources → WSL integration → turn on the distro → Apply, then
   **quit Docker Desktop and start it again**: restarting the distro is not enough. `docker version` in the distro
   must answer.
3. **Node 26 through a version manager.**
   `curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash`, open a new shell,
   `nvm install 26`.

`/bin/sh^M: bad interpreter` means a Windows copy of `node` or `pnpm` under `/mnt/c` is being used: install the
Linux one.

---

## Part 1: First run (local) `[ready]`

**The short way** does 1.1 to 1.7 and opens the browser signed in:

```bash
bash packages/kit-tools/bin/bootstrap.sh     # or /rf-setup in Claude Code
```

Once Node and pnpm are there, `pnpm bootstrap` is the same command. It prints one `✔ n/10 <step>` line for each of ten
steps, and a `✖` with a `fix:` hint on the first failure. Re-run it after a fix: it keeps every value you wrote.

| Flag | Effect |
|---|---|
| `--offline` / `--online` | run without Workers AI (no Cloudflare login) / turn it back on (1.6) |
| `--no-demo` | users and an API key, no populated workspace |
| `--no-plugins` | do not install `defaultPlugins` (1.4b) |
| `--no-dev` | stop after step 8 and print what to run next |
| `--no-open`, `--as <email>` | do not open the browser; sign in as another seeded user |
| `--db-url <url>`, `--driver neon\|postgres` | an existing Postgres instead of Docker; the local driver (1.4) |
| `--check` | the read-only check, `pnpm preflight` |
| `--yes`, `--verbose` | never ask: a missing Cloudflare login stops with exit 5; show each command's output |

For a coding sandbox only, never your own machine: `--no-install` skips step 2, `ROCKETFLARE_BOOTSTRAP_SKIP=<steps>`
leaves out any of `toolchain,install,secrets,database,migrate,plugins,seed,cloudflare`, and
`ROCKETFLARE_ALLOW_ROOT=1` lets it run as root.

Exit codes: `0` ok · `1` a step failed · `2` usage · `3` a prerequisite is missing · `4` another checkout holds the
port or container · `5` Cloudflare login needed.

The steps below are the same thing by hand.

### 1.1 Toolchain
```bash
node -v            # v26.x
pnpm -v            # 10.x
docker info >/dev/null && echo docker-ok
```
Verify: all three answer. `pnpm preflight` checks these, `.dev.vars`, Postgres, the Cloudflare login and the ports
without changing anything (exit 3 when something is missing).

### 1.2 Dependencies
```bash
pnpm install
```
Verify: `pnpm web exec wrangler --version` prints a version. An `@duckdb/node-api` peer warning is harmless.

### 1.3 Local secrets
```bash
cp apps/web/.dev.vars.example apps/web/.dev.vars
openssl rand -hex 32   # run twice: OAUTH_ENCRYPTION_KEY and INTERNAL_DISPATCH_SECRET in apps/web/.dev.vars
```
Both need 32 characters or more. Leave every optional key blank for now. `.dev.vars` is git-ignored; **never paste
another environment's credentials into it, not even as a comment.**
Verify: `pnpm preflight` reports no problem with `.dev.vars`.

### 1.4 Database
```bash
pnpm dev:db:up        # Postgres 17 + pgvector; writes its port to DATABASE_URL in apps/web/.dev.vars
pnpm web db:check     # connects and prints the server version and the driver
pnpm db:migrate       # the RLS role, the migrations, then the grants
```
Verify: `db:check` prints `Connected to … (postgres driver)`; `db:migrate` ends with the applied count.

**The port.** Each checkout has its own container and port. A fresh one takes the first free port from 5432 (never
5433, the test database). To choose: `pnpm dev:db:up --port 5682` or `DEV_DB_PORT=5682`. A port you chose is never
moved: when it is taken, `up` stops and names the holder. `pnpm dev:db:status` lists every dev database on the
machine, and `pnpm dev:db:down` stops this checkout's only.

**The driver.** `.dev.vars` sets `DATABASE_DRIVER=postgres` locally, whatever the tomls deploy. To run the deployed
Neon driver against the same database, `pnpm dev:db:up --neon` starts a Neon proxy in front of it and writes the
vars; `--postgres` switches back.

**No Docker: use an existing database**, such as a Neon branch:
```bash
bash packages/kit-tools/bin/bootstrap.sh --no-dev --db-url "postgresql://user:pass@ep-x.neon.tech/neondb?sslmode=require"
```
It writes the URL to `.dev.vars`, picks the `neon` driver for a Neon host and `postgres` for any other, migrates,
and seeds. The database needs the pgvector extension. **It seeds demo users into that database, so never give it
one that holds real data.** The URL, password included, stays in your shell history.

**After a schema change**, `pnpm db:generate` writes the migration and tries it on a scratch database. On a `✖`, fix
the new SQL file by hand (`.claude/rules/kit/database.md`), then `pnpm db:generate --check`.

### 1.4b Plugins `[ready]`
The bootstrap installs the plugins listed in `defaultPlugins` in `.rocketflare.json`: none in a fresh copy, so there
is nothing to do here. Add one before the seed if you want its demo data. Finding, adding and removing plugins: 2.7.
Verify: `pnpm plugin check` prints `✔ n plugin(s) check out`.

### 1.5 Seed
```bash
pnpm seed             # the organisation `acme`, its users, one API key
pnpm seed --demo      # the same, plus a populated workspace (what the bootstrap runs)
pnpm seed --feature <flag>                     # turn a feature flag on for the seeded organisation
pnpm seed --feature <flag>=off@<tenant-slug>   # or set it for another one (repeatable)
```
It creates `owner@`, `admin@` and `member@example.test`, an invitation for `invited@example.test` and the global
admin `admin@rocketflare.local` (its domain is `devAccountDomain` in `apps/web/src/brand.ts`). It is safe to re-run.
It writes to `DATABASE_URL` and refuses a database that is not on this machine unless `SEED_ALLOW_REMOTE=1`.
Verify: the output lists the users, and prints the key once, on the first run, on a line labelled `api key:`.

### 1.6 Run it
```bash
pnpm dev              # the UI and the Worker on http://localhost:3000
pnpm dev:stop         # stop this checkout's dev server
pnpm dev:status       # what is running, and who holds the port
```
Verify: `curl -s localhost:3000/api/health` answers `{"status":"ok",…}`. Open
`http://localhost:3000/login?as=owner@example.test` to sign in as a seeded user. The ordinary way also works: enter
the email at `/login`, copy the magic link from the `pnpm dev` output, open it and press **Sign in**.

**Port taken.** Set `DEV_PORT` in `apps/web/.dev.vars` or the shell, and change `APP_URL` in `.dev.vars` to the same
port: sign-in links, OAuth redirects and the CSRF check are built from it. Use your port for 3000 everywhere below.
`DEV_ALLOWED_HOSTS=a.example,b.example` makes the server answer for extra hostnames, such as a sandbox preview URL.
A second local host, such as a public site's, is `http://<name>.localhost:3000`: browsers resolve it to this machine,
and in development the origin check accepts it while `APP_URL` stays `http://localhost:3000`.

**This machine only.** In development, `POST /auth/dev-login` signs in any email address with no password, so the
server listens on `127.0.0.1`. `DEV_HOST=true` opens it to your network, for a phone or a sandbox preview.
**Anyone who can reach it can then sign in as anyone: use dummy data and unset it when done.**

**Cloudflare login and Workers AI.** Everything runs locally except Workers AI, which calls Cloudflare and is billed
to the logged-in account (a free account is enough). The first `pnpm dev` asks for `pnpm web exec wrangler login`.
To work without it, `pnpm bootstrap --offline` sets `DEV_WORKERS_AI=off` in `.dev.vars`, and `--online` sets it
back. Chat then needs a key (2.5). Do not comment the `[ai]` block out of a toml for this.

**Cookies.** The local session cookie is `dev-session-<port>`, not the deployed `__Host-session`. With `curl`, keep a
cookie jar (`-c`, `-b`) rather than naming it.

**Query devtools** are off unless `VITE_QUERY_DEVTOOLS=on` is in `apps/web/.env.local`.

### 1.7 CLI first run
With `pnpm dev` running, in a second terminal:
```bash
pnpm cli login --server http://localhost:3000   # opens the browser: sign in, pick the organisation, confirm
pnpm cli whoami
```
`login` listens on `127.0.0.1:8765–8770`, and stores an API key named `cli:<hostname>` in
`~/.rocketflare/config.json` (mode 0600).
Verify: `whoami` prints your email, the organisation and a key prefix; `pnpm cli members list --json` prints JSON.

**No browser** (CI, an agent): set `ROCKETFLARE_API_KEY` and `ROCKETFLARE_URL` instead of logging in. Create the key
in Settings → API keys. Locally you can also sign in through `/auth/dev-login` with a cookie jar and
`POST /auth/cli/confirm` with `{"redirectUri":"http://127.0.0.1:8765/callback"}`: the answer's `redirectTo` carries
the key as `key=`.

### 1.8 Tests
```bash
pnpm test             # every suite, on the Postgres at :5433, started with Docker when none answers
pnpm test api|ui|config|driver [file…]   # one suite
```
Verify: every project is green. The parity test passes with the tomls' placeholder ids: they are refused only with
`REQUIRE_PROVISIONED=1` (Part 3). A kit package's own tests: `pnpm test --kit <folder>`.

Every checkout on the machine shares the test server on :5433, with a database of its own there, named from its path.
`pnpm test:db:prune` drops those of removed checkouts. Heavy runs wait for each other on a machine-wide lock; two runs
in one checkout share a database, so run one at a time.

With no Docker, run a Postgres 17 with pgvector where `apps/web/.env.test` connects, with a user that may create
databases and roles; the settings worth copying are in `apps/web/docker-compose.test.yml`. Or
`TEST_DATABASE_BRANCH=gate-<name>-<n>` and `TEST_DATABASE_ENDPOINT=<the URL's ep-… id>` run the whole
suite on a throwaway Neon branch. Tests refuse any other remote database, because setup truncates every table.

### 1.9 The gate
```bash
pnpm gate
```
Verify: exits 0. Run it before a push (after a change to documents alone `pnpm gate --changed` is enough, and says so): CI runs the same command after a secrets scan. `typecheck` regenerates `apps/web/worker-configuration.d.ts`; commit it if it changed.

Other commands, from the workspace root:

```bash
pnpm gate --failed · pnpm test --failed   # only what the last full run left failing
pnpm test --kit <folder>                  # a kit package's own tests, after editing it (the gate never runs them)
pnpm kit:verify · pnpm kit:upgrade        # the kit files the app edited / plan a later release (/rf-upgrade)
pnpm eval [suite]                         # real-model evals, never in the gate (/rf-evals)
pnpm startup                              # the Worker's start-up time
pnpm map next                             # a build in progress: its next step (pnpm map --help)
pnpm examples · pnpm examples add <id>    # the kit's worked examples (packages/kit-examples) / copy one in as the app's domain
```

### 1.10 Public URL via tunnel `[ready]` (optional)
For OAuth callbacks, emailed links or webhooks to your laptop.

> **While the tunnel runs, your development instance is on the public internet, dev sign-in included.** Anyone who
> learns the hostname can sign in as any user, the global admin included, read the whole local database, create API
> keys and spend whatever keys `.dev.vars` holds. Use dummy data, keep real provider keys out of `.dev.vars` while
> it is up, and stop it (Ctrl-C) as soon as you are done.

```bash
pnpm web cfld setup   # once: picks a Cloudflare zone, stores apps/web/.cfld.json (git-ignored)
pnpm dev:tunnel       # serves port 3000 at that hostname, with APP_URL set to it
```
It uses the `cloudflared` on your PATH, or downloads one on the first run. It always serves port 3000, whatever
`DEV_PORT` says (the port is `cfld.port` in `apps/web/package.json`), and needs no `DEV_HOST`. `.dev.vars` does not
change.
Verify: the printed `https://…` host opens the app. Add that host to each OAuth app's redirect URIs (Part 2) to test
them. `pnpm cli login --server https://<tunnel-host>` works through it too.

---

## Part 2: External services `[config]`

None of these blocks local development: each says what happens without it. **Secrets go in `apps/web/.dev.vars`
locally and `wrangler secret put` deployed (3.5). A `[vars]` entry goes in both `apps/web/wrangler.toml` and
`apps/web/wrangler.staging.toml`.**

### 2.1 Email
`EMAIL_SENDER` in `[vars]` names the one sender, `resend` (the default) or `cloudflare`. Comparison and switching:
`docs/DEPLOY.md`, "Email sender".

**Resend:**
1. resend.com → Domains → add your sending domain and the DNS records it shows.
2. resend.com → API Keys → a key with **Sending access** → `RESEND_API_KEY`, a secret.
3. `EMAIL_FROM` in `[vars]`: `App <noreply@mail.example.com>`, an address on that domain.

`pnpm provision all` does these three for a deployed app (Part 3).

**Cloudflare Email Sending:**
1. Cloudflare dashboard → onboard the sending domain for Email Sending. It must be a zone in the Worker's account, on
   Cloudflare DNS. `pnpm provision` does not do this.
2. In both tomls, set `EMAIL_SENDER = "cloudflare"` and add the binding:
   ```toml
   [[send_email]]
   name = "EMAIL"
   ```
3. `EMAIL_FROM` in `[vars]`: an address on that domain.

**Replies:** `EMAIL_REPLY_TO = "help@example.com"` in `[vars]`, under either sender, when nobody reads the `EMAIL_FROM`
mailbox. Unset: a reply goes to `EMAIL_FROM`.

Keep `EMAIL_SENDER=resend` in `.dev.vars`: under `cloudflare` the local server simulates the binding and never shows
you the sign-in link.

Absent: mail is logged, not sent (in production, without the sign-in link). Verify: request a magic link, and it arrives.

### 2.2 Google OAuth
1. Google Cloud Console → APIs & Services → OAuth consent screen: External; scopes `openid`, `email`, `profile`
   only. **Publish** it: while it is in *Testing* only listed test users can sign in.
2. Credentials → Create credentials → OAuth client ID → Web application. Add a redirect URI for every origin you use,
   exactly: `http://localhost:3000/auth/google/callback`, `https://<staging-host>/auth/google/callback`,
   `https://<app-host>/auth/google/callback`.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, both secrets.

Absent: no button. Verify: "Continue with Google" signs you in. The redirect URI is built from `APP_URL`; there is no
variable for it.

### 2.3 Microsoft OAuth (Entra ID)
1. Azure Portal → App registrations → New registration. Account type: any organisational directory and personal
   accounts.
2. Redirect URI, type Web: `{APP_URL}/auth/microsoft/callback` for each origin, as in 2.2.
3. Certificates & secrets → New client secret. Set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`, both secrets.

Accounts match on the user principal name, not the `mail` attribute, and only when the directory has verified that
domain. A personal Microsoft account (outlook.com, hotmail.com) cannot prove its address, so its first sign-in answers
`email_unverified`: the person signs in another way, then links Microsoft in their account settings.

Absent: no button. Verify: the round trip.

### 2.3b Sign in with any OIDC issuer (Keycloak, Okta, Entra single-tenant, Auth0…)
One issuer per deployment, beside the buttons above or instead of them.

1. At the issuer, create a web client using the authorization-code flow, confidential or public (PKCE, no secret).
   Redirect URI: `{APP_URL}/auth/oidc/callback` for each origin. Post-logout redirect URI, if it asks:
   `{APP_URL}/login?signedOut=1`.
2. Set these. `OIDC_CLIENT_SECRET` is a secret; the others are `[vars]`, with commented templates in both tomls.

   | Name | Value |
   |---|---|
   | `OIDC_ISSUER` | the `issuer` in `<issuer>/.well-known/openid-configuration`, **exactly**, trailing slash included |
   | `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | from the client; no secret for a public one |
   | `OIDC_LABEL`, `OIDC_SCOPES` | optional: the button's text, and the scopes (`openid email profile`) |
   | `OIDC_TRUST_EMAIL` | `true` accepts an issuer that sends no `email_verified`. **Only for an issuer that controls the email claim**: with any other, a person can claim someone else's address and sign in as them |
   | `AUTH_OIDC_ONLY` | `true` turns every other sign-in method off, magic links included. Invitations still work |

3. Issuer notes:

   | Issuer | `OIDC_ISSUER` | Also |
   |---|---|---|
   | Keycloak | `https://<host>/realms/<realm>` | "Client authentication" on for a confidential client |
   | Okta | `https://<org>.okta.com`, or `https://<org>.okta.com/oauth2/default` | app type Web, grant Authorization Code |
   | Entra ID, single tenant | `https://login.microsoftonline.com/<tenant-id>/v2.0` | Token configuration → add the optional `email` claim. It sends no `email_verified`, so set `OIDC_TRUST_EMAIL=true` |
   | Auth0 | `https://<tenant>.auth0.com/` with the trailing slash | Regular Web Application |

Absent: no button. Verify: `/auth/methods` shows `"oidc"`; the button signs you in; signing out returns to
`/login?signedOut=1`. A user who already exists is linked by verified email.

### 2.3c IdP-managed tenancy (`OIDC_MANAGED_TENANCY=true`)
For an identity service that decides which organisations a person may use, and in which role. Each sign-in then sets
the person's organisations, memberships and global-admin role from the id_token, and `SIGNUP_MODE` is not consulted.
A membership the issuer granted is read-only in the app (409 `idp_managed`), and its holder signs in through OIDC only;
a member added by hand works as ever. Between sign-ins, an older event never overwrites a newer change.

1. Set up 2.3b. `TENANCY_MODE` must be `multi`.
2. Have the service put the person's organisations in the id_token. `id` is the organisation's stable id; `slug` is
   optional:
   ```json
   { "orgs": [{ "id": "org_123", "name": "Acme", "slug": "acme", "role": "admin" }] }
   ```
3. Set these in `[vars]`:

   | Name | Value |
   |---|---|
   | `OIDC_MANAGED_TENANCY` | `true` |
   | `OIDC_ORGS_CLAIM` | the claim's name, default `orgs` |
   | `OIDC_ROLE_MAP` | `issuerRole:appRole` pairs, such as `org_admin:admin,org_member:member`; default `admin:admin,member:member`. The app role is `admin`, `member` or one the app declares with `idp` (`.claude/skills/rf-how-do-i/roles.md` §5), never `owner`. An organisation whose role is not in the map is skipped |
   | `OIDC_ADMIT_CLAIM` | optional: a boolean claim that admits a person with no organisation |
   | `OIDC_GLOBAL_ADMIN_CLAIM` | optional: a boolean claim that makes the person a global admin while it is true |
   | `OIDC_SESSION_MAX_AGE_DAYS` | default 7, at most 30: every session ends this long after sign-in, so the claims are read again |

4. Optional, for changes between sign-ins: give the service `{APP_URL}/api/identity/events` as its webhook URL, and
   set its signing secret (`whsec_…`) as `IDENTITY_WEBHOOK_SECRET`, a secret. Keep `OIDC_SESSION_MAX_AGE_DAYS` no
   longer than the service keeps an undelivered event. **Without it, someone removed at the service keeps access until
   their session ends.**
5. Once everyone signs in this way, set `AUTH_OIDC_ONLY=true`.

> **Before turning this on for an app that already has organisations**, compare slugs. An organisation not yet linked
> whose slug equals the claim's `slug` becomes that issuer organisation's, data included. Where the slugs differ, the
> first sign-in creates an empty duplicate: link the real one first, in Admin → the organisation → **Identity provider
> org**. An admin or member added by hand whom the claims also name becomes issuer-managed, and loses access when the
> claims stop naming the organisation. An `owner` is left alone.

**Amazon Cognito**: a Pre Token Generation Lambda writes the claims, and one that throws sends the person to
`/login?error=no_access`. Register `{APP_URL}/login?signedOut=1` as the app client's sign-out URL.

An organisation created this way has no owner: a global admin does what only an owner may.

Absent: claims are ignored, and `/api/identity/events` answers 404. Verify: sign in as a person with one organisation;
`/auth/session` shows it with the mapped role.

### 2.4 First admin
`BOOTSTRAP_ADMIN_EMAILS=you@example.com` (comma-separated, a secret) makes those people global admins at their first
verified sign-in. Without one, every new person waits on `/pending` with nobody to approve them
(`SIGNUP_MODE=invite_only`, the default); the way out is one
`UPDATE users SET is_global_admin = true WHERE email = '…'`.
Verify: `/admin` opens.

### 2.4b Only your organisation's addresses (`ALLOWED_EMAIL_DOMAINS`)
`ALLOWED_EMAIL_DOMAINS=acme.com,acme.co.uk` in `[vars]` lets only those domains sign in, by any method, or be invited.

- The match is exact: `acme.com` does not admit `eu.acme.com`
- `BOOTSTRAP_ADMIN_EMAILS` addresses always get in
- With Google, the account must belong to a listed Workspace; with Microsoft, the directory must have verified the
  domain. A personal account using a company address is refused
- **Turning it on does not end anyone's session.** It stops the API keys and AI-client connections of people outside
  it; to sign them out now, block them in `/admin`

- It covers people who register or are invited on a public site too. `PUBLIC_SITE_ANY_EMAIL_HOSTS=portal.acme.com`
  lets any address in on the hosts it lists, and there alone. `pnpm preflight` names the hosts that lack it

Absent: every domain. Verify: a magic link asked for at another domain never arrives, and inviting one is refused.

### 2.4c Who joins a single tenant as admin (`TENANT_ADMIN_EMAILS`)
Only with `TENANCY_MODE=single`. `TENANT_ADMIN_EMAILS=ada@acme.com,bob@acme.com` makes those people `admin` when they
first join; everyone else joins as `member` (`.claude/skills/rf-how-do-i/roles.md` changes that).

- It decides the first join only: change someone who is already a member in Settings → People
- It admits nobody by itself: `SIGNUP_MODE` and `ALLOWED_EMAIL_DOMAINS` still apply
- With `SIGNUP_MODE=open`, an account with no membership (made before the tenant existed, or while sign-up was
  closed) joins at its next sign-in. A person who left or was removed does not: invite them back
- The app refuses to start with it under `multi`, or for an address outside `ALLOWED_EMAIL_DOMAINS`

Set it in `[vars]`, or as a secret to keep the addresses out of git.
Verify: a listed person's first sign-in shows them as Admin in Settings → People.

### 2.4d Who creates organisations (`TENANT_CREATION`)
Only with `TENANCY_MODE=multi`. By default anyone signed in may create an organisation, up to
`MAX_OWNED_TENANTS_PER_USER` (10), which is also the most one person may create in a day. `TENANT_CREATION = "admin_only"` in `[vars]` leaves that to global admins. The app
refuses to start with it and `SIGNUP_MODE=open` together.
Verify: a member's organisation switcher offers no "Create organisation"; a global admin's does.

### 2.5 AI: chat, agents, knowledge
**It works with nothing configured**, on Workers AI through the `[ai]` binding. The first of these that exists is
used: the model assigned in Settings → Agent models, the organisation's provider in Settings → AI, the platform
`ANTHROPIC_API_KEY`, Workers AI.

> **Workers AI calls are billed to the Cloudflare account**, in development too: 10,000 free neurons a day, then
> metered. For zero spend, remove the `[ai]` block from **both** tomls: chat then answers 503 until a key or provider
> exists.

| To use | Do |
|---|---|
| Workers AI | nothing |
| One key for every organisation | `ANTHROPIC_API_KEY`, a secret. The model is `claude-haiku-5-5`; another is `AI_PLATFORM_CHAT_MODEL` in `[vars]`, a Claude model id the kit has a price for (`MODEL_PRICES`): any other stops the app from starting |
| An organisation's own key | Settings → AI → add a chat provider: label, provider, model, key. **Test connection**, then save. The key is encrypted with `OAUTH_ENCRYPTION_KEY` and never shown again |
| A local server (Ollama, vLLM) | Settings → AI → a chat provider of type `openai_compatible`, base URL **with `/v1`** (`http://localhost:11434/v1`), and any text as the key |

Verify: Settings → AI shows which model chat uses, and `/chat` answers.

**Documents and search** also need nothing: embeddings (`@cf/baai/bge-m3`), file conversion and reranking use the same
binding. An organisation's own embeddings or reranker provider (Settings → AI) comes first. `EMBEDDINGS_API_KEY`
(OpenAI), a secret, is used only where there is no `[ai]` binding. Without `[ai]`, uploading a PDF or Office file answers 503.
Verify: upload a small PDF on `/documents`, watch it reach `Indexed`, and find a phrase from it on `/search`.

**Spending caps.** None is set by default. Each is USD per UTC day in `[vars]`, except the two per-run ones:

| Name | Caps |
|---|---|
| `AGENT_RUN_MAX_TOKENS`, `AGENT_RUN_MAX_COST_USD` | one agent run |
| `AGENT_TENANT_DAILY_COST_USD` | one organisation's agent runs |
| `CHAT_TENANT_DAILY_COST_USD`, `CHAT_USER_DAILY_COST_USD` | the kit's chat, per organisation and per person |
| `KNOWLEDGE_TENANT_DAILY_COST_USD` | one organisation's knowledge work. Only fact extraction and contextual prefixes pause at it; indexing and search never do |

While any daily cap is set, a model the deployment pays for must have a price in the kit's table: an unpriced one is
refused before the call. An organisation's own key is its own spend and is never refused.

Settings → Usage shows what was spent.

**Contextual search** writes a line placing each passage in its document, one model call per passage. Turn on
**Admin → Feature flags → Contextual search**, and point the `knowledge-context` prompt at a cheap model in Settings →
Agent models. For documents already indexed, an admin opens **Search** and clicks **Add context**.
Verify: Settings → Usage shows `knowledge.context` rows.

**Knowledge facts** are typed facts read from documents, with conflicts sent to a person. Two things turn them on:

1. **A registered entity type.** The kit registers none: add one to a domain's `knowledgeEntityTypes`.
   How to choose and describe its keys: `.claude/rules/kit/knowledge-facts.md`.
2. **The flag**: a global admin turns facts on for everyone, or for one organisation, in **Admin → Feature flags →
   Knowledge facts**. An organisation then has **Settings → Facts**, which shows what facts are collected about and what
   they cost, and where its admins may turn them off for themselves. While the flag is off the page is not there.

Extraction then calls a chat model for each section of every new or changed document, so set
`KNOWLEDGE_TENANT_DAILY_COST_USD` first. It is the organisation's chat model, or the platform's; on Workers AI with
nothing chosen it is DeepSeek V4.1 Flash, because the default chat model misses facts. Another is assigned to the
`knowledge-extract` prompt in Settings → Agent models. Documents stored before facts were on, or read by another model
or for older fact types, are read when an admin asks: **Settings → Facts → Read documents**, or **Read all again** for
every one. Whoever may edit a document reads that one again from its Facts tab. Past the daily cap they wait for the
next day.
Verify: upload a document naming one of your entities, then open Knowledge → **To review**, or ask chat about it.

**Decisions** (typed questions an agent asks, and whether two facts agree) are answered by the first of these there is:
a decision provider added in Settings → AI, TypeSafe's Jev when `TYPESAFE_API_KEY` (a secret) is set, Cloudflare's Clef
through the Workers AI binding, and the chat model, whose probabilities are its own estimate. Clef needs no key, is
billed as Workers AI use and sees the text of the question. `PLATFORM_DECISIONS_ENGINE = "chat"` turns it off. A model
an organisation assigns to the `agent-decide` or `knowledge-decide` prompt is used before Clef.

**Agent runs** use the `AGENT_RUN_WORKFLOW` binding, already in both tomls. Verify: **Agents → Summarise text**, paste
a paragraph, run it, and it finishes with a summary. To see a run stop and ask a person:

1. Run it again with **Index the result for search** on. It stops at a question, and Agents shows a badge of 1.
2. Answer it from a second browser signed in as `admin@example.test`, then from the first. One answer wins, and the
   other is told somebody else answered.
3. The run finishes, and the document is on `/documents` once.

### 2.6 Tracing
Nothing to set up: every chat turn, agent run and tool call is recorded in the app's own database.
```bash
pnpm cli traces list                  # newest first; --agent chat · --status error · --run <id>
pnpm cli traces show <traceId|runId>  # the span tree: model, tokens, latency
```
Prompts and answers are recorded only with `OBSERVABILITY_CAPTURE_CONTENT=true`. **They are people's data: leave it
off in production unless you have decided to keep them.** Sending traces to Langfuse, Phoenix or a collector:
`docs/DEPLOY.md`, "Tracing".
Verify: send a chat message, and `traces list` shows it.

### 2.6b Evals
Optional, and it spends tokens: `/rf-evals`, or `.claude/skills/rf-evals/reference.md`, "Setup".

### 2.7 Plugins `[ready]`
Check what is published before building a feature: `pnpm plugin list --available`, or https://rocketflare.dev/plugins.
`/rf-plugin add <id>` drives an install. By hand:
```bash
pnpm plugin add <id>             # prints the plan and stops
pnpm plugin add <id> --apply     # copies it in and wires it
pnpm db:generate --name plugin-<id>-<version> && pnpm db:migrate
```
**A plugin gets full access to the Worker and the database: read the plan as you would a pull request.** Then do the
plan's numbered steps. `pnpm provision cloudflare <env>` writes the bindings, crons and vars it declares into both
tomls (`docs/DEPLOY.md`, "Plugin and app resources"). What a plugin itself needs is in its own README,
`packages/plugin-<id>/README.md`: analytics, connectors, inbound email, public sites and SAML or SCIM sign-in are all
plugins.

```bash
pnpm plugin list                 # what is installed, and from where
pnpm plugin check                # audit them
pnpm plugin remove <id> --apply  # then pnpm db:generate && pnpm db:migrate; read the DROP TABLEs first
```
To install one on every fresh clone, list it in `defaultPlugins` in `.rocketflare.json`
(`.claude/skills/rf-plugin/reference.md`). Writing one: `/rf-plugin`.

### 2.8 Feature flags `[ready]`
As a global admin, **Admin → Feature flags** sets a flag on, off or to a percentage, and forces it for one
organisation.

`FEATURES_ENABLED` in `[vars]` lists the `environmentGated` flags a deployment ships at all: one not named there is
off, whatever the page says. Locally, `.dev.vars` must name them too. `FEATURES_DISABLED` is the kill switch: a flag
named there is off for every organisation and person, gated or not, whatever the page says (`mcp,integrations` keeps the
MCP server and integrations out of a deployment); set it in both tomls. Adding a flag: `features` in a unit's shared contract (`packages/kit-examples/src/example-hr/shared/index.ts`).
Verify: `pnpm cli features list --json` prints the flags in effect.

### 2.9 Rebrand checklist
[`.claude/skills/rf-adapt/adapting.md`](.claude/skills/rf-adapt/adapting.md) §1.

### 2.10 MCP server: let AI clients connect `[ready]`
The app is an MCP server at `<APP_URL>/mcp` (`docs/CONCEPTS.md` §19), off in each organisation until its admin
turns it on: as an owner or admin, **Settings → MCP server**, turn it on, choose which tools are offered (read-only ones by
default) and who may connect (everyone by default). For new organisations to start with it on, compose
`createMcpConfig({ MCP_ENABLED_DEFAULT: true })` in `apps/web/src/config.ts`.

Connecting Claude, Claude Code or ChatGPT, testing through the tunnel (**read the warning in 1.10 first**) and every
error: `/rf-mcp`, or `.claude/skills/rf-mcp/SKILL.md`. Rate limits and retention are the `MCP_*` vars in
`packages/kit-mcp/src/config.ts`.
Verify: `curl -si -X POST <APP_URL>/mcp` answers 401 with a `WWW-Authenticate` header. A 404 means `FEATURES_DISABLED`
names `mcp`, or a global admin turned the flag off (**Admin → Feature flags**).

---

## Part 3: Cloudflare deploy `[config]`

Two environments, staging and production, each with its own toml, Worker and Neon branch. Reference for everything
here: [`docs/DEPLOY.md`](docs/DEPLOY.md).

**First, three accounts you create yourself:**

1. **Cloudflare** on **Workers Paid**, with your domain on the account:
   [registered there](https://dash.cloudflare.com/?to=/:account/domains/register), or
   [added as a site](https://dash.cloudflare.com/?to=/:account/add-site) with its nameservers moved. With no domain,
   use `--staging-host workers.dev --production-host workers.dev --skip-email`. Production then needs Google, Microsoft
   or OIDC sign-in: it never logs a magic link.
2. **Neon**; the free tier is fine. Another Postgres: `--database url` on every command below
   (`docs/DEPLOY.md`, "Database host").
3. **Resend**; the free tier is fine. Not needed with `--skip-email` or `EMAIL_SENDER = "cloudflare"` (2.1).

**Then the scripted way**, `/rf-provision` in Claude Code, or by hand:

```bash
gh auth login && pnpm web exec wrangler login      # browser steps, in your own terminal
pnpm provision tokens                              # hidden prompts → apps/web/.provision.env (git-ignored, 0600)
pnpm provision preflight --region aws-eu-west-2 --domain mail.example.com \
  --staging-host staging.example.com --production-host app.example.com --admin-email you@example.com
pnpm provision all                                 # 10–20 minutes; deploys staging, and production with --deploy both
```

- **Never paste a token into a chat, and never put one in `.dev.vars`**: `pnpm dev` loads that file into the Worker.
  An exported variable of the same name wins over `.provision.env`. `tokens` shows where to create each; their scopes
  are in `docs/DEPLOY.md`, "Cloudflare API token scopes"
- **Choose the database region near your users: it cannot be changed.** An EU or UK region also keeps stored files in
  Cloudflare's `eu` jurisdiction (`docs/DEPLOY.md`, "Data residency")
- `--driver postgres` deploys through Hyperdrive instead of Neon's driver, `--envs production` leaves staging out, and
  `--skip-email` leaves Resend out. Every flag: `pnpm provision --help`
- `all` stops at the first failure. Fix it and run it again: each phase finds what it already made.
  **`--rotate` is not a retry**: it replaces `OAUTH_ENCRYPTION_KEY`, and every stored AI key and OAuth token becomes
  unreadable. To change the key without losing them, put the old one in `OAUTH_ENCRYPTION_KEY_PREVIOUS` first: values
  open under either key and the nightly job re-seals them under the new one

`all` runs these phases, and each runs alone as `pnpm provision <phase> [env]`:

| Phase | Does |
|---|---|
| `preflight` | checks the tools, the tokens, and that each host and the sending domain is on the Cloudflare account. Saves your answers in `apps/web/.provision.json` (no secrets) |
| `email create` | the Resend domain, its DNS records, `EMAIL_FROM` |
| `database` | on Neon, the project, its `staging` branch and a password for each; under `--database url`, checks yours. `[placement]` and `DATA_JURISDICTION` in both tomls |
| `cloudflare <env>` | 3.2 |
| `migrate <env>` | the migrations, on that branch |
| `github <env>` | 3.3 |
| `urls` | `APP_URL` and `routes` in both tomls (3.6) |
| `deploy <env>` | the first deploy, then `/api/health` and `/api/ready` |
| `secrets <env>` | 3.5 |
| `email verify <env>` | waits for Resend to verify the domain, then gives the Worker its own sending key |

**Close out** with the checklist it prints: sign in with the admin's magic link (it lands on `/pending`; create the
first organisation at `/admin`), add the OAuth redirect URIs, **commit both tomls**, and
`pnpm cli login --server <APP_URL>`.

The sections below are the same work by hand, then the release steps.

### 3.1 Accounts and access
1. `pnpm web exec wrangler login`. Verify: `pnpm web exec wrangler whoami` prints the account, and the dashboard shows
   the domain as an active zone.
2. A token for CI: dashboard → Manage Account → API Tokens, with the scopes in `docs/DEPLOY.md`, "Cloudflare API token
   scopes". Verify: `CLOUDFLARE_API_TOKEN=… pnpm web exec wrangler whoami` succeeds.
3. Neon: one project with branches `production` (the default) and `staging`. Create `staging` **before the first
   migration**, and give each branch its own password. Copy each branch's **direct** and **pooled** (`-pooler`) URL,
   and never write one to a file in the repository. Verify: `psql "<direct url>" -c 'select 1'` on both.

### 3.2 Provision Cloudflare resources
First, in **both** tomls: set `DATA_JURISDICTION` (`"eu"` for an EU or UK database). **It is fixed once the bucket
exists** (`docs/DEPLOY.md`, "Data residency"). Replace `mode` under `[placement]` with `region = "aws:<region>"`, the
database's region.
```bash
pnpm web provision:cloudflare staging --apply
pnpm web provision:cloudflare production --apply
```
For `DATABASE_DRIVER = "postgres"`, including a Postgres that is not Neon, it also creates the Hyperdrive config and
needs that database's **direct** URL:
```bash
DATABASE_DRIVER=postgres DIRECT_DATABASE_URL='<direct url>' pnpm web provision:cloudflare staging --apply
```
It finds or creates the KV namespace, the jobs queue, its dead-letter queue and the R2 bucket, and writes the ids into
the toml. Without `--apply` it prints the ids for you to paste. It refuses to replace a different id already there:
pass `--force` only when you know the old resource is gone. The Workflow, the Durable Object and Workers AI need no
create step. It does not set `R2_ACCOUNT_ID`, the buckets' CORS rule (both for direct uploads) or a plugin's bindings:
`pnpm provision cloudflare <env>` does.
Verify: `REQUIRE_PROVISIONED=1 pnpm web test:config` passes. Commit the tomls: ids are not secrets.

### 3.3 GitHub Environments and secrets
Repository → Settings → Environments → create `staging` and `production`. In **each**:

| Secret | Value |
|---|---|
| `DATABASE_URL` | that branch's connection string, as its owner role |
| `CLOUDFLARE_API_TOKEN` | the token from 3.1 |
| `CLOUDFLARE_ACCOUNT_ID` | the account id: Workers & Pages → Overview |

Verify: both list three secrets. Add required reviewers to `production` if your plan has them.

A private repository's CI gets two cores. For four: `docs/DEPLOY.md`, "Use four cores".

### 3.4 First deploy
The Worker must exist before it can hold secrets. Actions → **Deploy** → Run workflow → environment `staging`.
Verify: the run is green, and `pnpm web exec wrangler deployments list -c wrangler.staging.toml` shows it. The app
answers 500 until 3.5.

### 3.5 Worker secrets
Pipe each value in, so it stays out of your shell history. Leave out `-c …` for production:
```bash
printf '%s' "$VALUE" | pnpm web exec wrangler secret put <NAME> -c wrangler.staging.toml
```

| Secret | When |
|---|---|
| `DATABASE_URL` | always under `neon`: the branch's **pooled** URL. Never under `postgres` |
| `OAUTH_ENCRYPTION_KEY`, `INTERNAL_DISPATCH_SECRET` | always: `openssl rand -hex 32` each, **different in each environment** |
| `OAUTH_ENCRYPTION_KEY_PREVIOUS` | only while rotating `OAUTH_ENCRYPTION_KEY`: the key being replaced. Values open under either key and the nightly `rotateIntegrationSecrets` and `resealDepartureKeys` jobs re-seal them under the new one; drop it once a run reports nothing failed. Never in a toml |
| `BOOTSTRAP_ADMIN_EMAILS` | always (2.4) |
| `RESEND_API_KEY` | under `EMAIL_SENDER = "resend"` (2.1) |
| the rest | as you use them: 2.2 to 2.6, and `R2_ACCESS_KEY_ID` with `R2_SECRET_ACCESS_KEY` for uploads over 10 MB (`docs/DEPLOY.md`, "Direct uploads") |

**Integrations.** Three optional `[vars]` entries, in neither toml unless you change them. `INTEGRATIONS_RETENTION_DAYS`
(default 30): how long the nightly task keeps each connection's daily call counters; health reads only the last day.
`INTEGRATIONS_REFRESH_CLAIM_SECONDS` (default 30): how long one caller's token refresh blocks the others, so a caller
that died holding it is outlasted; raise it only if a vendor's token endpoint is slower.
`INTEGRATIONS_OUTBOUND_MAX_FAILURES` (default 10): how many deliveries of an outbound webhook may fail in a row before
the kit turns it off for the organisation and tells its admins.
**To rotate `OAUTH_ENCRYPTION_KEY`:** put the old value in `OAUTH_ENCRYPTION_KEY_PREVIOUS`, set the new one, deploy, and
drop the previous one once the nightly `rotateIntegrationSecrets` run reports nothing failed or remaining. It re-seals
only integrations' credentials, and `resealDepartureKeys` the keys to deleted accounts' departures: any other value sealed under the old key (a stored AI key) opens while the previous key
is set, and is written under the new one the next time it is saved.
**Register the callback with each vendor app.** Every integration's OAuth and consent flow returns to
`<APP_URL>/api/integrations/callback` (for example `https://app.example.com/api/integrations/callback`, and
`http://localhost:3000/api/integrations/callback` locally): add it as a redirect URI on the operator's app and
tell an organisation that brings its own app to do the same.

An integration's operator app (`<NAME>_CLIENT_ID`, `<NAME>_CLIENT_SECRET`) is two secrets named by its scaffold
(`pnpm integration new <id> --auth oauth2`), which also writes them, commented, into `apps/web/.dev.vars.example`.

`pnpm provision secrets <env>` does this for every name exported or in `apps/web/.provision.env`, and generates the
two keys. It does not copy `IDENTITY_WEBHOOK_SECRET` or `TENANT_ADMIN_EMAILS`: put those by hand.

Verify: `https://<staging-host>/api/health` answers `"status":"ok"`, `/api/ready` answers `"status":"ready"`, and
`/auth/methods` lists your providers. A 503 from `/api/ready` means the Worker cannot reach the database: the
`DATABASE_URL` secret under `neon`, the Hyperdrive host under `postgres`.

### 3.6 Custom domains
In each toml, uncomment `routes = [{ pattern = "<host>", custom_domain = true }]` and set `APP_URL` to
`https://<host>`. The next deploy creates the DNS record: delete an existing CNAME at that host first. Add the host
to each OAuth app's redirect URIs.
Verify: the host serves the app over https. Several hosts on one Worker: `docs/DEPLOY.md`, "Zone, DNS and multiple
hosts".

### 3.7 The release dance (every later deploy)
1. Set `version` in the **root** `package.json` to `X.Y.Z`, add its section to `CHANGELOG.md`, commit and push.
2. `git tag -m "Release X.Y.Z" X.Y.Z && git push origin X.Y.Z` deploys **staging**. A tag that differs from the root
   version fails.
3. Check staging: `/api/health`, `/api/ready`, the version in the nav footer, and what you changed.
4. `gh release create X.Y.Z --title X.Y.Z --generate-notes` deploys **production**. Publishing the Release is the
   promotion.

> **With a deployer (`DEPLOYER_URL` set), publish the draft instead of creating a release.** Staging leaves a draft
> release holding the exact build it runs: `gh release edit X.Y.Z --draft=false`. A new release beside the draft
> deploys a fresh build that staging never ran. With no draft, create the release as above
> (`.claude/skills/rf-provision/deployer.md`, "Build once").

Verify: production's `/auth/session` reports `releaseVersion: "X.Y.Z"`.

### 3.8 Rollback
`docs/DEPLOY.md`, "Rollback". **A rollback never touches the database**: undo a schema change with a new migration.
Verify: `/auth/session` shows the expected version.
