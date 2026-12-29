# /rf-provision: reference

Contents: [Token scopes](#token-scopes) · [Worker secrets](#worker-secrets) ·
[A Postgres that is not Neon](#a-postgres-that-is-not-neon) · [Known limits](#known-limits)

By hand instead: `SETUP.md` Part 3. Topology, releases and rollback: `docs/DEPLOY.md`. Flags:
`pnpm provision --help`.

## Token scopes

In `apps/web/.provision.env` (git-ignored, mode 0600). An exported variable of the same name wins over the file.
**Never in `.dev.vars`**, which `pnpm dev` loads into the Worker.

| Variable | Where to mint | Scope |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Manage Account → API Tokens (account-owned, better for the GitHub secrets), or https://dash.cloudflare.com/profile/api-tokens | `docs/DEPLOY.md`, "Cloudflare API token scopes"; `tokens` prints them too |
| `CLOUDFLARE_ACCOUNT_ID` | Workers & Pages → Overview | the 32-hex account id |
| `NEON_API_KEY` | https://console.neon.tech/app/settings/api-keys | a personal or organisation key |
| `PROVISION_DATABASE_URL_STAGING`, `_PRODUCTION` | the Postgres host's dashboard | instead of the Neon key, under `--database url` |
| `RESEND_API_KEY` | https://resend.com/api-keys | **Full access**. It never reaches a Worker: `email verify` mints a sending key per environment |

## Worker secrets

What `secrets <env>` sets: `SETUP.md` 3.5. A plugin's and the app's declared secrets, what `cloudflare <env>` creates for
a plugin, and what removing one leaves: `docs/DEPLOY.md`, "Plugin and app resources". A skipped plugin secret means that
plugin answers 503.

## A Postgres that is not Neon

Only when they ask for it. The person makes one database per environment in the region they want, then runs
`! pnpm provision tokens --database url`, which asks for each direct URL. Pass `--database url` to every phase. What the
database must offer, and what the URL must look like: `docs/DEPLOY.md`,
"Database host". "which database host?" means nothing on this machine says: ask the person, never guess `neon`.

**PlanetScale**: a **Postgres** database, not Vitess (MySQL), at version 17. Each environment is its own database, billed
while it exists: say so before they create one. The URL is the default `postgres` role's, on port 5432: 6432 is its
pooler, which provisioning refuses. The password is shown once. Changing it: `docs/DEPLOY.md`, "Database host",
`--rotate`.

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
