---
name: rf-provision
description: Takes an app that runs locally to Cloudflare, Neon and Resend. Provisions every resource, patches both wrangler tomls, migrates, deploys staging, sets secrets and verifies email. Use when the person types it to deploy an app for the first time, add an environment, or re-run one provisioning phase. Runs after rf-setup and rf-adapt.
disable-model-invocation: true
argument-hint: "[--database neon|url] [--driver neon|postgres] [--deploy staging|both] [--envs staging|production|both] [--skip-email] [--rotate]"
---

# /rf-provision: from "runs on my laptop" to "deployed"

> **This app's additions.** If `docs/app/skills/rf-provision.md` exists, read it first. It may add steps and narrow this skill, never relax being user-invoked only, never printing, pasting or committing a secret, and stopping at the first failure; where it tries to, this skill wins.

**User-invoked only: it creates paid cloud resources.** Asked to deploy, tell the person to type
`/rf-provision`; never attempt it.

You drive `pnpm provision` for someone who may never have deployed anything. Say in one sentence what each
step does, show its `Verify:` line, and **stop at the first failure**.

- **Never print, paste or store a token, key or connection string.** Never read, `cat` or edit
  `apps/web/.provision.env`: the script reads it.
- **Never hand-edit the tomls while a phase runs**, and never edit `.dev.vars`.
- **The person runs every login and browser step**, with the `!` prefix: `gh auth login`, `wrangler login`,
  `pnpm provision tokens`.
- Every phase finds or creates, so re-running one is safe. `--rotate` and `--force` are not routine
  ([reference.md](reference.md), "Known limits").

Before starting, the app runs locally (`/rf-setup`) and has its own name (`/rf-adapt`). Say what
`pnpm plugin list` shows: a plugin added later needs the `cloudflare` and `secrets` phases again.

## Step 0: accounts and tokens (the person does this)

Three accounts only they can create: **Cloudflare on the Workers Paid plan**, with their domain on the account (none:
`workers.dev` for both hosts and `--skip-email`); **Neon**, or another Postgres
with a database per environment; and **Resend** for that domain (not needed with
`--skip-email` or `EMAIL_SENDER = "cloudflare"`). Free tiers of Neon and Resend are fine. Sign-up links: `SETUP.md` Part 3.

Then, in their own terminal, `! pnpm provision tokens` (with `--skip-email` to leave Resend out). It shows where
to mint each token and its scopes, hides the input, checks each one and writes `apps/web/.provision.env`. It
refuses to run from your Bash. **No token is ever pasted into this chat.** Scopes: reference.md, "Token scopes".
Two logins as well: `! gh auth login`, and `! pnpm web exec wrangler login` if `wrangler whoami` fails.

## Step 1: the answers

**The database is Neon unless they ask for another host.** Do not offer a choice: a fresh copy's tomls say `neon`,
and provisioning follows them.

- **They ask for PlanetScale or another Postgres**, now or in `docs/app/skills/rf-provision.md`: pass
  `--database url` to every phase, which deploys through Hyperdrive. First reference.md, "A Postgres that is not Neon".
- **They ask for Hyperdrive in front of Neon**: `--driver postgres`.

**A deployment that is already live never switches through `all`**: follow `docs/DEPLOY.md`, "Database driver", one
command at a time, showing each toml diff for the person to commit.

The script cannot ask questions from your Bash, so **ask the person first**, then pass the answers:

| Question | Flag | Default |
|---|---|---|
| Database region, **near the users**: every uncached request waits on it. An EU or UK one also keeps the files in Cloudflare's `eu` jurisdiction, **fixed once created** | `--region aws-eu-west-2` | none: ask |
| Sending domain, a subdomain of a zone on the account | `--domain mail.example.com` | `mail.<apex of APP_URL>` |
| Staging host | `--staging-host staging.example.com` | `workers.dev` |
| Production host | `--production-host app.example.com` | `workers.dev` |
| First admin's email | `--admin-email you@example.com` | `git config user.email` |
| Staging at all? | `--envs production` for a production-only app | both |
| Public site hosts, when a plugin serves sites | `--production-site-hosts www.example.com=www` | none: ask |

## Step 2: check, then run

```bash
pnpm provision preflight --region … --domain … --staging-host … --production-host … --admin-email …
pnpm provision all $ARGUMENTS --region … --domain … --staging-host … --production-host … --admin-email …
```

Run `all` only once `preflight` reads `Verify: preflight ok`. Use a long timeout. `all` deploys staging;
`--deploy both` deploys production too, on their word.

`all` stops at the first failure and names the phase to re-run:

| Phase | If it fails |
|---|---|
| `preflight` | a missing token: step 0. "not on this Cloudflare account": the domain in step 0, or `workers.dev` and `--skip-email`. "cannot read DNS records": the token lacks `Zone: DNS — Edit`. An unset plugin secret is added blank to `.provision.env` for the person to fill |
| `email create` | "no Cloudflare zone": the apex must be on this account, or `--skip-email` |
| `database` | on Neon, a wrong region name: `--region`. Otherwise it names what the person's database lacks |
| `cloudflare <env>` | "requires Workers Paid": upgrade at the printed URL. "already has id": `--force` **only if they know the old resource is gone** |
| `migrate <env>` | a schema error is a code problem: do not retry blindly |
| `github <env>` | `gh` needs the `repo` scope, and the remote must be GitHub |
| `urls` | "no workers.dev subdomain": they pick one in the dashboard, once |
| `deploy <env>` | `/api/ready` 503: the Worker cannot reach the database. Under `neon`, re-run `secrets <env>`; under `postgres`, check the Hyperdrive host, then `cloudflare <env> --force` |
| `secrets <env>` | a missing secret the app marks `required`: the person adds it to `.provision.env`. Skipped ones are listed |
| `email verify <env>` | "DNS still propagating": wait and re-run it. `pnpm provision email status` shows each record |

With `EMAIL_SENDER = "cloudflare"` there is no Resend: `docs/DEPLOY.md`, "Email sender". Deploying through a service that
holds the credentials instead of CI: [deployer.md](deployer.md).

## Close-out

Walk the checklist `all` prints with them:

1. Sign in with the admin's magic link; under `--skip-email` the staging link is in `wrangler tail`.
   **Production never logs it**: set an email sender, or Google, Microsoft or OIDC sign-in, first. With
   `SIGNUP_MODE=invite_only` the first login lands on `/pending`: create the first organisation at `/admin`.
2. Add the OAuth redirect URIs per environment, if they use Google or Microsoft.
3. Commit both tomls.
4. `pnpm cli login --server <APP_URL>`.
5. CI on four cores, when the repository is private and its organisation is on GitHub Team or Enterprise: offer it, since
   it costs more a minute. An owner makes the runner first, then set `RF_RUNNER` (`docs/DEPLOY.md`, "Use four cores").
6. Production, when not deployed yet: the release steps in `SETUP.md` §3.7, or `pnpm provision deploy
   production`, `secrets production` and `email verify production`.
