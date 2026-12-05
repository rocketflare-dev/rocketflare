---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

An app and its domains declare their Worker secrets in `.rocketflare.json` `secrets`, so `pnpm provision secrets`, `pnpm bootstrap` and `pnpm preflight` know them without a plugin manifest written only to carry them.

- `.rocketflare.json` `secrets` (new, the app's key: `kit:upgrade` never changes it): `[{ "name", "description", "required"?, "unit"? }]`, names and descriptions only, never a value. Absent or empty changes nothing.
- `packages/kit-tools/src/provision/internal/app-secrets.mjs` (new, kit-internal): reads and validates the declaration, refuses a name the kit or an installed plugin already declares and a `[vars]` key of either toml.
- `pnpm provision secrets <env>` reads each declared secret, the app's and every plugin's, from `apps/web/.provision.env` or a hidden prompt in a terminal, never from an exported variable (a name somebody else chose must not pick a credential out of the operator's shell), and fails, naming it, while a `required` one is unset and not on the Worker. `pnpm provision tokens` lists them and adds a blank line for each unset one to the token file.
- Reserved names: neither the app, a domain nor a plugin may declare a secret named after a kit config key, a secret the kit sets (`OAUTH_ENCRYPTION_KEY`, `IDENTITY_WEBHOOK_SECRET`…) or a provisioning token (`CLOUDFLARE_API_TOKEN`, `NEON_API_KEY`, `RESEND_API_KEY`…), nor a well-known credential name (`GITHUB_TOKEN`, `GH_TOKEN`, `NPM_TOKEN`, `AWS_*`, `CLOUDFLARE_*`…) unless `.rocketflare.json` `allowedSecretNames` (new, the app's key) lists it. `plugin check`, `plugin add`, `plugin upgrade` and `provision secrets` refuse each, naming it. A plugin secret with a kit name used to be skipped silently; it is now refused.
- `plugin add` lists each secret a plugin declares, its name and `description` (a new optional field of a `vars` entry), in the plan before `--apply`.
- `pnpm bootstrap` adds a blank `NAME=` line for each declared secret `apps/web/.dev.vars` lacks; `pnpm preflight` warns about each unset one by name and purpose, never printing a value.
- `pnpm provision secrets <env>` refuses, before it puts any, a declaration that does not parse, a name an installed plugin already declares, a `[vars]` key of either toml, and a `unit` that is not one of the app's domains (`apps/web/src/app.ts`). The kit's own checkout is held to it by `packages/kit-tools/tests/config/app-secrets-checkout.test.ts`.

## How to apply

- Take the kit's `packages/kit-tools/` (sealed). If the app has `apps/web/tests/config/app-secrets.test.ts` (an earlier 1.0 tree shipped it), delete it: it imported a kit-internal module, and `provision secrets` now makes its checks.
- If the app wrote a `plugin.json` only to declare its own secrets, move each `vars` entry marked `"secret": true` to `.rocketflare.json` `secrets` as `{ "name": <key>, "description": <what it is for and what breaks without it> }`, add `"required": true` where the app cannot run without it and `"unit"` where one domain reads it, then delete that manifest and its surface entry.

- A secret the app exported in the shell for `provision secrets` (rather than writing it to `apps/web/.provision.env`) must now go in that file, or be typed at the prompt.
- `packages/kit-tools/package.json` gains `@rocketflare/kit-mcp` as a dev dependency (its tests read every kit config slice): take the kit's file and run `pnpm install`.
- If `plugin check` or `provision secrets` now refuses a secret name, rename it (the plugin's author, for a plugin's), or, for a well-known credential the Worker really needs, add the name to `.rocketflare.json` `allowedSecretNames`.

## Conflicts to expect

None.

## Verify

- `pnpm provision secrets <env>` lists the declared secrets and refuses none of them.
- `pnpm preflight` prints a `warning:` line for each declared secret unset in `apps/web/.dev.vars`.
