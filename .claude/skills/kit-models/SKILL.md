---
name: kit-models
description: Kit repository only. Refreshes the kit's model catalogue against what the vendors ship. Researches new, deprecated and retired models, updates the traits, prices, pickers, presets and eval defaults, then proves every offered model with a live smoke (pnpm kit:models-smoke). Use when asked to check for new models, refresh model prices, update the model list, or when a vendor ships a model.
argument-hint: "[provider]"
---

# Refresh the model catalogue

One run is one branch, one commit, one porting note.

- **Frontier-class only**, open weights included: Haiku-tier and up. A weaker model leaves the picker; a stored
  config naming it keeps working.
- **Every offered model is priced** where the kit prices that provider, and **passes the smoke**.
- Cheapest first in every picker list.
- **Show the owner the proposed lists before editing them.**
- No vendor SDK beyond `@anthropic-ai/sdk`. Never print a key.

## 1. Inventory

| What | Where |
|---|---|
| request rules per model, `MODEL_TRAITS_CHECKED` | `packages/kit-contracts/src/ai/internal/models.ts` |
| prices, `PRICES_UPDATED` | `packages/kit-contracts/src/ai/pricing.ts` |
| `MODEL_RETIREMENTS`, `DEFAULT_MODELS`, `PROVIDER_PRESETS` | `packages/kit-contracts/src/ai/config.ts` |
| pickers, `WORKERS_AI_TOOL_CHOICE_MODELS`, `WORKERS_AI_PICKER_MODELS` | `packages/kit-ai/src/models/providers.ts` |
| Gemini ids the smoke proves | `GEMINI_CHAT_MODELS` in `scripts/models-smoke.ts` |
| eval targets | `packages/kit-evals/src/providers.ts`, `.claude/skills/rf-evals/reference.md` |
| the security audit's cost table | `.claude/skills/rf-security/tools/prices.json` |
| the Anthropic SDK | `npm view @anthropic-ai/sdk version` against `pnpm-lock.yaml` |

## 2. Research

Spawn ONE `web-fetch` agent, naming these pages and the date last checked:

- OpenAI: `developers.openai.com/api/docs/models` (and each new model's page), `/pricing`, `/changelog`,
  `/deprecations`
- Anthropic: `platform.claude.com/docs/en/about-claude/models/overview`, `/pricing`, `/model-deprecations`, and each
  new model's page
- Gemini: `aistudio.google.com/docs/changelog`, `aistudio.google.com/docs/openai`

Ask for models released, deprecated or retired since that date, with exact ids and dates, and for each new chat
model:

- **how it reasons**: a token budget or an effort, the effort values it takes, whether it can stop reasoning;
- its maximum output tokens;
- temperature, forced `tool_choice`, image input;
- prices per million tokens: input, cached, cache write, output.

**Tell it to read the verbatim page text, never a summary**, which can report nothing new over a page that lists
releases.

Yourself, for the two with a list to call:

- Fireworks: `curl -H "Authorization: Bearer $FIREWORKS_API_KEY" https://api.fireworks.ai/inference/v1/models`
- Workers AI, from `apps/web`: `pnpm exec wrangler ai models list --json`. **The list is truncated**: run
  `pnpm exec wrangler ai models schema <model>` before calling one gone.

## 3. Try candidates before adding them

```bash
pnpm kit:models-smoke --provider openai --model <id>
```

`TRAIT MISJUDGED` means the traits sent something the model refuses: fix the rule in `internal/models.ts`.

## 4. Update

1. Edit the data, and set `MODEL_TRAITS_CHECKED` and `PRICES_UPDATED` to today.
2. **Map every new chat model's reasoning**: its traits, and `reasoningControl` (which of Light, Standard, Deep and
   Maximum it offers, and what each sends). A budget model's ceiling is its output limit less the answer's room,
   never above 32,000.
3. Put every model with an announced retirement date in `MODEL_RETIREMENTS`, with the vendor's replacement. Entries
   stay after the date.
4. Add a test case to `packages/kit-contracts/tests/config/model-traits.test.ts` or `pricing.test.ts` only for a NEW
   rule, never one per model. A preset's new default also changes the test that pins it
   (`apps/web/tests/kit-only/ui/ai-settings.test.tsx`, `ai-config-form.test.tsx`).

## 5. Prove it

```bash
pnpm test --kit kit-contracts,kit-ai,kit-evals
pnpm kit:models-smoke                            # live: every offered model, every provider with a key
```

Every row is green, with no `TRAIT MISJUDGED`, before the commit. Keys come from the environment, then
`apps/web/.dev.vars`: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `FIREWORKS_API_KEY`, and
`CLOUDFLARE_ACCOUNT_ID` with `CLOUDFLARE_API_TOKEN` for Workers AI. **A provider without a key is skipped: report it
as skipped, never as verified.**

## 6. Ship

On a branch, in a worktree:

1. A porting note, `docs/upgrades/unreleased/models-<yyyy-mm-dd>.md`: what an app's tenants see change, and that a
   stored config naming a dropped model keeps working.
2. `pnpm kit:regen`, then `pnpm gate`.
3. One commit. Push and open the pull request only when the owner asks.

Report the smoke table, what changed per file, what was skipped and why, and anything found but not changed.
