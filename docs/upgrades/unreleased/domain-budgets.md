---
breaking: false
migrations:
  - "budget_overrides (tenant-scoped, PK (tenant_id, scope, key)) and ai_usage.domain (text NOT NULL default 'core'; rows of unit runs backfilled from agent_runs.domain)"
areas: [api, db, shared, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Spend and concurrency are checked as a chain, run → agent → domain → tenant, with per-agent and per-domain ceilings in code that a tenant admin may only lower, and the kit chat gains daily caps.

- `AgentMeta.budget` gains `dailyCostUsd` and `maxActiveRuns` (per tenant, across all the agent's runs); `defineDomain({ budget: { dailyCostUsd, maxActiveRuns } })` declares a domain's.
- New `budget_overrides` table and `/api/budget-overrides` (GET, PUT and DELETE `/:scope/:key`, `manage AiConfig`); a value above the ceiling is 400 `budget_above_ceiling`. Settings → Domains shows and edits each unit's override.
- `ai_usage.domain`: the run's unit on every metered row, a unit's own id on its `streamChat` rows, `core` otherwise (migration `0041_kit-domain-budgets.sql`).
- Enqueue checks each level's active runs, then its spend today. 429 `agent_runs_limit` and `ai_budget_exceeded` gain `details.scope`, `key`, `limit` and `spent`; the older fields stay. A running run's meter also checks the agent's and the domain's daily caps.
- New `CHAT_TENANT_DAILY_COST_USD` and `CHAT_USER_DAILY_COST_USD` (unset = no cap) refuse a kit chat turn with 429 `ai_budget_exceeded` before anything is written. A unit's `streamChat` meets its domain's daily cap instead.
- With no ceilings and no override rows every cap is what it was.

## How to apply

- Take `apps/web/src/db/schema/budget-overrides.ts`, the `domain` column in `ai-usage.ts` and the line in `db/schema/index.ts`, then migration `0041_kit-domain-budgets.sql`. Or run `pnpm db:generate` and add the kit file's `UPDATE "ai_usage"` backfill line to what it writes.
- Take `packages/shared/src/budgets.ts` and the `AgentBudget` change in `packages/shared/src/ai/agents.ts`.
- Take `apps/web/src/api/services/budgets.ts` and `routes/budget-overrides.ts` as they are, and the mount line in `api/index.ts`.
- Take the kit's `services/agents/budget.ts`, `runs.ts`, `runtime.ts`, `services/ai/usage.ts`, `services/ai/chat-turn.ts`, `routes/agui.ts`, `plugins/api/chat.ts`, `plugins/types.ts` and `config.ts` if you have not changed them. Otherwise route enqueue capacity through `resolveBudgetChain` and `assertChainCapacity`, build the run meter's budget with `chainRunBudget`, pass `domain: run.domain` to `createRunMeter`, and call `assertChatBudget` before a chat turn writes anything.
- Take `apps/web/src/ui/hooks/useBudgetOverrides.ts`, the `ai.budgets` query key and `ui/pages/settings/DomainAccess.tsx` if you have not rewritten that page, and the two `budget_override.*` lines in `ui/lib/activity-words.ts`.
- Add `CHAT_TENANT_DAILY_COST_USD` and `CHAT_USER_DAILY_COST_USD` to `.dev.vars.example` (blank) and run `pnpm types`. Add them to BOTH tomls only to turn a cap on.
- If your code matches on the exact `details` of a 429 `ai_budget_exceeded` or `agent_runs_limit`, expect the extra fields.
- Take `docs/CONCEPTS.md` §9 ("Budgets per agent and per domain"), §16 (`streamChat`) and §20, and the CLAUDE.md files under `apps/web/src/api/services/`, `db/schema/` and `ui/pages/settings/`, where you have not rewritten them.

## Conflicts to expect

- `apps/web/src/api/services/agents/runs.ts`, if you changed `assertCapacity` → it now resolves the chain and runs the tenant check last → keep your gate inside the `tenantCheck` callback, or before the chain.

## Verify

- `pnpm db:generate` prints "No schema changes, nothing to migrate" after the migration is in.
- `pnpm test api apps/web/tests/api/domain-budgets.test.ts` passes.
- `pnpm test api apps/web/tests/api/agent-volume.test.ts apps/web/tests/api/rls-coverage.test.ts` passes.
- `pnpm gate` passes.
