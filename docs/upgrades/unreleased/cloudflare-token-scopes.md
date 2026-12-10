---
breaking: false
migrations: []
areas: [docs, provisioning]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The Cloudflare API token scopes no longer name Workflows or Durable Objects, which are not permissions, and say an account-owned token works and suits the GitHub environment secrets.

- `docs/DEPLOY.md` § Cloudflare API token scopes: Workers Scripts covers the Workflow and the Durable Object; add Workers Routes — Edit and Zone — Read for custom domains, Email Sending — Edit under `EMAIL_SENDER=cloudflare`.
- `SETUP.md` (Part 3), `/rf-provision` and `pnpm provision tokens` (`TOKEN_HELP` in `packages/kit-tools/src/provision/config.ts`) give the same list.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces the documents and the skill where the app left them alone, and merges `config.ts`.
- If the app deploys to a custom domain and its token lacks Workers Routes — Edit and Zone — Read on that zone, add both to the token.
- If the app's GitHub environment secrets hold a user token, consider replacing it with an account-owned one (Manage Account → API Tokens) with the same scopes.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
