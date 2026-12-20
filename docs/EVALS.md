# Evals

Suites that answer one question: **did a prompt, model, tool or retrieval change make answers better or worse?** They
call real models and cost money. They are never part of the gate.

`/rf-evals` drives every step here. Every flag, judge, target and case field: `.claude/skills/rf-evals/reference.md`.

## Setup

1. `pnpm test:db:up`. Evals share this checkout's test database, and create and migrate it themselves
2. Put `ANTHROPIC_API_KEY` in `apps/web/.dev.vars`: it serves both the model under test and the judge. With no key
   every suite skips and says why
3. `pnpm eval`, or `pnpm eval <suite>` for one

Optional, in the same file:

| Key | For |
|---|---|
| `EMBEDDINGS_API_KEY`, or `GEMINI_API_KEY` | real embeddings. The corpus suites skip without one; other suites use made-up vectors and lean on word matching |
| `FIREWORKS_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | `--provider` and `--judge-provider` |
| `LANGFUSE_*`, `OTEL_EXPORTER_OTLP_*` | exporting the traces, tagged `rocketflare.eval=true` |

Nothing else is read from `.dev.vars`. A variable in the environment wins over the file.

## Layout

```
apps/evals/
  suites/<surface>/<name>.eval.ts     one describeCases(…) per suite
  datasets/<name>.jsonl               one EvalCase per line
  baselines/<suite>.json              committed scores of a known-good run
  .evals/runs/<ts>-<sha>.json         each run's full report (git-ignored)
  tests/                              checks that the datasets parse; in the gate
packages/kit-evals/                   targets, judges, scoring: import from '@rocketflare/kit-evals'
```

## Write a suite

```ts
// apps/evals/suites/agents/triage-ticket.eval.ts
import { triageTicketOutputSchema } from '@rocketflare/shared/ai/agents'
import { agentDirectory } from '@/api/services/agents/registry'
import { agentHarness, ContainsJudge, describeCases, loadDataset, RubricJudge, SchemaJudge } from '@rocketflare/kit-evals'

describeCases('agent · triage-ticket', {
  harness: agentHarness('triage-ticket', agentDirectory),
  judges: [SchemaJudge(triageTicketOutputSchema), ContainsJudge(), RubricJudge()],
  cases: loadDataset('triage-ticket'),
  threshold: 0.7, // mean judge score a case must reach
})
```

```jsonl
{"id":"billing-refund","input":{"subject":"Charged twice","body":"…"},"expected":{"contains":["billing"],"rubric":"Routes to billing with high priority; quotes the duplicate charge."}}
```

- Each judge reads what it needs from the case's `expected`, and is skipped for a case that declares nothing for it
- Each case runs in an organisation of its own, holding only its `context` documents
- Write 5 to 10 cases: the usual ones, one the model should refuse or not know, one that should call no tool
  (`"tools": [], "toolsMatch": "strict"`), and an edge case
- Use code judges first: they are free and never flaky. Use a model judge only for what a string cannot check
- `EVAL_TENANT=<slug> pnpm eval <suite>` runs over an existing organisation's rows, with `DATABASE_URL` at a local copy.
  **It writes to that organisation: never point it at a database you keep**
- To test a domain's own service, build a target from `caseWorld`, `withEvalScope`, `tenantSpend` and `promptHash`
  (`@rocketflare/kit-evals`)

## Corpora: a whole business's documents

A **corpus** is dozens of documents ingested once and shared by every case that asks about them, so ranking matters.
Put it anywhere under `datasets/`. The tests in `packages/kit-evals/tests/evals/corpus.test.ts` check that every quote is
verbatim in its document.

```
<name>/docs/<doc-id>.md   front matter (title, date, origin: upload|integration, source, kind) + markdown
<name>/corpus.json        optional {"organisation"}: whose knowledge base it is
<name>/retrieval.jsonl    {"id","query","expected":[{"doc","passage"}],"tags"}: the passage's TEXT, never a chunk id
<name>/chat.jsonl         EvalCase lines about the corpus (`context: []`)
<name>/entities.jsonl     {"entityType","name","aliases"}
<name>/facts.jsonl        {"id","entityType","entity","key","value","doc","quote","validFrom","validTo"}
<name>/conflicts.jsonl    {"id","entityType","entity","key","a","b","winner","why"}: pairs of fact ids
```

| Suite | Runs over a corpus with | Measures |
|---|---|---|
| `knowledge · retrieval` | `retrieval.jsonl` | whether search ranks the right passage high (recall, MRR, precision). No chat model |
| `chat · knowledge` | `chat.jsonl` | answers grounded in the corpus |
| `knowledge · facts` | `facts.jsonl` | facts extracted, conflicts caught, false alarms. It never fails a run |
| `chat · conflicts` | `conflicts.jsonl` | whether an answer gives both sides of a planted conflict, with sources |

Two options measure one change to retrieval. Compare at least three runs a side:

- `--rerank none|fireworks|workers-ai`. The default, `none`, searches without a reranker. `workers-ai` needs
  `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the environment. `RERANK_CANDIDATES=n` before the command sets how
  many passages it reorders. Scores differ by model, so set `RERANK_MIN_SCORE` from your own run
- `--context` writes a context line for every passage first, at one model call each

In `chat · conflicts`, read a failure's rationale before changing a prompt: the judge may reject a correct extra source.

## Skills

`skillHarness` gives a model a skill's `SKILL.md` and the documents it names, then asks for one step. Use it to check
that a skill's text leads to the right answer. `suites/skills/how-do-i.eval.ts` is the example: `PlacementJudge` scores
whether a request was placed as a domain, a plugin, a tenant or a new copy.

## Run and read

```
pnpm eval                                                      # everything
pnpm eval knowledge --case refund-window,not-covered
pnpm eval agents --model claude-haiku-5-5 --judge-model claude-opus-5-5
pnpm eval knowledge --provider fireworks --model accounts/fireworks/models/gpt-oss-120b
pnpm eval knowledge --judge-provider gemini                    # a non-Claude judge
pnpm eval:view                                                 # score changes since the last run, then the transcripts
```

- Keep the judge the same when you compare models
- A model with no price in the kit's table shows its cost as "—"
- For a failure, the run file holds the judge's rationale, the transcript, the tool calls and what search returned

## Baselines

1. Run, read the results, and agree they are the new normal
2. `pnpm eval:baseline [suite]` writes `apps/evals/baselines/<suite>.json` from the latest run (`--from <run.json>` for
   another). Commit it, and say why in the pull request
3. `pnpm eval --compare` then lists regressions, and exits 1 when a judge drops by more than `--threshold` (0.1)

**Never refresh a baseline to make a comparison pass.**

## Real traffic: thumbs and promotion

An admin turns a rated answer into a case:

```
pnpm cli feedback list --rating down
pnpm cli evals promote <messageId|runId> --dataset knowledge-chat
```

- The draft's `expected.output` is the answer somebody disliked. Correct it and write a rubric before committing
- **A promoted case is a customer's data.** The command asks before it writes. Remove names and emails before the line
  enters the repository

## CI

`.github/workflows/evals.yml` runs `pnpm eval --compare` when started by hand, or on a pull request labelled `run-evals`,
with the `ANTHROPIC_API_KEY` repository secret. It uploads the run file. Keep it out of the gate: models vary from run
to run.
