---
breaking: false
migrations: []
areas: [docs, config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The documents now say that Smart Placement places the `fetch` handler only, so a queue job, a cron task and an inbound email run far from the database and pay that distance on every statement.

- `docs/DEPLOY.md` ("Topology"): that Smart Placement may never decide and how to check it, the fetch-only limit, one measurement (14 ms a query in a request, 149 ms in the job it enqueued) and what to do about it.
- `docs/CONCEPTS.md` §5: the same in the Jobs entry and in the known gaps.
- `docs/DEPLOY.md` ("Data residency", new): where each part of a deployment runs and rests, and which have a region control. Only the database's region is pinned as shipped.
- `apps/web/wrangler{,.staging}.toml`: the `[placement]` comment says requests only.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces the two documents.
- In both tomls, change the comment on `mode = "smart"` to `# requests near the database, once it decides (docs/DEPLOY.md); never jobs or crons`. No setting changes.
- Check that the deployment's requests are placed: a response from a place far from the database carries `cf-placement: remote-<colo>`. `local-<colo>` there means Smart Placement has not decided; `docs/DEPLOY.md` "Topology" says what to do.
- If the app promises a region for personal data, read `docs/DEPLOY.md` "Data residency" and record in `docs/app/` what the app can and cannot promise: jobs and crons have no region control.
- Review each job handler and cron task that writes row by row: batch its writes into one statement, and budget about 140 ms a statement when the database is a continent away.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
