---
breaking: false
migrations: []
areas: [shared, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Settings → AI offers an OpenRouter preset for an `openai_compatible` chat provider: base URL `https://openrouter.ai/api/v1`, default model `openai/gpt-6-luna`.

- `PROVIDER_PRESETS` (`@rocketflare/kit-contracts/ai/config`) gains `openrouter`, offered for the `chat` scope only. Found in an app's replant, which had restored it from its 0.x preset list.

## How to apply

- Nothing to do. An app that added the same preset by editing `packages/kit-contracts/src/ai/config.ts`: take the kit's entry (it names its scope and its note is generic).

## Conflicts to expect

- `packages/kit-contracts/src/ai/config.ts`, in an app that added an `openrouter` preset itself: keep the kit's.

## Verify

- `pnpm gate` passes.
