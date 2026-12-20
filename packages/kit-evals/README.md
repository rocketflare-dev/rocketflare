# @rocketflare/kit-evals

What the app's eval suites run on: targets that drive the app in-process, judges, scoring, datasets,
retrieval, spend and transcripts. Evals call real models and cost money, so only a person runs them
(`pnpm eval`). How to use it: `docs/EVALS.md`; the judges and targets:
`.claude/skills/rf-evals/reference.md`.

**Not here:** the suites, datasets, baselines and vitest configuration, which are the app's (`apps/evals/`).

## Where it sits

Imports: `@rocketflare/kit-agents`, `@rocketflare/kit-ai`, `@rocketflare/kit-contracts`,
`@rocketflare/kit-core`, `@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-testkit`.

It runs in the eval app only, under vitest 4, the version `vitest-evals` supports.

A suite imports the front door, `@rocketflare/kit-evals`.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: the front door (`index`), the three targets (agents, chat, skills), the judges and their harness, scoring, datasets, corpora, retrieval, facts, providers, spend, transcripts, fixtures |

## How it works

A suite calls a target over a dataset. The target runs the real agent runtime or chat route against the
eval database, each case in its own organisation, and judges score the answer.

## Where a new thing goes

- **A judge every app could use:** `judges.ts`, exported from `index.ts`, with a line in the skill's
  reference
- **A kind of target:** `<name>-target.ts`, exported from `index.ts`
- **An app's own judge, target, dataset or suite:** `apps/evals/`

## Rules you must not break

- **Nothing in the gate imports this package**
- **Spend is read from the ledger** (`spend.ts`): the case's own organisation's usage rows, less the judge's.
  Never count tokens from a stream
- The app is reached through the test kit's app under test, never by an `apps/web` path

## Testing it

The unit tests call no model and no database, and run in the eval app.

- `pnpm --filter ./apps/evals test` (in an app: `TEST_KIT_PACKAGES=kit-evals pnpm --filter ./apps/evals test`)
- `pnpm --filter @rocketflare/kit-evals typecheck`
