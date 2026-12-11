---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The relay's `POST /__internal/dispatch` now reaches the Worker: `/__internal` is in `run_worker_first`, so the asset router no longer answers every relayed job and cron tick with 405 (#418).

- With the `SELF` binding and `INTERNAL_DISPATCH_SECRET` in place, 1.2.0 and 1.2.1 relayed each queue message and cron tick to a path the asset router owned. It answered 405, so every cron tick failed and every job retried into the dead-letter queue.
- `workerFirstPatternsOf(units)` adds `/__internal` and `/__internal/*`, and `wrangler-parity.test.ts` holds both tomls to it. `/__internal` is not an API prefix: a request the relay's gate refuses gets the catch-all's answer, as any other path under it.

## How to apply

- In both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, add `"/__internal"` and `"/__internal/*"` to `[assets] run_worker_first`. An app whose `run_worker_first` is `["/*", "!/assets/*", "!/site-assets/*"]` (a plugin serving public sites) already sends the path to the Worker: leave it.
- Keep `]` out of any comment inside the array: `pnpm provision cloudflare` appends a plugin's prefixes before the first `]` it finds (#419).
- Deploy both environments. Jobs already in the dead-letter queue are not replayed by this change: inspect them from the dashboard.

## Conflicts to expect

None: the tomls are scaffold, which the upgrade does not merge.

## Verify

- `pnpm test config tests/config/wrangler-parity.test.ts` passes.
- After deploying, `pnpm --filter @rocketflare/web exec wrangler tail` shows the next cron tick with no `dispatch: the relay answered 405`.
