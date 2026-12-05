---
breaking: false
migrations: []
areas: [cli]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`rocketflare login` resolves only once its loopback callback server has closed, so the command no longer races to exit, or hangs, with the server still shutting down.

- The callback server's `close()` returns a promise that settles on the server's close, after dropping any keep-alive connection the browser left open; `loginFlow` awaits it. A second `close()` resolves at once. Found in the field.

## How to apply

- Take `packages/kit-cli` (the sealed package carries the change).
- Code that calls `startCallbackServer(…).close()` itself should `await` it.

## Conflicts to expect

None.

## Verify

- `pnpm --filter @rocketflare/kit-cli exec vitest run tests/cli/login.test.ts` passes.
- `rocketflare login` returns to the prompt as soon as it prints "Signed in".
