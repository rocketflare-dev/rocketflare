---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./models/agent-models#assignAgentModelAs
    change: compatible
---

## What changed

While a cost cap applies, a chat call on a model the deployment pays for and the price table cannot cost is refused before it is made, so a cap that counts priced usage rows always sees the spend.

- `resolveChat` answers 503 `ai_not_configured`, `details.reason: 'unpriced_model'`, for the platform key, the Workers AI binding or a tenant's `workers_ai` row on an unpriced model, when any of `CHAT_TENANT_DAILY_COST_USD`, `CHAT_USER_DAILY_COST_USD`, `AGENT_TENANT_DAILY_COST_USD` or `KNOWLEDGE_TENANT_DAILY_COST_USD` is set; a unit's `streamChat` and `ctx.ai.structured` also count the unit's own `budget.dailyCostUsd`.
- `PUT /api/ai/agent-models/:promptKey` refuses to pin such a model: 400 `validation_failed` on `model`.
- `assignAgentModelAs` takes optional `cfg` and `platform`; with both, it runs that check.
- A tenant's own key is unchanged: its spend is its own.

## How to apply

- Take the kit's `packages/kit-ai` and `packages/kit-sdk` (they arrive with the kit upgrade).
- In `apps/web/src/api/routes/ai-agent-models.ts`, pass `cfg` (from `withAuthAndDb(c)`) and `platform: platformOf(c)` to `assignAgentModelAs` in the `PUT` handler, as the kit's route now does.
- Before upgrading, if the app sets any daily cost cap (`CHAT_TENANT_DAILY_COST_USD`, `CHAT_USER_DAILY_COST_USD`, `AGENT_TENANT_DAILY_COST_USD`, `KNOWLEDGE_TENANT_DAILY_COST_USD`) or a unit declares `budget.dailyCostUsd`, find the stored model choices the deployment pays for that name a model the price table (`MODEL_PRICES` in `packages/kit-contracts/src/ai/pricing.ts`) does not list. After the upgrade those calls answer 503 `ai_not_configured`, `details.reason: 'unpriced_model'`. List the candidates, then compare each model with the table (a model is priced when a table key for its provider is a prefix of its id):

  ```sql
  -- Pins: model overrides in agent_models, and the provider they land on (no row = the platform tier).
  select am.tenant_id, am.prompt_key, am.model, coalesce(c.provider, 'platform') as provider
  from agent_models am
  left join ai_configs c
    on c.id = coalesce(am.ai_config_id,
         (select d.id from ai_configs d
          where d.tenant_id = am.tenant_id and d.scope = 'chat' and d.is_default))
  where am.model is not null and (c.id is null or c.provider = 'workers_ai');
  -- Tenant rows on the Workers AI binding.
  select tenant_id, label, model from ai_configs where scope = 'chat' and provider = 'workers_ai';
  ```

  The Usage page (Settings → Usage) also counts the calls on such models as unpriced calls (`unpricedCalls`). For each one, choose a listed model for that prompt key or row in Settings → AI, or add the model's price to `MODEL_PRICES` (a kit package edit that `pnpm kit:upgrade` merges).
- Any one daily cap now covers every caller of the resolver, not only the surface it names: under a chat-only cap, an agent run, a knowledge job or a unit's `streamChat` on an unpriced platform-billed model fails at resolve with the same 503.

## Conflicts to expect

- `apps/web/src/api/routes/ai-agent-models.ts` if the app changed the `PUT` handler: keep the app's change and add the two arguments.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test api packages/kit-ai/tests/api/security/unpriced-model-under-cost-cap.test.ts` passes.
