---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./config#aiConfig
    change: compatible
  - row: kit-ai/./models/configs#aiProviderCatalog
    change: compatible
---

## What changed

An optional config var, `AI_PLATFORM_CHAT_MODEL`, picks the Anthropic model the platform tier (the operator's `ANTHROPIC_API_KEY`) answers with. Unset, nothing changes: the platform runs `DEFAULT_MODELS.anthropic`.

- kit-ai `config.ts`: `AI_PLATFORM_CHAT_MODEL` joins the slice beside `ANTHROPIC_API_KEY`. Blank is unset, as for every kit var (`wrangler dev` passes `KEY=` as `''`). A value is trimmed and must be a `claude-…` id that `MODEL_PRICES.anthropic` prices. Any other value fails config loading with `AI_PLATFORM_CHAT_MODEL: must be a Claude model id the kit prices …`, so a typo never reaches the first chat and platform spend is never recorded at zero. `platformChatModel(cfg)` is its one reader.
- kit-ai `models/internal/resolve.ts`: `platformChat()` answers with `platformChatModel(cfg)`. That covers chat resolution, readiness, the decisions fallback and the agent-models list.
- kit-ai `models/configs.ts`: `aiProviderCatalog` sets the Anthropic provider's `defaultModel` from it, so Settings → AI offers that model first for a new Anthropic config.
- kit-tools `provision/app-secrets.mjs`: the key joins `KIT_CONFIG_KEYS`, so a secret of that name is refused, as for every kit config key.
- `DEFAULT_MODELS` is unchanged. A tenant's own chat config still wins over the platform tier.
- Docs: `docs/CONCEPTS.md` (the resolver), `SETUP.md` (the platform key), and kit-ai's `models/README.md`.

## How to apply

- Nothing to do to keep the kit's default.
- To run another Claude model on the platform key, set `AI_PLATFORM_CHAT_MODEL = "<model id>"` in both tomls' `[vars]`. Locally, keep a `.dev.vars.example` line commented out, since a blank line unsets it.
- An app that edited `DEFAULT_MODELS.anthropic` to change the platform's model: release that edit and set the var instead.
- An app that already added this var to kit-ai and kit-tools: take the kit's files at the upgrade. They are the same text, so the app's package edits merge away.

## Conflicts to expect

None for an app that made the same edit.

## Verify

- `pnpm test config packages/kit-ai/tests/config/platform-chat-model.test.ts` and `pnpm test api packages/kit-ai/tests/api/ai-config.test.ts` pass.
- `pnpm gate` passes.
