---
breaking: false
migrations: []
areas: [ai, ui, agents]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./models/schema#aiConfigs
    change: compatible
  - row: kit-ai/./schema#aiConfigs
    change: compatible
  - row: kit-ai/./models/types#ChatParams
    change: compatible
  - row: kit-ai/./models/types#ModelCallOptions
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#modelCallParams
    change: compatible
  - row: kit-contracts/./ai/config#ModelCallOptions
    change: compatible
  - row: kit-contracts/./ai/config#ThinkingSetting
    change: compatible
  - row: kit-contracts/./ai/config#aiConfigListResponseSchema
    change: compatible
  - row: kit-contracts/./ai/config#aiConfigSchema
    change: compatible
  - row: kit-contracts/./ai/config#upsertAiConfigRequestSchema
    change: compatible
  - row: kit-contracts/./routes/ai#listAiConfigsRoute
    change: compatible
  - row: kit-contracts/./routes/ai#upsertAiConfigRoute
    change: compatible
  - row: kit-sdk/./ai#ModelCallOptions
    change: compatible
  - row: kit-ui/./hooks/useAiConfig#configsForScope
    change: compatible
  - row: kit-ui/./hooks/useAiConfig#useAiConfigs
    change: compatible
  - row: kit-ui/./hooks/useAiConfig#useUpsertAiConfig
    change: compatible
  - row: kit-ui/./hooks/useAiConfigForm#useAiConfigForm
    change: compatible
---

## What changed

Reasoning is one setting for every model, Off · Light · Standard · Deep · Maximum, mapped to each model's own control, chosen in Settings → AI and settable per agent or per call with `reasoning`.

- Settings → AI's thinking switch and free budget field become a "Reasoning" picker; each option says what it means on the chosen model ("Deep · 16,384 tokens", "Deep · high effort").
- Each model maps the levels to its own control: a token budget (Claude 4.5 and earlier, Anthropic-compatible vendors, capped at the model's output limit and Anthropic's 32,000), Claude 4.6+'s `output_config.effort`, OpenAI's `reasoning.effort`, or Gemini's `reasoning_effort` on Google's OpenAI-compatible endpoint.
- A model that cannot stop reasoning offers Default instead of Off, which sends no setting so the provider's recommended depth applies; OpenAI's always-reasoning models (GPT-6 Astra, Sol 6.1 and later, GPT-5.0–5.5, the o-series) set to off now get OpenAI's default effort rather than the lowest.
- `ModelCallOptions.reasoning` (`'off' | 'light' | 'standard' | 'deep' | 'max'`): an agent's `meta.modelCall` sets it for every call, a call's own options win for that call.
- A non-streamed Anthropic call whose output cap passes 21,333 tokens (a large budget) now streams and returns the final message; the SDK refused it before.

## How to apply

- Nothing to do for stored configs: one saved before levels sends exactly what it did (its budget, or the model's default depth) until it is saved again; the picker shows it as Custom or Standard. <!-- applies: info -->
- An agent that should reason more or less than its config declares `meta.modelCall: { reasoning: 'deep' }` (or sets `reasoning` on one call); never a vendor field. <!-- applies: info -->
- In the app's edited `apps/web/src/ui/pages/settings/AiConfigModal.tsx`, replace the thinking switch and budget input with a select over `reasoningOptions` bound to `fields.reasoning` / `fields.setReasoning`, showing `err('thinking')` under it; the old fields still work, deprecated. <!-- applies: edited apps/web/src/ui/pages/settings/AiConfigModal.tsx -->
- Where the app's own code reads `useAiConfigForm`'s `offersThinking`, `takesBudget`, `thinkingEnabled` or `thinkingBudget`, move to `offersReasoning`, `reasoningOptions` and `reasoning`. <!-- applies: grep apps/** (offersThinking|takesBudget|thinkingEnabled|thinkingBudget) -->

## Conflicts to expect

An app that edited `packages/kit-contracts/src/ai/internal/models.ts` or `packages/kit-ai/src/models/internal/client.ts` merges its own model rules with the kit's.

## Verify

- `pnpm gate` passes.
- Settings → AI offers the levels for the configured model and saves one.
