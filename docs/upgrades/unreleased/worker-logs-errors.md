---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A deployed Worker's logs now show an Error's type, message and stack: the pino logger runs its serializers in browser mode too, where it used to write every Error as `{}`.

- A Worker bundle resolves pino's browser build, which skips the `err` serializers unless `browser.serialize` is set. Found in the field.
- `createLogger` sets `browser.serialize: true`; `log.error({ err }, '…')` writes `err: { type, msg, stack }`, and `log.error(err)` writes the same fields at the top level.

## How to apply

- Take `packages/kit-core/src/observability/logger.ts` (the sealed package carries it).
- A copy that worked around it (logging `err.message` or `String(err)` by hand) can log the Error itself again.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-core/tests/config/logger-browser.test.ts` passes.
- After a deploy, a failing job's log line in `wrangler tail` carries the error's message and stack.
