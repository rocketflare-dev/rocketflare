# @rocketflare/kit-evals

The eval kit the app's suites (`apps/evals/suites`) run on: targets that drive the app in-process
(an agent run, a chat turn, a skill read by a model), judges and their harness, scoring, datasets
and corpora, retrieval, facts, providers, spend and transcripts. Evals call real models and cost
money, so they run only when a person runs `pnpm eval`, never in the gate. The how-to is
`docs/EVALS.md`; the catalogue of judges and targets is the `rf-evals` skill's
`.claude/skills/rf-evals/reference.md`.

**Not here:** the suites, the datasets and the baselines, which are the app's
(`apps/evals/suites`, `apps/evals/datasets`, `apps/evals/baselines`), and the eval app's vitest
configuration and global setup (`apps/evals/global-setup.ts`).

## Where it sits

Imports: `@rocketflare/kit-agents`, `@rocketflare/kit-ai`, `@rocketflare/kit-contracts`,
`@rocketflare/kit-core`, `@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-testkit`.

Imported by: no other kit package. The eval app's suites import it by name.

kit-evals runs under vitest 4 in Node (the version `vitest-evals` supports), in the eval app only.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: the front door (`index`), the three targets (agents, chat, skills), the judges and their harness, scoring, datasets, corpora, retrieval, facts, providers, spend, transcripts, fixtures |

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports`: the front door (`@rocketflare/kit-evals`, every
  name a suite imports), `@rocketflare/kit-evals/facts` and
  `@rocketflare/kit-evals/conflict-chat`.
- **Kit-internal:** none.
- **Private:** every other module, reached through the front door.

## How it works

A suite calls a target over a dataset: `agentHarness` and `chatHarness` run the real agent runtime
and the real chat route in-process against the eval database the global setup migrates, with the
model the run names; `skillHarness` reads a skill's documents into a model's context. Each case's
answer goes to the judges, which score it (a judge that needs a model goes through the judge
harness), and the run's transcript and spend are written beside the results. A baseline is a
recorded run; `--compare` reads a run against it.

## Where a new thing goes

- **A judge every app could use:** `judges.ts`, exported from `index.ts`, with a line in the
  skill's reference.
- **A new kind of target:** `<name>-target.ts`, beside the three, exported from `index.ts`.
- **An app's own judge, dataset or suite:** not here, in `apps/evals/`. An app's own target is
  too: it builds on the front door's `caseWorld`, `withEvalScope`, `tenantSpend` and `promptHash`
  (docs/EVALS.md "Write a suite").

## Rules you must not break

- **Never in the gate.** Nothing in the gate imports kit-evals; its suites run under `pnpm eval`.
- **Spend is read from the ledger.** Every model call the app makes is an `ai_usage` row; a case
  runs in its own tenant, so its spend is that tenant's rows less the judge's (`spend.ts`).
  A target never counts tokens from the stream.
- **The app is driven, not imported.** A target reaches the app through the test kit's app under
  test, never by an `apps/web` path.

## Testing it

The eval kit's unit tests live in it, under `tests/evals/` (no model, no database), and
run in the eval app beside its own (`apps/evals/vitest.unit.config.ts`). The app's datasets and
its compare script keep their tests in `apps/evals/tests`.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them over an app (after editing the package, or after an upgrade merged a release into the edit): `TEST_KIT_PACKAGES=kit-evals pnpm --filter ./apps/evals test`
(`all` names every package); a host test of a unit the app removed can then fail.
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them, with the app's own: `pnpm --filter ./apps/evals test`.
- One file: `pnpm --filter ./apps/evals exec vitest run --config vitest.unit.config.ts
  ../../packages/kit-evals/tests/evals/scoring.test.ts`.
- A suite against a real model: `pnpm eval <suite>` (costs money).
- The package alone: `pnpm --filter @rocketflare/kit-evals typecheck`.
