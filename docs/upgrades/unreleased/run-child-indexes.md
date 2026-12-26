---
breaking: false
migrations: [agent_runs, ai_usage]
areas: [database, agents, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Deleting an organisation that has many agent runs finishes in about a second, where it could take minutes and be stopped by the database's statement limit.

- Two indexes are led by the run and no longer by the organisation: `agent_runs_parent_idx` and `ai_usage_run_idx` replace `agent_runs_tenant_parent_idx` and `ai_usage_tenant_run_idx`. An organisation with 2,858 runs, in a table of 200,000, took 27 seconds to delete and takes 0.04.

## How to apply

- Run the migration when few agents are working: building the two indexes blocks writes to `agent_runs` and `ai_usage` until it ends, for about a second in each million rows. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
