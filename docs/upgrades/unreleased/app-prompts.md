---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./unit#kitAiUnit
    change: compatible
  - row: kit-contracts/./ai/prompts#promptWithResolvedSchema
    change: compatible
  - row: kit-contracts/./ai/prompts#promptListResponseSchema
    change: compatible
  - row: kit-contracts/./routes/ai#listPromptsRoute
    change: compatible
  - row: kit-contracts/./routes/ai#updatePromptRoute
    change: compatible
  - row: kit-contracts/./routes/ai#clearPromptRoute
    change: compatible
  - row: kit-ui/./hooks/usePrompts#usePrompts
    change: compatible
  - row: kit-ui/./hooks/usePrompts#useUpdatePrompt
    change: compatible
  - row: kit-ui/./hooks/usePrompts#useClearPrompt
    change: compatible
---

## What changed

An app gives the kit's prompts its own default text, and appends its own text to any prompt, from an app-owned file (`src/app-prompts.ts`) that `src/kit.ts` hands to kit-ai's base unit.

- kit-contracts `ai/prompts`: `AppPrompts { defaults?, appendix? }`, and `appendedText` (optional, nullable) on a listed prompt (`promptWithResolvedSchema`).
- kit-ai: `createKitAiUnit(appPrompts)`; `kitAiUnit` is `createKitAiUnit()`, unchanged in behaviour.
- kit-ai `resolvePrompt`: the tenant's override, else the app's default (`defaults[key]`, a kit prompt only: the prompt stays `core`), else the kit's; then the appendix (`appendix[key]`, else `appendix['*']`), `{{vars}}` interpolated over the whole. Settings → Prompts lists the app's default as the prompt's default and the appendix as `appendedText`.
- The scaffold: a new `apps/web/src/app-prompts.ts` exporting an empty `AppPrompts`, and `src/kit.ts` passing it (`createKitAiUnit(appPrompts)` in place of `kitAiUnit`). An empty file changes nothing.
- Docs: `docs/CONCEPTS.md` (§1 prompts), `.claude/rules/kit/api.md`, `packages/kit-ai/README.md`.

## How to apply

- Add `apps/web/src/app-prompts.ts`, taken from the kit: `export const appPrompts: AppPrompts = {}` (type from `@rocketflare/kit-contracts/ai/prompts`). The upgrade adds it to an app without one. The file is app-owned, like `src/kit.ts`: an app that already has its own keeps it, and the kit's empty file is reported as a diff, never a collision.
- In `apps/web/src/kit.ts`, import `createKitAiUnit` from `@rocketflare/kit-ai/unit` instead of `kitAiUnit`, import `appPrompts` from `./app-prompts`, and replace `kitAiUnit` in the kit's unit list with `createKitAiUnit(appPrompts)`.
- To change the `chat` prompt's default for every organisation, put the text in `defaults.chat` instead of editing kit-ai's `CORE_PROMPT_REGISTRY`; to add a house style to every prompt, put it in `appendix['*']` instead of appending it in each agent.
- A test that compares a resolved prompt with the override's text alone adds the app's appendix (`promptAppendix(units, key)`), as kit-ai's `ai-prompts` test does.
- If the app added `AppPrompts` to kit-contracts' `ai/prompts.ts` and the resolve order to kit-ai's `prompts/internal/registry.ts` and `unit.ts` (with the `app-prompts` and `ai-prompts` tests and the README row), take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the two packages go away.

## Conflicts to expect

`apps/web/src/kit.ts`, for an app that changed the same lines: keep the app's file with the three edits above. An app that already has kit-ai's `tests/api/app-prompts.test.ts` differs from the kit's only in its import order: take the kit's file.

## Verify

- `pnpm test api packages/kit-ai/tests/api/app-prompts.test.ts` passes.
- `pnpm test config tests/config/app-prompts.test.ts` passes.
- `pnpm gate` passes.
