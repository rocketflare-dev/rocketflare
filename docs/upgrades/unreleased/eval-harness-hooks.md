---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-evals/.#agentHarness
    change: compatible
  - row: kit-evals/.#DescribeCasesOptions
    change: compatible
  - row: kit-evals/.#EVAL_PROVIDERS
    change: compatible
---

## What changed

The eval targets take hooks that run in the case's own tenant, `describeCases` takes a suite's own skip, and `--provider openai` runs a target on OpenAI's API.

- `agentHarness(key, agents, { prepare, observe })`: `prepare(world, evalCase)` seeds the tenant and answers the run's input (default `evalCase.input`); `observe(world, evalCase, input)` reads what the run left into `artifacts.observed`.
- `chatHarness({ seed, inspect, evidence })`: `seed(world, evalCase)` runs before the turn, `inspect(world, seeded)` after it into `artifacts.inspected`; `evidence: '<tool prefix>'` adds those tools' results to `artifacts.retrieved` and keeps them whole in `artifacts.evidence`.
- `describeCases(name, { …, skipIf })`: skipped when `skipIf()` is true, on top of the missing-model-key check.
- `EVAL_PROVIDERS.openai`: the `openai` provider at `https://api.openai.com/v1` on `OPENAI_API_KEY`, at the kit's default chat model for it; `pnpm eval` reads `OPENAI_API_KEY` from `.dev.vars`.
- New public types from `@rocketflare/kit-evals`: `AgentHarnessOptions`, `ChatHarnessOptions`, `CaseWorld`.
- Without the new options every target behaves as before.

## How to apply

- Take the kit packages (`packages/kit-evals`).
- An app that edited kit-evals to add these hooks or the `openai` entry: put the kit's files back and use the options. Artifacts from the hooks land under `observed`, `inspected` and `evidence`; a judge that read a hook's keys from the top of `artifacts` reads them from there.
- Take `apps/evals/scripts/eval.mjs` (`OPENAI_API_KEY` in the keys it reads) unless the app edited it; then add the key to `DEV_VARS_KEYS` and the `keyFor` table by hand.

## Conflicts to expect

- `apps/evals/scripts/eval.mjs` → one key in `DEV_VARS_KEYS` and one in `keyFor` → keep the app's own keys, add `OPENAI_API_KEY`.

## Verify

- `pnpm --filter @rocketflare/evals test` passes (`packages/kit-evals/tests/evals/harness-hooks.test.ts`).
- `pnpm gate` passes.
