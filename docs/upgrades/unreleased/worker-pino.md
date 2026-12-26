---
breaking: false
migrations: []
areas: [observability, tooling, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`platform.telemetry.logTransmit` now receives the Worker's log lines: the Worker is built with pino's browser build, which calls it.

- The Worker got pino's Node build, so a log transmit was never called. `uiBuildReport` in `apps/web/vite.config.ts` now
  gives the Worker, and no other environment, the browser build, in `pnpm dev` too.
- Each line still carries `env` and `release`, which the browser build alone would have dropped. A transmit receives them
  in its first binding.
- In development a request logs as one readable line, where it was JSON. Scripts under Node log as before.

## How to apply

- Remove the alias of `pino` to `pino/browser.js` from `apps/web/vite.config.ts`: the kit does it.
  <!-- applies: grep apps/web/vite.config.ts pino/browser -->
- Check the volume and content of what the app's `logTransmit` sends: it starts receiving every line at or above
  `LOG_LEVEL`. <!-- applies: grep apps/web/src/** logTransmit -->

## Conflicts to expect

None.

## Verify

- `pnpm build`, then `grep -rl sonic-boom apps/web/dist/api --include='*.js'` finds nothing.
