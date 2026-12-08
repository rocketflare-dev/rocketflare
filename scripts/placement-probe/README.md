# The placement probe

A throwaway Worker that answers the first question of
[rocketflare-dev/rocketflare#389](https://github.com/rocketflare-dev/rocketflare/issues/389):
when a queue consumer, a cron trigger or a Workflow step calls the Worker's own `fetch` handler
through a service binding to itself, does that `fetch` run where placement puts it, or where the
caller is? Cloudflare's placement page says placement "only affects the execution of fetch event
handlers" and says nothing of a Worker bound to itself. Nothing local can answer it: it needs a
deployed Worker.

It also measures the one executor Cloudflare documents as pinned: a Durable Object in the `eu`
jurisdiction, called by each of those callers and running from its own alarm
(`docs/research/data-residency-2026-12.md`).

It is not part of the app and touches none of its resources. It costs one queue, one Workflow, one
Durable Object and a cron that fires every minute, so delete it when done.

## Run it

Every command runs from the repository root; `W` is
`pnpm --filter @rocketflare/web exec wrangler` and `C` is `-c ../../scripts/placement-probe/wrangler.toml`.

1. In `wrangler.toml`, set `PROBE_URL` to an HTTPS URL served from the database's region (for
   Neon, `https://api.<region>.aws.neon.tech/sql`, the host the `neon` driver posts to: any
   answer counts, a 4xx included) and `[placement] region` to that region.
2. `W queues create rocketflare-placement-probe`
3. `W deploy C`. The first deploy accepts the `SELF` binding.
4. `W tail C --format json` in one terminal.
5. `curl https://rocketflare-placement-probe.<account>.workers.dev/start` from a place far from
   the database (or through a VPN exit that is). It answers with the request's own measurement and
   starts one queue job, one Workflow instance and one alarm; the cron's first firing took about ten
   minutes after the deploy, then one a minute.
6. Read the four `{"probe":"placement",…}` lines from the tail. Each holds `own` (the caller),
   `viaSelf` (its `fetch`) and `viaEuObject` (the Durable Object), with `colo` and `minMs` (the
   fastest of five round trips to `PROBE_URL`). The `alarm` line holds `own` alone.
7. Run it a second time with `[placement]` set to `mode = "smart"` alone, which is what the kit's
   tomls use. Smart Placement decides only after traffic from several locations and up to 15
   minutes, so repeat step 5 from more than one place until `/measure` answers with a
   `cf-placement: remote-…` header (`local-…` means no decision, or none needed from there). It
   may never decide: see the results below.
8. Delete it, in this order: `W queues consumer remove rocketflare-placement-probe rocketflare-placement-probe`,
   `W delete C --force`, `W queues delete rocketflare-placement-probe`,
   `W workflows delete rocketflare-placement-probe`.

## Reading the result

| Caller | `own.colo` / `minMs` | `viaSelf.colo` / `minMs` | `viaEuObject.colo` / `minMs` |
|---|---|---|---|
| `queue` | | | |
| `scheduled` | | | |
| `workflow-step` | | | |
| `alarm` | | n/a | n/a |

- `viaSelf` is near the database while `own` is far: the self-binding is placed. The fix the issue
  proposes works for that caller, and the remaining questions are the design's (closing the
  internal entry, time limits, retries and the dead-letter path).
- `viaSelf.colo` equals `own.colo` and both are far: a self-binding runs where its caller is. The
  fix then needs a second Worker with placement, bound by service, or the kit documents that it
  cannot place background work.
- `own` is already near the database: that caller needs no fix.
- `viaEuObject.colo` and the alarm's `own.colo` are EU data centres every time, whatever the
  caller's: the jurisdiction holds, and their `minMs` is what a job run there would pay to reach a
  database in London.

The colos matter beyond speed: a caller's `own.colo` is where its data is processed (`docs/DEPLOY.md`,
"Data residency"). A placed `viaSelf` does not make the queue consumer itself run in region, so
record every `own.colo` seen, over several runs, as well.

Post the filled table on the issue.

## Results so far

Run on 2026-12-08; the tables are on issue 389 and in `docs/research/data-residency-2026-12.md` §7.
Under a region hint a self-binding `fetch` was placed for every caller. Under `mode = "smart"`
Cloudflare made no decision in 50 minutes and five locations, and the self-binding ran where its
caller was. The `eu` object ran in Milan every time.
