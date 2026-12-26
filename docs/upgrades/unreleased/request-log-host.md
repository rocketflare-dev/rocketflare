---
breaking: false
migrations: []
areas: [observability, api, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The request log line names the host that was asked, so an app's own lines and its public sites' can be told apart.

- `req` is `{ method, host, url }`. The path still carries no query string, and an invitation's token is still redacted.

## How to apply

- Take the kit's `packages/kit-core/src/http/middleware/request-logger.ts` where the app's edit added the host, and test it
  through the log line: `requestLogBindings` is private to kit-core.
  <!-- applies: edited packages/kit-core/src/http/middleware/request-logger.ts -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-core config packages/kit-core/tests/config/request-logger-errors.test.ts`
