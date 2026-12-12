---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The relay works on Cloudflare: its POST reaches the Worker through `run_worker_first`, and the gate admits a queue consumer's self-call by its host, not by a missing `request.cf` (#418).

- With the `SELF` binding and `INTERNAL_DISPATCH_SECRET` in place, 1.2.0 and 1.2.1 relayed each queue message and cron tick to a path the asset router owned. It answered 405, so every cron tick failed and every job retried into the dead-letter queue.
- A queue consumer's self-call carries `request.cf`, so the gate refused it as a request from the internet, and the app answered 405. The gate now requires the relay's host, `DISPATCH_HOST` (`dispatch.internal`), with the secret. A routed hostname never carries `.internal`.
- `workerFirstPatternsOf(units)` adds `/__internal` and `/__internal/*`, and `wrangler-parity.test.ts` holds both tomls to it. `/__internal` is not an API prefix: a request the relay's gate refuses gets the catch-all's answer, as any other path under it.

## How to apply

- In both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, add `"/__internal"` and `"/__internal/*"` to `[assets] run_worker_first`. An app whose `run_worker_first` is `["/*", "!/assets/*", "!/site-assets/*"]` (a plugin serving public sites) already sends the path to the Worker: leave it.
- Keep `]` out of any comment inside the array: `pnpm provision cloudflare` appends a plugin's prefixes before the first `]` it finds (#419).
- Nothing to change for the gate: it is in `packages/kit-platform-cloudflare`.
- Deploy both environments. Jobs already in the dead-letter queue are not replayed by this change: inspect them from the dashboard.

## Conflicts to expect

None: the tomls are scaffold, which the upgrade does not merge.

## Verify

- `pnpm test config tests/config/wrangler-parity.test.ts` passes.
- After deploying, `pnpm --filter @rocketflare/web exec wrangler tail` shows the next cron tick and the next queue job answering 200 through the relay, with no `dispatch: the relay answered 405`.
