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
- `pnpm provision secrets <env>` offers each declared secret from an exported variable or `apps/web/.provision.env`, as it does a plugin's, and fails, naming it, while a `required` one is on neither and not on the Worker. `pnpm provision tokens` lists them and adds a blank line for each unset one to the token file.
- `pnpm bootstrap` adds a blank `NAME=` line for each declared secret `apps/web/.dev.vars` lacks; `pnpm preflight` warns about each unset one by name and purpose, never printing a value.
- `apps/web/tests/config/app-secrets.test.ts` (new): the declaration parses, collides with no plugin secret and no `[vars]` key, and each `unit` is one of the app's domains.

## How to apply

- Take the kit's `packages/kit-tools/` (sealed) and `apps/web/tests/config/app-secrets.test.ts`.
- If the app wrote a `plugin.json` only to declare its own secrets, move each `vars` entry marked `"secret": true` to `.rocketflare.json` `secrets` as `{ "name": <key>, "description": <what it is for and what breaks without it> }`, add `"required": true` where the app cannot run without it and `"unit"` where one domain reads it, then delete that manifest and its surface entry.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/app-secrets.test.ts` passes.
- `pnpm preflight` prints a `warning:` line for each declared secret unset in `apps/web/.dev.vars`.
