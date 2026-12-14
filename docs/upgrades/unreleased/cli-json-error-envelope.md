---
breaking: true
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A CLI command that fails under `--json` now writes the error envelope to stdout, so `<bin> --json … | jq .code` reads why it failed; stderr keeps one `error: <message> (<code>)` line and the hint.

- New public module `@rocketflare/kit-cli/report`: `reportError(error, { json, debug })`.
- The stdout envelope is the server's `{ error, statusCode, code?, details? }` as sent; otherwise one built from the error, with `statusCode` only when a server answered (none for `network_error` or a local error such as not logged in).
- Before, `--json` wrote `{ error, exitCode, body }` to stderr after the human line, and stdout stayed empty.
- The human line is `error: <message> (<code>)` in place of `<bin> ✗ <message>`.
- A commander usage error (an unknown command, a bad option value) is unchanged: commander's message on stderr, no envelope.

## How to apply

- Take the kit's `apps/cli/src/cli.ts`. Where the app edited it, replace the local `report()` function and its call in `action()` with `reportError(error, { json: globals.json ?? false, debug: Boolean(process.env[ENV.debug]) })`, imported from `@rocketflare/kit-cli/report`, and drop whichever of the `createLogger`, `formatJson` and `CliError` imports nothing else in the file uses. <!-- applies: edited apps/cli/src/cli.ts -->
- A script that read the old JSON from stderr reads stdout instead: `.code` in place of `.body.code`, `.statusCode` in place of `.body.statusCode`; the exit code is unchanged and stays in `$?`. <!-- applies: info -->

## Conflicts to expect

`apps/cli/src/cli.ts` in an app that edited it: keep the app's edits and carry the change above by hand.

## Verify

- `pnpm --filter ./apps/cli exec vitest run ../../packages/kit-cli/tests/cli/report.test.ts ../../packages/kit-cli/tests/cli/entry.test.ts` passes (with `TEST_KIT_PACKAGES=kit-cli` in an app).
- `pnpm cli --json whoami` with the server stopped prints `{ "error": "Could not reach …", "code": "network_error" }` on stdout and exits 1.
- `pnpm gate` passes.
