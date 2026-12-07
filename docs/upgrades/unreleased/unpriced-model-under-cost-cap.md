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
- If an organisation pinned an unpriced model on the platform tier and a cost cap is set, choose a priced model for that prompt key in Settings → AI, or add the model's price to `@rocketflare/kit-contracts/ai/pricing`.

## Conflicts to expect

- `apps/web/src/api/routes/ai-agent-models.ts` if the app changed the `PUT` handler: keep the app's change and add the two arguments.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test api packages/kit-ai/tests/api/security/unpriced-model-under-cost-cap.test.ts` passes.
