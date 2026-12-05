---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

A 400 `validation_failed` from `validate()` now names the failing fields in `error` (`Invalid json: name: Too small…`), where it used to say only `Invalid json`; `details` still carries every zod issue.

- The message lists the first three issues as `<path>: <message>` (an issue on the whole value is its message alone), then `(+n more)`. Found in the field: a caller that shows only the message (the CLI, a toast) could not tell what to fix.
- The envelope is unchanged: `{ error, statusCode: 400, code: 'validation_failed', details }`.

## How to apply

- Take `packages/kit-core` (the sealed package carries the change).
- A test that pins the exact message (`error: 'Invalid json'`, `'Invalid query'`, `'Invalid param'`) matches its start instead: `error: expect.stringMatching(/^Invalid json/)`. The example-feature plugin's `notes-order.test.ts` does so.
- An installed published plugin whose tests pin the old message (guide, global-search, web-knowledge, sso, at their releases before this kit) fails its tests on this kit: take its next release, which matches the start, or make the same one-line change to the plugin's test.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-core/tests/config/validate.test.ts` passes.
- `grep -rn "error: 'Invalid \(json\|query\|param\)'" apps packages` finds no test still pinning the old message.
