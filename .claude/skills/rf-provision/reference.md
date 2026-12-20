# /rf-provision: reference

Contents: [Token scopes](#token-scopes) · [Worker secrets](#worker-secrets) ·
[Plugin resources](#plugin-resources) · [Switching drivers](#switching-drivers) ·
[A Postgres that is not Neon](#a-postgres-that-is-not-neon) · [Known limits](#known-limits)

By hand instead: `SETUP.md` Part 3. Topology, releases and rollback: `docs/DEPLOY.md`. Flags:
`pnpm provision --help`.

## Token scopes

In `apps/web/.provision.env` (git-ignored, mode 0600). An exported variable of the same name wins over the file.
**Never in `.dev.vars`**, which `pnpm dev` loads into the Worker.

| Variable | Where to mint | Scope |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Manage Account → API Tokens (account-owned, better for the GitHub secrets), or https://dash.cloudflare.com/profile/api-tokens | Account, **Edit**: Workers Scripts, Workers KV Storage, Queues, Workers R2 Storage (and Hyperdrive under `postgres`). Account, **Read**: Workers AI, Account Analytics. Zone: **DNS, Edit**. For custom domains: Workers Routes, **Edit**, and Zone, **Read**. For `EMAIL_SENDER=cloudflare`: Email Sending, **Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | Workers & Pages → Overview | the 32-hex account id |
| `NEON_API_KEY` | https://console.neon.tech/app/settings/api-keys | a personal or organisation key |
| `RESEND_API_KEY` | https://resend.com/api-keys | **Full access**. It never reaches a Worker: `email verify` mints a sending key per environment |

## Worker secrets

`secrets <env>` generates `OAUTH_ENCRYPTION_KEY` and `INTERNAL_DISPATCH_SECRET`, sets `DATABASE_URL` under
`neon`, and copies each optional one that is exported or in `.provision.env`; `pnpm provision --help` lists them.

A plugin's `secret` vars, and those the app declares in `.rocketflare.json` `secrets`, are read from
`.provision.env` or a hidden prompt only. A skipped plugin secret means that plugin answers 503.

## Plugin resources

`cloudflare <env>` creates what each installed plugin's `plugin.json` declares, named
`<app>-<id>-<name>[-staging]`, and writes its bindings, crons, prefixes and non-secret vars into **both** tomls.

**Nothing is ever deprovisioned**: `pnpm plugin remove` prints the Cloudflare resources and toml blocks for the
person to remove.

## Switching drivers

On a live deployment, one environment at a time, staging first, **never through `all`**. To `neon`:

1. `pnpm provision secrets <env> --driver neon`: sets `DATABASE_URL`, which a `postgres` Worker ignores.
2. `pnpm provision cloudflare <env> --driver neon`: rewrites both tomls. Show the diff; the person commits it.
3. `GATE_SUITE_DRIVER=neon pnpm gate test` passes. Then `pnpm provision deploy <env>`, and check `/api/ready`.
   Have them compare response times before production.
4. **They keep the Hyperdrive configs for about a week**: `wrangler rollback` to a `postgres` version needs
   them.

To `postgres`: `pnpm provision cloudflare <env> --driver postgres`, commit, deploy.

## A Postgres that is not Neon

**Run none of `all`, `neon`, `cloudflare`, `migrate` or `github`**: each creates or uses a Neon project, and `github`
points CI's migrations at it. Do `SETUP.md` §3.2 and §3.3 by hand, with `DATABASE_DRIVER=postgres` and their
database's direct URL.

## Known limits

- **`--rotate` resets the Neon passwords, mints a new Resend key and replaces `OAUTH_ENCRYPTION_KEY`, which
  makes every stored AI credential and OAuth token unreadable.** Read its warning with the person first.
- **A Resend region is permanent per domain** (`--email-region`, default `us-east-1`): changing it means
  deleting the domain there and creating it again.
- A conflicting SPF record is left beside the new one: `email status` shows both, and the person removes the
  stale one.
- The first connection to a Neon compute that has scaled to zero takes seconds: the script retries.
- `email verify` proves the key is set, not that a message arrived: send yourself a magic link.
- `apps/web/.provision.json` caches ids and answers, no secrets. Delete it to start the questions over.
- `tokens` saves one it could not verify after three tries, with a warning: `preflight` is the real check.
