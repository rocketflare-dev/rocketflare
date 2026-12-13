---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
---

## What changed

A unit's prompt entry may name the model it runs on at the platform tier, `platformModel: { provider, model }`, used only when that tier's provider matches and nothing assigns a model.

- `UnitPromptDefinition` (`@rocketflare/kit-contracts/ai/prompts`) is a unit's `prompts` entry: the UI-safe `PromptDefinition` plus the server-only `platformModel`.
- `resolveChat` takes `platformModel`; `ctx.ai.structured`, agent runs and agent replay pass the prompt's own (`promptPlatformModel(units, key)`). A tenant's own provider row and an `agent_models` assignment still win; another platform provider keeps its own model.
- Found in an app's replant: a domain whose prompts were measured on chosen models ran them all on the platform default.

## How to apply

- Nothing to do: a prompt without `platformModel` resolves as before.
- A unit that wants a prompt on a chosen platform model adds `platformModel: { provider: 'anthropic', model: '<id>' }` to its `prompts` entry; the model must be priced while a cost cap applies, as any platform model.

## Conflicts to expect

- An app that edited `packages/kit-contracts/src/ai/prompts.ts` for the same purpose with a narrower `provider` type: take the kit's (`AiProvider`), which accepts the narrower value.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test api packages/kit-ai/tests/api/platform-model.test.ts` passes.
- `pnpm gate` passes.
