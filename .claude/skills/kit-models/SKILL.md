---
name: kit-models
description: Kit repository only. Refresh the kit's model catalogue against what the vendors ship — research new, deprecated and retired models, update the traits, prices, pickers, presets and eval defaults, then prove every offered model with a live smoke (pnpm kit:models-smoke). Use when asked to check for new models, refresh model prices, update the model list, or when a vendor ships a model.
argument-hint: "[provider]"
---

# Refresh the model catalogue

The kit talks to providers through its own client (`packages/kit-ai/src/models/internal/client.ts`):
no vendor SDK beyond `@anthropic-ai/sdk`, by the owner's decision. What churns with each vendor
release is **data**, and this skill keeps it current. Run it every few weeks, or when a vendor
ships. One run is one branch, one commit, one porting note.

## The rules for what the kit offers

- **Frontier-class only**, open weights included: Haiku-tier and up. A small or older model leaves
  the picker even when it still works; a stored config naming it keeps working (pickers are an
  affordance, never validation).
- **Every offered model is priced** where the kit prices that provider, and **passes the smoke**.
- Cheapest first in every picker list.
- Picker changes are taste: show the owner the proposed lists before editing them.

## 1. Inventory

Read the data and its "checked" dates:

| What | Where |
|---|---|
| Per-model request rules, `MODEL_TRAITS_CHECKED` | `packages/kit-contracts/src/ai/internal/models.ts` |
| Prices, `PRICES_UPDATED` | `packages/kit-contracts/src/ai/pricing.ts` |
| Vendor retirements, `MODEL_RETIREMENTS` (Settings → AI warns from it) | `packages/kit-contracts/src/ai/config.ts` |
| `DEFAULT_MODELS`, `PROVIDER_PRESETS` (Fireworks, Moonshot, OpenRouter, rerankers) | `packages/kit-contracts/src/ai/config.ts` |
| Pickers, `WORKERS_AI_TOOL_CHOICE_MODELS`, `WORKERS_AI_PICKER_MODELS` | `packages/kit-ai/src/models/providers.ts` |
| Gemini ids the smoke proves | `GEMINI_CHAT_MODELS` in `scripts/models-smoke.ts` |
| Eval targets (Gemini, Fireworks defaults) | `packages/kit-evals/src/providers.ts`, `docs/EVALS.md` |
| The audit's cost table | `.claude/skills/rf-security/tools/prices.json` |
| Anthropic SDK | `npm view @anthropic-ai/sdk version` vs `pnpm-lock.yaml` |

## 2. Research

Spawn ONE `web-fetch` agent. Its brief names the pages and the date the data was last checked:

- OpenAI: `developers.openai.com/api/docs/models` (and each new model's page), `/pricing`,
  `/changelog`, `/deprecations`
- Anthropic: `platform.claude.com/docs/en/about-claude/models/overview`, `/pricing`,
  `/model-deprecations`, and each new model's page
- Gemini: `aistudio.google.com/docs/changelog`, `aistudio.google.com/docs/openai`
- Fireworks: the account's own list, which is authoritative for what the key can call:
  `curl -H "Authorization: Bearer $FIREWORKS_API_KEY" https://api.fireworks.ai/inference/v1/models`
  (never print the key)

Ask for: models released, deprecated or retired since the checked date with exact ids and dates;
for each new chat model, **how it reasons**: a token budget or an effort, the effort values it
takes (does it take `none`, `minimal`, `xhigh`, `max`?), whether it can stop reasoning at all, and
its **maximum output tokens** (a budget model's ceiling is that less the answer's room, never above
32,000); then temperature, forced `tool_choice`, image input, and per-million prices (input,
cached, cache write, output). **Tell it to read the verbatim page text, never a page summary**: a summary once
reported "nothing new since October" over a page listing a dozen releases.

Workers AI is read with wrangler from `apps/web` (`pnpm exec wrangler ai models list --json`).
**The list stops at 54 entries**: check a specific model with
`pnpm exec wrangler ai models schema <model>` (it declares `tool_choice` or not) before calling it
gone.

## 3. Try candidates before adding them

```bash
pnpm kit:models-smoke --provider openai --model gpt-6.3-astra
```

`--model` takes an id that is not offered yet. A row reads `TRAIT MISJUDGED` when the call passed
only after the client recovered from a 400: the traits in `internal/models.ts` sent something the
model refuses (an effort it lacks, `temperature`, a thinking mode). Fix the rule, not the model.

## 4. Update

Edit the data; bump `MODEL_TRAITS_CHECKED` and `PRICES_UPDATED` to today. **Every new chat model
gets its reasoning mapped** in `packages/kit-contracts/src/ai/internal/models.ts`: its traits
(budget, adaptive or effort; whether it can stop) and `reasoningControl` (which of Light · Standard
· Deep · Maximum it offers and what each sends; a budget model's output limit for its ceiling).
The smoke's `levels` column then proves each level is accepted. Every model a vendor
has announced a retirement date for goes in `MODEL_RETIREMENTS` with the vendor's replacement, so a
tenant still on it sees "retires <date>" in Settings → AI before it breaks; a retired entry stays. Add a test case to
`packages/kit-contracts/tests/config/model-traits.test.ts` or `pricing.test.ts` only for a NEW rule
(a new effort floor, a new family), never one per model. A kit-only UI test that pins a preset's
default model (`apps/web/tests/kit-only/ui/ai-settings.test.tsx`, `ai-config-form.test.tsx`)
follows a preset change.

## 5. Prove it

```bash
pnpm test --kit kit-contracts,kit-ai,kit-evals   # offline: every offered model priced, traits parse, thinking saveable
pnpm kit:models-smoke                            # live: every offered model, every provider with a key
```

The smoke runs each offered chat model through a streamed two-turn tool loop with thinking on and
a one-line call with thinking off, and each embeddings model once. Keys come from the environment,
then `apps/web/.dev.vars`: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`,
`FIREWORKS_API_KEY`, and `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` (Workers AI AI-run
permission) for Workers AI. A provider without a key is skipped and printed as skipped: say so in
the report, never call it verified. A full run costs a few cents. Every row green, no
`TRAIT MISJUDGED`, before the commit.

## 6. Ship

On a branch (a worktree: the main checkout is shared):

1. A porting note, `docs/upgrades/unreleased/models-<yyyy-mm-dd>.md`: what an app's tenants see
   change (picker lists, a preset's default model, a fixed request shape), and that a stored config
   naming a dropped model keeps working.
2. `pnpm kit:regen`, then `pnpm gate`.
3. One commit. Push and open the PR only when the owner asks.

Report to the owner: the smoke table, what changed per file, what was skipped and why, and anything
found but not changed (a vendor retiring a model a preset still names, a price not confirmed).
