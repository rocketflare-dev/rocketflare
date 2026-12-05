---
breaking: false
migrations: []
areas: [api, cli]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./identity/sign-in/cli-login#cliLoginStart
    change: compatible
---

## What changed

`rocketflare login` against a single-tenant deployment no longer sends a person with no organisation to `/select-tenant`, which has nothing to offer there; they land on `/`, which routes them as a web sign-in does.

- `cliLoginStart` takes an optional third argument, `cfg` (`TENANCY_MODE`). Under `single`, a session with no organisation is sent to `/`, where the app's no-organisation rule picks `/pending`, `/no-access` or the suspended notice. Found in the field.
- It does not join the person to the one organisation: that is admission's decision, and a removed member signs in to no organisation on the web too.
- Without `cfg` the deployment is treated as multi-tenant, as before.

## How to apply

- Take `packages/kit-core` (the sealed package carries the change).
- In `apps/web/src/api/routes/auth/cli.ts`, pass the config as the third argument: `cliLoginStart({ … }, () => resolveCookieAuth(c), c.get('config'))`.

## Conflicts to expect

`apps/web/src/api/routes/auth/cli.ts` → a copy that changed the `GET /cli` handler keeps its version and adds `c.get('config')` as the third argument.

## Verify

- `pnpm test api packages/kit-core/tests/api/auth-cli.test.ts` passes.
