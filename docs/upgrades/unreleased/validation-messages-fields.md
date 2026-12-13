---
breaking: false
migrations: []
areas: [api, config]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./config#CoreConfigDefaults
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
---

## What changed

An app may opt into a 400 `validation_failed` message that counts what failed and names the first field in words (`1 field is not valid — Email: Invalid email`); the default message is unchanged.

- New config key `VALIDATION_MESSAGES`: `paths` (the default, `Invalid json: name: …`) or `fields`.
- The app chooses it in `src/config.ts`, `coreConfig({ VALIDATION_MESSAGES: 'fields' })`; `[vars]` may override it per deployment.
- `fields` labels a path by its last named segment (`contacts.0.email` → "Email", `unitSellAmount` → "Unit sell amount") and counts by field: `2 fields are not valid — Email: … (and 1 more)`.
- kit-core's `http/validate` exports the `ValidationMessages` type; the wording itself is private to kit-core.
- Found in an app's replant, whose screens show the message as it comes. Opt-in because API clients and a published plugin's test match the default wording.

## How to apply

- Nothing to do to keep today's messages.
- An app that edited kit-core's `http/validate.ts` for this wording: take the kit's file, add `VALIDATION_MESSAGES: 'fields'` to `coreConfig({ … })` in `apps/web/src/config.ts`, and keep its own tests of the wording.
- Before opting in, check the installed plugins' tests: one that matches `Invalid json` fails under `fields`. Assert the `code` and `details` instead.

## Conflicts to expect

- kit-core `src/http/validate.ts`, where an app carried this edit: take the kit's.

## Verify

- `pnpm test config packages/kit-core/tests/config/validate.test.ts` passes.
- `pnpm gate` passes.
