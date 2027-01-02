# DEPLOY: topology, resources, secrets and releases

The reference for a deployed app. The steps to follow, in order, are `SETUP.md` Part 3. Rules for editing a toml, a
binding, a Workflow or a queue: `.claude/rules/kit/cloudflare.md`.

`wr` below stands for `pnpm --filter @rocketflare/web exec wrangler`: wrangler runs in `apps/web`, and
`pnpm exec wrangler` at the root does not exist. Only `apps/web` is deployed. CI builds the CLI (`apps/cli`) and does
not publish it.

**Contents:** [Elsewhere](#running-somewhere-other-than-cloudflare) · [Topology](#topology) ·
[Data residency](#data-residency) · [Database driver](#database-driver) ·
[Wrangler anatomy](#wrangler-anatomy-two-files-one-shape) · [Resources](#resources-per-environment) ·
[Direct uploads](#direct-uploads) · [Hosts](#zone-dns-and-multiple-hosts) · [Crons](#crons) ·
[Email](#email-sender) · [Inbound email](#inbound-email) · [Names](#account-scoped-names) ·
[CPU limits](#limits-cpu_ms) · [Secrets](#secrets-model) · [Neon](#neon-project-branches-hosts) ·
[CI/CD](#cicd-flow) · [Token scopes](#cloudflare-api-token-scopes) · [Observability](#observability) ·
[Tracing](#tracing) · [Troubleshooting](#troubleshooting) · [Rollback](#rollback)

## Running somewhere other than Cloudflare

Rocketflare runs on Cloudflare only: realtime, queues, workflows, files, rate limits, cron and the default AI are
Cloudflare services.

To run on your own servers or another cloud, use **[Rocketpod](https://github.com/rocketflare-dev/rocketpod)**, the
container fork: Node, Postgres for everything, S3, Docker Compose and Helm. It often lags behind Rocketflare, so check
its changelog for the features you need before choosing it.

## Topology

```
 tag X.Y.Z ─► <app>-staging  (wrangler.staging.toml)     Release published ─► <app>  (wrangler.toml)

 One Worker per environment: the API, the UI, jobs, cron, inbound email, NotificationsHub, AgentRunWorkflow

   neon:      DATABASE_URL secret, pooled host  ─► that environment's Neon branch
   postgres:  HYPERDRIVE binding, direct host   ─► any Postgres
```

Workers Paid is required: Workflows and `[limits]` need it, and Hyperdrive may.

**Placement puts requests near the database.** A page makes several queries in turn, so a Worker far from its database
pays that distance each time. `pnpm provision database` writes `[placement] region = "aws:<region>"` into both tomls from
the database's region. For a database that is not on AWS, write it by hand (`aws:`, `gcp:` or
`azure:`): it replaces `mode = "smart"`, which may never decide on a quiet app. Check it on a deployed response: the
`cf-placement` header reads `remote-<colo>` when placed.

**The relay puts background work there too.** Cloudflare places only `fetch`. A queue job or a cron tick starts
anywhere, so the Worker hands each one to its own `fetch`, `POST /__internal/dispatch`, over the `SELF` service
binding. It needs all three:

- the `SELF` binding in each toml, naming that toml's own Worker
- the `INTERNAL_DISPATCH_SECRET` secret, which `pnpm provision secrets <env>` generates
- `"/__internal"` and `"/__internal/*"` in `[assets] run_worker_first`. Without them every relayed job and tick fails
  with a 405

Without the binding or the secret, the work runs where it started, with slow queries. A relayed tick runs under a
request's CPU limit (30 s by default), so a heavy task sends its work to `JOBS_QUEUE`. Inbound email is not relayed.

## Data residency

**The kit stores the database in the region you choose, and files, KV and the realtime hub in the jurisdiction
`DATA_JURISDICTION` names. It promises nothing about where data is processed.** Placement is for speed and is not a
residency control.

`DATA_JURISDICTION` is in `[vars]`, the same in both tomls: `eu`, `us`, `fedramp` or blank. `pnpm provision database`
writes `eu` for an EU or UK AWS region and blank for another AWS one; off AWS, set it yourself. **A bucket or a namespace cannot change jurisdiction
once created**: choose the region before provisioning. Cloudflare's `eu` does not name the UK, and
`aws-eu-west-2` (London) is not in the EU: check which one your contract means.

| Part | Where it is | What you control |
|---|---|---|
| Postgres | its region | the region |
| `FILES` (R2), `RATE_LIMIT_KV`, a plugin's buckets and namespaces | inside `DATA_JURISDICTION`. Cached KV copies may leave it | the jurisdiction, at creation |
| `NotificationsHub` | inside `DATA_JURISDICTION`; it stores nothing | the same var |
| A request | TLS ends near the user; the Worker runs there or where placement puts it | Regional Services (Enterprise), on a custom domain only |
| A queue job, a cron task | starts anywhere, then runs where requests do (the relay) | nothing: Regional Services does not cover them |
| An inbound email | anywhere | nothing |
| A queued message, a Workflow step's result | not documented | keep content out: the kit's hold ids and statuses only |
| Hyperdrive's read cache, Workers Logs (full URLs, query strings included) | not documented | nothing documented |
| Workers AI, a model provider, the email sender, a tracing backend | theirs | which one you use |

### Moving an existing app into a jurisdiction

For an app whose storage was created before its `DATA_JURISDICTION` was set. One environment at a time, staging first:

1. **Create the bucket**: `wr r2 bucket create <app>-files[-staging] --jurisdiction eu`, and each plugin's bucket. If
   the name is refused, copy into a temporary bucket, delete the original, create it in the jurisdiction and copy back.
2. **Copy the objects** with rclone and one R2 API token: the source remote on
   `https://<account>.r2.cloudflarestorage.com`, the target on `https://<account>.eu.r2.cloudflarestorage.com`, then
   `rclone copy src:<bucket> dst:<bucket>` and `rclone check`. Files uploaded meanwhile land in the old bucket: pause
   uploads, or copy again after step 5.
3. **Create the KV namespace**: `wr kv namespace create <APP>_RATE_LIMIT[_STAGING]_EU --jurisdiction eu`, and put its
   id in that toml's `RATE_LIMIT_KV`. There is nothing to copy.
4. **Edit both tomls**: `DATA_JURISDICTION = "eu"` in `[vars]` and `jurisdiction = "eu"` on every `[[r2_buckets]]`.
   Then `pnpm types`.
5. **Deploy**, then run `pnpm provision cloudflare <env>` to put the CORS rule on the new bucket.
6. **Once the app reads its files**, empty and delete the old bucket (`wr r2 bucket delete <name>`), delete the old
   namespace (`wr kv namespace delete --namespace-id <old id>`), and rename the new one so provisioning finds it:
   `wr kv namespace rename --namespace-id <new id> --new-name <APP>_RATE_LIMIT[_STAGING]`.

## Database driver

`DATABASE_DRIVER` in `[vars]` picks how the Worker reaches Postgres. Missing means `postgres`; a fresh copy's tomls
say `neon`. Locally `.dev.vars` overrides it. How the two differ for code:
`packages/kit-core/src/db/README.md`.

| | `neon` | `postgres` |
|---|---|---|
| Reaches | Neon only, over HTTPS and WebSocket | any Postgres, through Hyperdrive |
| The Worker holds | the `DATABASE_URL` secret, the **pooled** URL | the `[[hyperdrive]]` binding, on the **direct** host |
| `[[hyperdrive]]` block | in neither toml: a deploy naming a missing id is refused | in both |
| Read cache | none | none: `pnpm provision` creates the config with it off, and the kit sends nothing it would answer |
| Connections one request may open | one | five, for reads started together |
| Limit | none | one Hyperdrive config per environment, 100 per account on Workers Paid |

**Choose** `neon` for a Neon database, above all with many apps in one account. Choose `postgres` for any other
Postgres.

### Database host

`pnpm provision --database <host>` says where the databases are. It is remembered in `apps/web/.provision.json`, so on
another machine pass it again.

| | `neon` (the default) | `url` |
|---|---|---|
| For | Neon | any other Postgres that Hyperdrive reaches: AWS, Google Cloud, Azure, Supabase, PlanetScale |
| Provisioning makes | the project, a branch per environment, the passwords | nothing: you make two databases |
| It needs | `NEON_API_KEY` | `PROVISION_DATABASE_URL_STAGING` and `_PRODUCTION` in `apps/web/.provision.env` |
| Driver | either | `postgres` |
| `--rotate` | resets the passwords | hands Hyperdrive the URL in the file, after you change the password |

Under `url`, each string is the database's **direct** host with `?sslmode=require`, never a transaction pooler, as the
user that will own the tables. `pnpm provision database` connects and names what is missing: Postgres 17, `vector` and
`pg_trgm`, and the right to create roles, which row-level security needs. Of the
hosts other than Neon, only PlanetScale has been deployed on. A database only a private network reaches needs Hyperdrive set up by
hand.

**Not D1.** It is SQLite: it has no interactive transactions, documents no row-level security and no vector search, holds
10 GB a database and takes 100 parameters a query. The kit's tables, queries and tenant isolation rest on Postgres.

**Three stores are called `DATABASE_URL`**: the Worker secret (`neon`, pooled), the GitHub Environment secret (the
migrations, direct or pooled) and `.dev.vars` (the local database). Never copy one into another.

**Switching a live deployment to `neon`**, one environment at a time, staging first:

1. `pnpm provision secrets <env> --driver neon` sets the `DATABASE_URL` secret, which a `postgres` Worker ignores.
2. `pnpm provision cloudflare <env> --driver neon` rewrites **both** tomls. Commit them.
3. `TEST_DATABASE_BRANCH=gate-<name>-<n> TEST_DATABASE_ENDPOINT=<the URL's ep-… id> DATABASE_URL=… pnpm test` runs the
   whole suite under `neon`, on a throwaway Neon branch you delete afterwards: it truncates every table.
4. Deploy, check `/api/ready`, and compare response times before production.
5. **Keep the Hyperdrive configs for about a week**: rolling back to a `postgres` version needs its config to exist.

**To `postgres`**: `pnpm provision cloudflare <env> --driver postgres`, commit, deploy. First check that `[placement]`
in both tomls names the database's `region`, not `mode = "smart"`: a statement costs more round trips here than under
`neon`, so work that runs far from the database slows down more.

## Wrangler anatomy: two files, one shape

`apps/web/wrangler.toml` is production and `apps/web/wrangler.staging.toml` staging. Each is complete, because
`[env.*]` does not inherit bindings. `packages/kit-testkit/checks/config/wrangler-parity.test.ts` compares them on
every `pnpm test`; with `REQUIRE_PROVISIONED=1`, as in a deploy, it also refuses a `<PLACEHOLDER>` id.

| Must differ | Must be the same |
|---|---|
| `name`: `<app>`, `<app>-staging` | `main`, `compatibility_date`, `compatibility_flags` |
| `routes`, `workers_dev` | every binding name, `class_name`, `[[migrations]]`, `[[send_email]]`, `[ai]`, `[images]` |
| `[vars]` values | `[vars]` keys, and the value of `DATA_JURISDICTION` |
| Hyperdrive and KV ids | `[limits]`, `[placement]`, `[observability]`, `[assets]`, `[triggers] crons` |
| Workflow, queue, bucket and dataset names | `[[hyperdrive]]`: in both, or in neither |

`run_worker_first` in `[assets]` must hold every path prefix the Worker answers. An app that never provisions one
environment, or places the two differently, says so with its reason in `apps/web/src/kit-checks.ts`
(`unprovisionedEnvironments`, `wranglerParity`).

## Resources per environment

`pnpm provision cloudflare <env>` finds or creates these by name and writes their ids into the toml; by hand,
`SETUP.md` 3.2. **Nothing is ever deleted for you.**

| Resource | Binding | Production name (staging adds `-staging`) |
|---|---|---|
| KV | `RATE_LIMIT_KV` | `<APP>_RATE_LIMIT` (`_STAGING`) |
| Queue | `JOBS_QUEUE` | `<app>-jobs`. `<app>` is `slug` in `apps/web/src/brand.ts`: the consumer ignores any other queue |
| Dead-letter queue | none | `<app>-jobs-dlq`, which holds each job that failed every retry. **Never bind a consumer to it.** It must exist before the deploy |
| R2 | `FILES` | `<app>-files` |
| Hyperdrive (`postgres` only) | `HYPERDRIVE` | `<app>-production`, `<app>-staging` |

**A deploy registers these from the toml**, with nothing to create: the `AgentRunWorkflow` Workflow
(`AGENT_RUN_WORKFLOW`, named `<app>-agent-run`), the `NotificationsHub` Durable Object (`NOTIFICATIONS_HUB`), Workers
AI (`AI`), static assets (`ASSETS`), the Worker's binding to itself (`SELF`), the rate limiters
(`RATE_LIMIT_<limit>_PER_MINUTE`; they do not appear in Cloudflare's dashboard) and `CF_VERSION_METADATA`. To cap how many
agent runs execute at once in the account, add `concurrency = { limit = N }` to `[[workflows]]` in **both** tomls: a
deploy without it removes the cap.

### Plugin and app resources

A plugin never edits a toml. `pnpm provision cloudflare <env>` reads what each installed plugin declares in its
`plugin.json` and:

- writes its bindings, crons, path prefixes and non-secret vars into **both** tomls. `pnpm provision declarations`
  does this part alone, with no token
- creates its KV namespaces, queues and buckets for that environment, named `<app>-<id>-<name>[-staging]`
  (`<APP>_<ID>_<NAME>[_STAGING]` for KV). The other environment keeps a placeholder until you run it there
- writes its Workflows and Durable Objects, with a migration tag `plugin-<id>-v1`, which the deploy registers

**Removing a plugin leaves its resources.** Deleting its Durable Object class is a step you take by hand, a
`[[migrations]]` entry with `deleted_classes`: **it destroys everything stored there.**

**Secrets.** A plugin's are declared in its `plugin.json`. The app's own, and a domain's, are declared in
`.rocketflare.json`, names and descriptions only:

```json
"secrets": [{ "name": "PAYMENTS_API_KEY", "description": "the payment provider's key; checkout answers 503 without it",
              "required": true, "unit": "billing" }]
```

`pnpm provision secrets <env>` reads each value from `apps/web/.provision.env` or a hidden prompt, never from an
exported variable, and fails while a `required` one is missing. `unit` is optional and names the domain that reads it.
A name the kit uses, a provisioning token's name, or a well-known credential name such as `GITHUB_TOKEN` or `AWS_*` is
refused; allow one of the well-known names in `allowedSecretNames`.

## Direct uploads

Optional. Without it, uploads go through the Worker and a file is at most 10 MB. With it, the browser and the CLI send
files straight to R2, up to each upload target's own limit.

`pnpm provision cloudflare <env>` already sets `R2_ACCOUNT_ID` and `FILES_BUCKET_NAME` in `[vars]` and the CORS rule on
each bucket. You add the key pair:

1. Dashboard → R2 → Manage API tokens → Create API token: permission **Object Read & Write**, limited to **this
   environment's buckets**, a plugin's included. One token per environment.
2. Put its `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in `apps/web/.provision.env`, and run
   `pnpm provision secrets <env>`.

To rotate: create the new token, put both secrets, then delete the old one. Leave them blank locally.

## Zone, DNS and multiple hosts

`pnpm provision urls` writes `APP_URL` and `routes` from the hosts you gave. It never drops an entry or changes a route
you wrote by hand.

- **Each host needs a zone in the Worker's own Cloudflare account**, though not the same zone. The API token needs the
  zone scopes on every one of them
- **One host is a custom domain** (`custom_domain = true`): the deploy creates its DNS record and certificate. Delete
  an existing CNAME there first, or the deploy fails
- **Several hosts on one zone must be zone routes, never several custom domains**:
  `{ pattern = "<host>/*", zone_name = "<zone>" }` over a **proxied** DNS record (`AAAA 100::` where there is none).
  Two custom domains share a connection, and the browser gets a bare 403 from Cloudflare for the second one, with
  nothing in any log and no fault in a private window
- An active `routes` line turns the `workers.dev` address off

**A plugin that serves public sites** (the `sites` plugin) names a var listing its hosts. `--production-site-hosts` and
`--staging-site-hosts` take its value, and `urls` then writes the app and every site host as zone routes with their DNS
records. It refuses while the app itself is on `workers.dev`. After changing the var, run `pnpm provision urls` and
deploy. Under `TENANCY_MODE=multi` an entry can name its organisation by id, `www.example.com=<tenant id>` or
`www.example.com=<tenant id>:<site>`, when the plugin supports it: a rename cannot move the host to another
organisation. `pnpm gate` fails on a host listed twice, by one plugin or two, and on the app's own. Removing a host
from the var does not remove its route: delete that line too, or the host shows the app.

While such a plugin is installed, `[assets]` sends every path but `/assets/*` and `/site-assets/*` to the Worker.
Removing it restores the earlier lines; when `pnpm plugin check` then names a missing prefix, run
`pnpm provision cloudflare <env>`.

## Crons

A task runs when its expression is in `[triggers] crons` of both tomls and a unit declares a task under the same one.
Adding one: `.claude/rules/kit/cloudflare.md`.

| Expression | What it does |
|---|---|
| `0 4 * * *` | deletes what is past its retention: sessions and links, traces, events, unconfirmed uploads, sent email, agent transcripts, the audit record, MCP calls, integrations' daily call counters. The periods are the `*_RETENTION_DAYS` vars |
| `16 * * * *` | settles agent runs whose Workflow instance was lost, and sends reminders for waiting questions; for integrations, settles each connection's health state, probes the idle ones and sends expiry reminders. Hourly, so an idle Neon compute can suspend |

An installed plugin adds its own. Firing one locally: `.claude/rules/kit/cloudflare.md`, "Running the entry points
locally".

## Email sender

`EMAIL_SENDER` in `[vars]` names the one service that sends the app's email. Missing means `resend`. Setting either up:
`SETUP.md` 2.1.

| | `resend` | `cloudflare` |
|---|---|---|
| Sends through | Resend's API | Cloudflare Email Sending, the `EMAIL` binding |
| The Worker holds | the `RESEND_API_KEY` secret | no key; `[[send_email]]` in both tomls |
| Sending domain | verified at Resend, any DNS | onboarded in the Worker's account, on Cloudflare DNS |
| `pnpm provision` | `email create`, then `email verify <env>` | only checks that the binding is declared, not that the domain is onboarded |

**There is no fallback**: a failed send is logged and retried, never sent through the other one. With no key or
binding, mail is logged instead of sent, except the sign-in link in production.

**Switching to `cloudflare`**: set it up as `SETUP.md` 2.1 says, with the var in the staging toml first. Deploy, request
a magic link, then production.

Switching back is the var and a deploy. Keep the Resend domain verified until you are sure: a new Cloudflare account has
a daily sending quota, and past it nobody gets a sign-in link.

## Inbound email

The Worker's `email` entry hands each message to the installed plugin that claims the address, and bounces the rest.
The kit claims none, so this matters only with such a plugin: the `inbox` plugin, whose `/inbox` skill drives the setup.

No toml declares inbound mail. Route it in the dashboard, once per environment:

1. The zone → **Email** → **Email Routing** → enable. For a subdomain, add it under **Settings → Subdomains**: it must
   have no MX records of its own.
2. **Routing rules → Create address** → action **Send to a Worker** → that environment's Worker. Turn on
   **subaddressing** in Settings if senders will use `name+tag@`.
3. Send a test message and watch `wr tail`. `email: no handler for this recipient` means routing works and no plugin
   claims the address.

A message is at most 25 MiB. Sending one to the local server: `.claude/rules/kit/cloudflare.md`.

## Account-scoped names

A Workflow, a queue, a bucket and an Analytics Engine dataset are named per Cloudflare **account**. **If staging and
production share a Workflow name, one environment's runs execute in the other, against its database, and nothing
errors.** So every such name in `wrangler.staging.toml` ends in `-staging`; `binding` and `class_name` stay the same.
Two apps in one account need different names too. `wr workflows list` shows which Worker owns each name.

## Limits: `cpu_ms`

`[limits] cpu_ms` bounds CPU per request and per Workflow step: 30 s by default, 300 s at most. The kit ships it
commented out. A step that processes many items can exceed it while mostly waiting. Raise it in **both** tomls, or
split the step.

## Secrets model

| Kind | Where | Names |
|---|---|---|
| Non-secret config | `[vars]` in both tomls, committed and public. Every var is documented beside its schema, with its default, in `packages/kit-{core,ai,agents,mcp}/src/config.ts` | Identity of the app: `APP_ENV`, `APP_URL`, `APP_NAME`, `APP_TAGLINE`, `APP_LOGO_URL`, `APP_FAVICON_URL`, `LOGIN_PANEL_ART`, `NO_INDEX`, `LOG_LEVEL`. Platform: `DATABASE_DRIVER`, the storage jurisdiction ("Data residency"), `R2_ACCOUNT_ID`, `FILES_BUCKET_NAME`, `EMAIL_SENDER`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `FEATURES_ENABLED`, `FEATURES_DISABLED`, `TENANT_SCOPE_MODE`. Who gets in: `TENANCY_MODE`, `SIGNUP_MODE`, `TENANT_CREATION`, `ALLOWED_EMAIL_DOMAINS`, `PUBLIC_SITE_ANY_EMAIL_HOSTS`, `TENANT_ADMIN_EMAILS` (or a secret), `AUTH_OIDC_ONLY`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_LABEL`, `OIDC_SCOPES`, `OIDC_TRUST_EMAIL`, `OIDC_MANAGED_TENANCY` and its claims (`SETUP.md` 2.3c). Limits and caps: `AGENT_MAX_TURNS`, `AGENT_MAX_OUTPUT_TOKENS`, `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`, `AGENT_INTERRUPT_TIMEOUT`, `CHAT_MAX_OUTPUT_TOKENS`, `PUBLIC_BODY_MAX_BYTES`, `REGISTRATION_EMAILS_PER_TENANT_PER_DAY`, the spending caps (`SETUP.md` 2.5), the retention and MCP vars. Tracing: `OBSERVABILITY_PRESET`, `OBSERVABILITY_CAPTURE_CONTENT` and the rest of "Tracing" below. Set by the deploy, never by hand: `RELEASE_VERSION`, `DEPLOYMENT_ID` |
| Worker secrets | `wrangler secret put` per Worker; `apps/web/.dev.vars` locally | `SETUP.md` 3.5 |
| CI secrets | the GitHub Environments | `SETUP.md` 3.3 |
| Provisioning tokens | `apps/web/.provision.env` (git-ignored, 0600), or exported | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `NEON_API_KEY`, `NEON_ORG_ID` (only when the key belongs to several organisations), the full-access `RESEND_API_KEY`. **Never in `.dev.vars`** |
| Resource ids | the tomls, committed | Hyperdrive and KV ids are not secrets |

- To set a var the tomls do not list, add its key to **both**. A name that is missing takes its default
- **Use different secrets in each environment**
- **Replacing `OAUTH_ENCRYPTION_KEY` outright makes every stored AI key and OAuth token unreadable** ("Rollback"); to
  rotate without loss, keep the old value in `OAUTH_ENCRYPTION_KEY_PREVIOUS` until the nightly run has re-sealed
  integrations' credentials (`SETUP.md`, "Integrations"). Rotating
  `INTERNAL_DISPATCH_SECRET` only makes jobs in flight retry
- The page's `<title>` and description come from `APP_NAME` and `APP_TAGLINE` in `wrangler.toml` at build, whatever
  the environment
- `NO_INDEX = "true"`, as staging has, covers what the Worker answers. Static files take theirs from a `_headers` file
  in `apps/web/src/ui/public/`. `robots.txt` must allow crawling, or a crawler never sees the noindex
- The SPA shell and static files are answered before the Worker runs, so their CSP, `X-Frame-Options` and the other
  security headers come from `apps/web/src/ui/public/_headers`, which the build copies into `dist/ui`. Keep it equal
  to what the Worker sends: an origin added through `cspSources` goes in its policy too, and the `shell-headers` kit
  check fails with the lines to write. `pnpm dev` (Vite) does not apply it; `wrangler dev` over a build does
- Keep `AGENT_INTERRUPT_TIMEOUT` below the 30 days Cloudflare keeps a waiting Workflow

## Neon: project, branches, hosts

- One project, a branch per environment, and **a password per branch**: with a shared one, a leaked string opens both.
  Use separate projects when the environments must be isolated from each other
- Hyperdrive takes the direct host because it is a pooler itself ("Database driver" says which host each driver uses)
- Migrations and the RLS role run on the direct host. `db:migrate` strips `-pooler` itself, so either URL works in the
  GitHub secret
- Never run the tests against a real branch: they truncate every table, and refuse any remote database but a throwaway
  one you name (`SETUP.md` 1.8)

## CI/CD flow

| Event | Runs |
|---|---|
| pull request | `ci.yml`: the secrets scan, then `pnpm gate --pull-request`: the full gate, or fewer tests for documents and versions alone (below) |
| push to `main` | the same, without `pnpm gate` when the same files already passed it |
| tag `X.Y.Z` | `deploy.yml` → **staging** |
| GitHub Release published | `deploy.yml` → **production**, from the release's tag. It does not run the gate again |
| Actions → Deploy → Run workflow | either environment, from the ref you pick |

A deploy checks that the tag equals `version` in the **root** `package.json`, installs, runs the parity test with
`REQUIRE_PROVISIONED=1`, migrates, builds, and uploads. The migration comes before the code, so **a migration must work
with the version that is still running**: remove a column one release after the code stops using it.

- **A commit is gated once.** Staging skips the gate when that commit already has a green CI run, or only changes the
  root version and its parent has one. Staging never deploys without a green run
- **The same files are gated once.** Merging a pull request that was up to date with `main` changes no file, so `main`
  takes that run's verdict, in about a minute. If `main` had moved, or the record is over 7 days old, it runs the gate.
  Running the job again by hand always does
- **A pull request of documents or a release's version skips most tests**: Markdown outside the code, the pages and
  pictures in `docs/`, `version` in a `package.json`. Lint, typecheck, the build and the tests that read those files
  still run, the log says what was skipped, and `main` then runs every test. Any other file in the change, or a
  document the app's code names (it may ship), means the full gate
- **Production does not check for one**: a dispatch to production, or a Release on a tag staging never ran, deploys
  untested code
- **`[skip ci]` on a commit also stops its tag from deploying.** Start it by hand:
  `gh workflow run deploy.yml --ref X.Y.Z -f environment=staging`
- **Keep `ci.yml` one job that runs the gate**, so that green there means what green means on your machine
- **Runners**: every job uses the repository variable `RF_RUNNER`, or `ubuntu-latest`. Set it only to a label some
  runner answers: any other queues forever. A pull request from a fork always runs on `ubuntu-latest`, so a stranger's
  code never reaches a runner of yours. A runner without Docker needs a Postgres 17 with pgvector where
  `apps/web/.env.test` connects
- **Use four cores.** `ubuntu-latest` has them in a public repository and two in a private one. There, an owner of an
  organisation on GitHub Team or Enterprise makes a four-core Linux runner in the organisation's Actions settings, lets
  the repository use it, and sets `RF_RUNNER` to its name: `gh variable set RF_RUNNER --body <name>`. It costs twice as
  much a minute. A personal account or the Free plan has no larger runner: leave `RF_RUNNER` unset
- **Plugins need no CI of their own in the app**: their files are committed, so the gate covers them
- **Never move a released tag**: the deployment history is the tags
- From a laptop, `pnpm run deploy[:staging]` builds and deploys. `pnpm deploy`, without `run`, is pnpm's own command
  and deploys nothing. It neither migrates nor runs the gate

### Deploying through an external deployer

With the repository variable `DEPLOYER_URL` set, CI holds no Cloudflare token and no database credential, and promoting
is publishing the draft release staging left (`SETUP.md` 3.7). The contract, and what to configure:
`.claude/skills/rf-provision/deployer.md`.

### Bundle size

Cloudflare limits the Worker's compressed size. After `pnpm build`,
`gzip -c apps/web/dist/api/worker.js | wc -c` is the entry's compressed size. A deploy refused for size, or a build
that warns about UI size, is usually one new dependency: load it with a dynamic `import()`
(`.claude/rules/kit/worker-startup.md`).

### Worker startup

Cloudflare refuses an upload whose start-up takes more than 1 s of CPU (error 10021). **One upload's figure varies 2 to
4 times for the same build**, so a build near the limit passes today and fails tomorrow. Each deploy prints one line and
never fails on it:

| Line | Meaning |
|---|---|
| `✔ Worker startup: N ms` | fine |
| `⚠ … above 50% of the 1000 ms limit` | the highest of this Worker's last 5 uploads is over 500 ms. CI keeps no history and reads the one upload |
| `✖ Worker startup went over …` | refused. A retry may pass; the margin is the real problem |

On the last two, run `pnpm startup --cloud` (the median and maximum of 8 uploads to a throwaway Worker), find what is
heavy with `pnpm startup`, and follow `.claude/rules/kit/worker-startup.md`. The external deployer's path does not read
the figure.

**Do not move `compatibility_date` to 2026-11-17 or later without setting a module registry flag**: the date alone
switches the registry, and the new one starts this bundle slower. Move when `pnpm startup --cloud --registry new` reads
no worse than `--registry legacy`.

## Cloudflare API token scopes

Dashboard → Manage Account → API Tokens. An account-owned token is not tied to a person, so prefer it for the GitHub
secrets. One token may serve both environments, but **limit it to this one account**.

| Scope | Permission |
|---|---|
| Account, **Edit** | Workers Scripts (it covers Workflows and Durable Objects), Workers KV Storage, Queues, Workers R2 Storage; Hyperdrive under `postgres` |
| Account, **Read** | Workers AI, Account Analytics |
| Zone, **Edit** | DNS, on the zone of each host and of the sending domain |
| For custom domains | Zone: Workers Routes, **Edit**, and Zone, **Read** |
| For `EMAIL_SENDER=cloudflare` | Email Sending, **Edit** |

## Observability

| To see | Use |
|---|---|
| Live logs | `wr tail [-c wrangler.staging.toml] [--status error]` |
| Past logs | dashboard → the Worker → Logs. They record each request's URL without its query string, which can hold a sign-in link's token (`redact_query_string = true` in both tomls: keep it), and its headers, so treat access to them as sensitive. On a busy app, lower `head_sampling_rate` in both tomls rather than turn invocation logs off |
| What is deployed | `wr deployments list` |
| Jobs that failed every retry | dashboard → Queues → `<app>-jobs-dlq[-staging]` → Messages |
| An agent run | `pnpm cli traces show <runId>`, or `wr workflows instances describe <app>-agent-run[-staging] <instanceId>`. The instance id is `agent_runs.instance_id`: the run's id, or `<runId>-r1` and on after a restart |
| Model calls | `pnpm cli traces list`; spend in Settings → Usage |

A run whose instance was lost is settled when somebody opens it, or by the hourly cron.

## Tracing

Every environment records traces in its own database, kept `OBSERVABILITY_SPAN_RETENTION_DAYS` (14). A backend is an
addition, one per deployment. Vars go in **both** tomls; keys and headers are secrets.

| Backend | Set |
|---|---|
| Langfuse Cloud | the `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` secrets, nothing else |
| Langfuse, self-hosted | those two, and `LANGFUSE_BASE_URL = "https://langfuse.example.com"` |
| Phoenix | `OBSERVABILITY_PRESET = "phoenix"`, `OTEL_EXPORTER_OTLP_ENDPOINT = "https://phoenix.example.com"`. Locally: `docker run -p 6006:6006 arizephoenix/phoenix`, with `http://localhost:6006` in `.dev.vars` |
| Any OTLP/HTTP collector | `OBSERVABILITY_PRESET = "generic"`, `OTEL_EXPORTER_OTLP_ENDPOINT` (its base URL: `/v1/traces` is added), and `OTEL_EXPORTER_OTLP_PROTOCOL = "http/protobuf"` if it refuses JSON |

- The `OTEL_EXPORTER_OTLP_HEADERS` secret holds its sign-in, URL-encoded: `authorization=Bearer%20<key>`
- `OBSERVABILITY_TRACE_URL`, such as `https://cloud.langfuse.com/project/<id>/traces/{traceId}`, makes the CLI link to
  the backend
- **`OBSERVABILITY_CAPTURE_CONTENT = "true"` records prompts, answers and tool data, here and in the backend**

- **Every span says whether row-level security held it**: `rocketflare.rls.enabled` is the setting, and
  `rocketflare.rls.scoped` is whether the work's database handle was limited to one organisation as the span opened.
  Each request's log line carries the same pair as `rls`. Enabled and not scoped is right for sign-in, `/api/admin/*`
  and cleanup; on anything else, look at it

Verify: send a chat message, and it is in the backend within a minute. A failed export never fails a request: look in
`wr tail` for `tracing: OTLP export returned a non-OK status`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `/api/ready` answers 503 | the Worker cannot reach the database. `neon`: the `DATABASE_URL` secret is missing or wrong, so `pnpm provision secrets <env>`. `postgres`: Hyperdrive points at the wrong host |
| Every request answers 500 after the first deploy | the secrets are not set yet: `SETUP.md` 3.5 |
| A `fetch` to another Worker in the account answers 404, only once deployed | Cloudflare refuses it (error 1042). Call it through a service binding: `[[services]]` in both tomls, each naming its own environment's Worker |
| A bare 403 on one host, with no log | several custom domains on one zone: "Zone, DNS and multiple hosts" |
| An API path returns the app's HTML | its prefix is missing from `run_worker_first` in that toml |
| A scheduled task never runs | its expression is missing from `crons`. For a plugin's, `pnpm provision cloudflare <env>` |
| Jobs and cron tasks fail with a 405 | `/__internal` is missing from `run_worker_first`: "Topology" |
| Agent runs stay queued, or run in the other environment | two Workers share a Workflow name: "Account-scoped names" |

## Rollback

| Situation | Do |
|---|---|
| A bad version, schema unchanged | `wr rollback [-c wrangler.staging.toml]`, or with a version id from `wr deployments list` |
| Back to a given release | `gh workflow run deploy.yml --ref X.Y.Z -f environment=production`. With a deployer, a release that holds its bundle deploys those exact bytes |
| A migration must be undone | write a new migration that undoes it, and release. A rollback never touches the database |
| Bad after switching to `neon` | `wr rollback` to the last `postgres` version, which needs its Hyperdrive config, then `pnpm provision cloudflare <env> --driver postgres` before the next deploy |
| Row-level security misbehaves | `docs/RLS.md` |
| Two Workers shared a Workflow name | fix staging's name, then deploy **both** Workers |
| Stored AI keys are unreadable after rotating `OAUTH_ENCRYPTION_KEY` | put the old key back if you still have it. Otherwise admins enter each key again in Settings → AI, and connected accounts sign in again |

Agent runs in flight continue on the version you roll back to. Verify with `/auth/session` (`releaseVersion`) and
`wr tail`.
