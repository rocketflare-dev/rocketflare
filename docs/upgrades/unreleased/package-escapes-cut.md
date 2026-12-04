---
breaking: true
migrations: []
areas: [cli, api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The CLI's version and the plugin identity seam's SSO check now arrive as values from the app's files, so no kit file reads the app's `package.json` or imports `units/sso`.

- `CliNames` has a new required member, `version`. `apps/cli/src/cli.ts` reads its own `package.json` and passes `version: pkg.version` in `NAMES`; `--version` and the User-Agent (`<bin>-cli/<version>`) use it. `apps/cli/src/package-info.ts` is gone. A context a test builds by hand without `names` sends `<bin>-cli`.
- `identityFor` in `packages/kit-sdk/src/identity.ts` takes a third argument, the `SsoCheck`. The barrel `apps/web/src/plugins/api/index.ts` binds it from `units/sso` through `await import`, so a plugin's `identityFor(c, id)` from `@/plugins/api` is unchanged.

## How to apply

- Take the kit's `apps/cli/src/{cli-names,api,auth,context}.ts`, delete `apps/cli/src/package-info.ts`, and in `apps/cli/src/cli.ts` add `import pkg from '../package.json'`, `version: pkg.version` to `NAMES` and `.version(NAMES.version)`.
- Add `version` to any `CliNames` literal of the copy's own (`TEST_NAMES` in `packages/kit-cli/tests/cli/helpers.ts`).
- Take the kit's `packages/kit-sdk/src/identity.ts` and the `identityFor` wrapper in `apps/web/src/plugins/api/index.ts`. Code of the copy's own that imports `identityFor` from `@/plugins/api/identity` passes an `SsoCheck`.

## Conflicts to expect

- `apps/cli/src/cli.ts` → `NAMES` gained `version` → keep the copy's names and add the field.

## Verify

- `pnpm cli --version` prints the CLI's `package.json` version, and `pnpm test api packages/kit-core/tests/api/auth-sso-required.test.ts` passes.
