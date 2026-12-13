---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

A privacy fix: the logger writes a logged `err` or `error` as named, scrubbed fields, so a failed query's values (personal data) no longer reach Workers logs.

- kit-core's logger serialised errors with pino's `stdSerializers.err`, which writes the whole message and every enumerable property. A failed drizzle query (`DrizzleQueryError`) carries its `params` on the object and in its message, and a Postgres cause quotes the row in `detail`, so `logger.error({ err })` (the error handler's `Unhandled error` line, every job and cron) wrote those values to the logs. Found during an app's replant.
- `err` and `error` now go through `serializeError` (`observability/log-error.ts`): `type`, `message`, `code`, `status`, the stack frames under a scrubbed header, and the cause to depth 3. Query params, email addresses, URL credentials and query strings, and credential-shaped text (a 32+ character run mixing letters and digits once its UUIDs are taken out) are scrubbed, while UUIDs and plain ids stay; the message is capped at 500 characters.
- A logged error's message is now under `err.message`, not pino's `err.msg`; no other property of the error is written. An error whose properties throw when read is written as `{ type, message: '[unserialisable]' }`: serialising never throws.
- A lone Error (`logger.error(err)`, on a logger from `createLogger` or any child of it) is logged as `{ err }` under its scrubbed message: pino's browser build would have written every property, its Node build the raw message. Its stack is now `err.stack`, not a top-level `stack`.
- `loggerSettings(options)` (kit-core `observability/logger`) returns the settings `createLogger` builds pino with.

## How to apply

- Check your Workers logs (and any log sink they feed) for lines written before this upgrade with an `err` or `error` carrying `params`, `detail` or a `Failed query: … params:` message: those lines may hold personal data. Purge or expire them under your retention policy.
- A log query, alert or dashboard that reads `err.msg` reads `err.message` now; one that reads another property of a logged error (`err.detail`, `err.params`, `err.headers`) finds nothing.
- Log a value you need by its own field, never by putting it on the error.
- An app that edited the logger the same way: the kit's serializer is `observability/log-error.ts` (a private module, so not under `internal/`). Delete your `observability/internal/log-error.ts` and take the kit's `log-error.ts` and `logger.ts`: they differ from yours (the import path, a lone Error logged through the serializer, and UUIDs and ids kept where yours redacted every 32+ character run).

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-core/tests/config/logger-browser.test.ts packages/kit-core/tests/config/logger-errors.test.ts` passes.
- `pnpm gate` passes.
