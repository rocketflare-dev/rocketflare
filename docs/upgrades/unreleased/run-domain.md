---
breaking: false
migrations:
  - "agent_runs.domain and conversations.domain (text NOT NULL default 'core'; runs backfilled from the agent key's unit prefix)"
areas: [api, db, shared, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Every agent run records the unit that owns its agent, and every chat thread its unit, so a group granted admin of a domain or plugin now sees that unit's runs, while nothing changes without grants.

- `agent_runs.domain` and `conversations.domain`: text, NOT NULL, default `core`, migration `0040_kit-run-domain.sql`. Existing runs whose key is `<unit>.<name>` are backfilled to that unit; every other row stays `core`.
- `enqueueRun` and `enqueueRunBatch` stamp `unitOfAgent(agentKey)` (new in `services/agents/registry.ts`: the plugin's or domain's id, else `core`). Chat and `POST /api/agui/run` stamp `core`.
- New `services/agents/visibility.ts`: `canSeeRun`, `isRunAdmin`, `visibleRunsSql` and `adminUnitsOf`. A run is visible to its requester or to `isAdminLevel(auth, run.domain)`; the runs list, `GET /runs/:id`, cancel, steering, the inbox, `/stats`, Home and feedback all use it. `approvers: 'admin'` asks are answered by an admin of the run's unit.
- `AgentRun.domain` and `Conversation.domain` (optional in `@rocketflare/shared`, always sent). `GET /api/agents/runs?domain=` filters; `rocketflare agents runs list --domain <id>`; `agents inspect` names a non-core unit.
- `agentStats(db, scope, days)` takes `scope.visible` (an SQL predicate) in place of `scope.requestedByUserId`.
- With no `domain_grants` rows every route answers exactly as before.

## How to apply

- Take `apps/web/src/db/schema/agent-runs.ts` and `conversations.ts` (the `domain` column), then migration `0040_kit-run-domain.sql`, or run `pnpm db:generate` and add the kit file's `UPDATE "agent_runs"` backfill line to what it writes.
- A plugin's agent key need not start with `<id>.` (only a domain's must), so the backfill leaves a run of a plugin agent keyed `<id>-name` as `core` while its new runs are stamped with the plugin. List each such plugin's keys in one more line of your migration, before the `ai_usage` backfill: `UPDATE "agent_runs" SET "domain" = '<plugin id>' WHERE "agent_key" IN ('<key>', …);`. `GET /api/agents` lists the keys; a plugin's are the ones `unitOfAgent` maps to it.
- `apps/web/tests/api/agent-run-domains.test.ts` finds the backfill statement by its text in any of your migrations, so it fails until the line is hand-ported.
- Take `apps/web/src/api/services/agents/visibility.ts` as it is, and `unitOfAgent` in `services/agents/registry.ts`.
- Take the kit's `services/agents/runs.ts`, `replay.ts`, `stats.ts`, `home.ts`, `services/feedback.ts`, `routes/agents.ts`, `routes/feedback.ts`, `routes/chat.ts` and `routes/agui.ts` if you have not changed them. Otherwise stamp `domain` in each `agent_runs` and `conversations` insert, and replace each `isAdminLevel(auth) ? undefined : eq(agentRuns.requestedByUserId, …)` with `visibleRunsSql(auth)` and each per-run `isAdminLevel(auth)` with `isRunAdmin(auth, run)`.
- If a route or a domain of your own lists or reads agent runs, use `visibleRunsSql(auth)` / `canSeeRun(auth, run)` so a unit admin sees the same runs there.
- If you call `agentStats` yourself, pass `{ tenantId, visible: visibleRunsSql(auth) }` in place of `requestedByUserId`.
- Take `packages/shared/src/ai/agents.ts`, `ai/chat.ts` and `domain-grants.ts` (`CORE_UNIT_ID`), and `apps/cli/src/commands/agents.ts` with the `--domain` option in `apps/cli/src/cli.ts`.
- Take `docs/CONCEPTS.md` §1 ("The unit a run or a thread belongs to") and §20, and the CLAUDE.md files under `apps/web/src/api/routes/`, `services/agents/` and `db/schema/`, and `.claude/rules/cli.md`, where you have not rewritten them.

## Conflicts to expect

- `apps/web/src/api/routes/agents.ts`, if you changed who sees a run → `visible` now calls `canSeeRun` and the list, stats and inbox call `visibleRunsSql` → keep your rule inside `services/agents/visibility.ts` so every read shares it.

## Verify

- `pnpm db:generate` prints "No schema changes, nothing to migrate" after the migration is in.
- `pnpm test api apps/web/tests/api/agent-run-domains.test.ts` passes.
- `pnpm test api apps/web/tests/api/agent-run-routes.test.ts apps/web/tests/api/rls-coverage.test.ts` passes.
- `pnpm gate` passes.
