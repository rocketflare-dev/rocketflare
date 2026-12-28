# rf-evals: reference

Evals call real models and cost money. Contents: [Setup](#setup) · [Layout](#layout) · [Commands](#commands) ·
[A suite](#a-suite) · [`EvalCase`](#evalcase) · [Judges](#judges) · [Targets](#targets) · [Corpora](#corpora) ·
[Run file](#run-file) · [Baselines](#baselines) · [CI](#ci)

## Setup

1. `pnpm test:db:up`. Evals share this checkout's test database, and create and migrate it themselves.
2. Put `ANTHROPIC_API_KEY` in `apps/web/.dev.vars`: it serves both the model under test and the judge. With no key
   every suite skips and says why.
3. `pnpm eval`, or `pnpm eval <suite>` for one.

Optional, in the same file. Nothing else is read from it, and a variable in the environment wins over it:

| Key | For |
|---|---|
| `EMBEDDINGS_API_KEY`, or `GEMINI_API_KEY` | real embeddings. The corpus suites skip without one; other suites use made-up vectors and lean on word matching |
| `FIREWORKS_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | `--provider` and `--judge-provider` |
| `LANGFUSE_*`, `OTEL_EXPORTER_OTLP_*` | exporting the traces, tagged `rocketflare.eval=true` |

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

## Commands

| Command | What it does |
|---|---|
| `pnpm eval [suite…]` | Run the suites under `apps/evals/suites/` whose path contains the filter (all by default). Writes `apps/evals/.evals/runs/<ts>-<sha>.json` |
| `--case id,id` | Only these case ids |
| `--model <id>` | The TARGET's model |
| `--judge-model <id>` | The JUDGE's model |
| `--provider anthropic\|fireworks\|openai\|gemini` | The target's provider (`anthropic` by default), with `FIREWORKS_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` in `.dev.vars` |
| `--judge-provider …` | The same for the judge |
| `--rerank none\|fireworks\|workers-ai` | Knowledge search's reranker (default `none`): see "Corpora" |
| `--context` | Situate each passage with the target model before it is indexed, at one model call each |
| `--compare [baseline\|<run.json>]` | Diff against the committed baselines (default) or another run; exit 1 on a regression |
| `--threshold 0.1` | The per-judge drop that counts as a regression |
| `--concurrency 2` | Suite files run at once; provider rate limits are the ceiling |
| `pnpm eval:baseline [suite…] [--from <run.json>]` | Write `apps/evals/baselines/<suite>.json` from the latest (or named) run |
| `pnpm eval:view [a.json [b.json]] [--compare …]` | Print the score diff, then serve the report UI |
| `pnpm --filter @rocketflare/evals test` | The datasets parse (no model, no database) |
| `pnpm cli feedback list [--rating up\|down] [--target message\|agent_run] [--json]` | The thumbs queue (admin+) |
| `pnpm cli evals promote <id> --dataset <name> [--run] [--id <caseId>] [--dir <path>] [--yes]` | Append a draft case from a real message or run (admin+). Refuses to write tenant data unconfirmed |

## A suite

```ts
// apps/evals/suites/orders/triage-ticket.eval.ts
import { TRIAGE_TICKET_AGENT, triageTicketOutputSchema } from '@rocketflare/shared/orders/index'
import { agentHarness, ContainsJudge, describeCases, loadDataset, RubricJudge, SchemaJudge } from '@rocketflare/kit-evals'

describeCases('agent · orders · triage-ticket', {
  harness: agentHarness(TRIAGE_TICKET_AGENT), // the app's agents; a directory of your own is the 2nd argument
  judges: [SchemaJudge(triageTicketOutputSchema), ContainsJudge(), RubricJudge()],
  cases: loadDataset('orders-triage-ticket'),
  threshold: 0.7, // mean judge score a case must reach
})
```

Worked agent suites, with their datasets and baselines: `packages/kit-examples/src/example-agents/evals/`.
`pnpm examples add example-agents` copies them into `apps/evals/` with the domain.

- Each case runs in an organisation of its own, holding only its `context` documents.
- `EVAL_TENANT=<slug> pnpm eval <suite>` runs over an existing organisation's rows, with `DATABASE_URL` at a local copy.
  **It writes to that organisation: never point it at a database you keep.**

## `EvalCase`

The schema is `packages/kit-contracts/src/ai/evals.ts`.

```jsonc
{
  "id": "refund-window",                 // lowercase, unique in the dataset — baselines key on it
  "input": "How long do customers have to ask for a refund?",   // chat: a string; agent: its input object
  "messages": [{ "role": "user", "content": "…" }, { "role": "assistant", "content": "…" }],  // chat history, oldest first
  "context": [{ "title": "Refund policy", "text": "…" }],       // ingested into the case's own tenant first
  "expected": {
    "output": "…",                        // a reference answer (Reference judge)
    "rubric": "States the 30-day window…", // plain-language criteria (Rubric judge)
    "tools": ["search_knowledge"],        // the trajectory (Trajectory judge)
    "toolsMatch": "strict",               // strict | unordered | subset | superset — overrides the suite's mode
    "contains": ["30 days"],              // substrings, case-insensitive (Contains judge)
    "decisions": { "answerable": { "answerable": "yes" } } // ctx.decide key → question → label (Decisions judge)
  },
  "tags": ["rag", "holdout"],
  "source": { "kind": "hand" },           // or { kind: 'message'|'agent_run', id, promotedAt, feedback }
  "agentKey": "orders.triage-ticket"      // promoted run cases only
}
```

`"tools": [], "toolsMatch": "strict"` means "call no tool at all" (the greeting case).

## Judges

In `packages/kit-evals/src/judges.ts`. A judge applies to a case only when the case declares something for it. A
case passes when the mean of its judges reaches the suite's threshold (0.7 by default).

| Judge | Kind | Reads | Score |
|---|---|---|---|
| `ContainsJudge()` | deterministic | `expected.contains` | fraction of substrings present |
| `MatchesJudge(regex)` | deterministic | the output | 1 / 0 |
| `SchemaJudge(zodSchema)` | deterministic | the output | 1 / 0, with the first issues |
| `TrajectoryJudge(mode)` | deterministic | `expected.tools`, `toolsMatch` | 1 / 0: `strict` same order · `unordered` same multiset · `subset` nothing outside · `superset` at least these |
| `BudgetJudge({ maxMs, maxTokens, maxCostUsd })` | deterministic | usage, timing | 1 / 0 (unknown cost never fails) |
| `DecisionJudge()` | deterministic | `expected.decisions` + the run's `agent_run_decisions` (`artifacts.decisions`) | fraction of expected answers given; a question never asked is wrong. The calibration (Brier, 0 is best) is in the rationale |
| `PlacementJudge()` | deterministic | `expected.output` (one of `PLACEMENTS`) + the answer's last `Placement: <id>` line | 1 / 0; no line or an unknown id → 0. For skill suites (`skillHarness`) |
| `RubricJudge()` | LLM | `expected.rubric` + the material retrieved (else the case context) | pass 1 · partial 0.5 · fail 0 |
| `FaithfulnessJudge()` | LLM | what retrieval RETURNED (`artifacts.retrieved`) | supported / (supported + unsupported); nothing retrieved → 0 |
| `ReferenceJudge()` | LLM | `expected.output` | vitest-evals `FactualityJudge` (A 0.4 · B 0.6 · C 1 · D 0 · E 1) |
| `RecallAtK(k)` | deterministic (retrieval) | the ranked hits + `retrieval.jsonl` passages | share of expected passages in the top k |
| `MRR()` | deterministic (retrieval) | the same | 1 / rank of the first expected passage; none → 0 |
| `RightVerdict()`, `NoHiddenConflict()` | deterministic (decisions) | the pair's `expected` | the verdict extraction would act on; 0 only when a disagreement was called agreement |
| `ContextPrecision(k)` | LLM (retrieval) | the top k hits | the judge marks each relevant or not; average precision over the ranking |

The fact scorers for corpus answer keys — `factExtractionScore` (precision and recall against
`facts.jsonl`, matched on document, entity through its aliases, key and normalised value) and
`conflictDetectionScore` (planted conflicts caught, flags that are false alarms) — are plain
functions in `packages/kit-evals/src/scoring.ts`.

LLM judges use the `evals-judge` prompt key, so Settings → agent models or `--judge-model` picks the model. An app's
own judge is `{ name, assess(ctx), appliesTo? }`: `ctx.input` is the case, `ctx.output` the answer, `ctx.toolCalls`
the calls, `ctx.run` the transcript.

## Targets

In `packages/kit-evals/src/`.

| Target | How it runs | What the judges can read |
|---|---|---|
| `chatHarness({ corpus?, prepare?, seed?, inspect?, evidence? })` | the real chat route, in-process. `seed(world, case)` writes rows before the turn; `inspect(world, seeded)` reads them back | the answer, tool calls, `retrieved`, `artifacts.evidence` (tools named in `evidence`), `artifacts.inspected`, usage |
| `agentHarness(key, agents?, { prepare?, observe? })` | the real runtime, inline, over the app's agents unless `agents` is given. `prepare(world, case)` seeds the tenant and answers the input (default `case.input`) | the output, tool events, `retrieved`, the run's status, `artifacts.observed` from `observe(world, case, input)` |
| `judgementsHarness()` | one question through the facts judge and the resolver | the verdict, its confidence and the engine |
| `retrievalHarness(corpus)` | knowledge search as the corpus tenant's owner, 20 hits | the ranked hits |
| `skillHarness({ skill, task, docs? })` | one model call with a skill's text (and `docs`) as the system prompt | the answer, usage |

`skillHarness` checks that a skill's text leads to the right answer: `suites/skills/how-do-i.eval.ts` is the example. To
test a domain's own service, build a target from `caseWorld`, `withEvalScope`, `tenantSpend` and `promptHash`
(`@rocketflare/kit-evals`).

With `corpus`, cases share one tenant, ingested once. A run that parks on a person is cancelled and scores as a
miss.

## Corpora

A **corpus** is dozens of documents ingested once and shared by every case that asks about them, so ranking matters. Put
it anywhere under `datasets/`. `packages/kit-evals/tests/evals/corpus.test.ts` checks that every quote is verbatim in its
document.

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
| `knowledge · decisions` | `kit-only/judgements.jsonl` | whether the engine behind the facts judge calls two values one. `PLATFORM_DECISIONS_ENGINE=clef` (with the two Cloudflare vars) or a `TYPESAFE_API_KEY` picks another engine than the chat model |
| `knowledge · retrieval` | `retrieval.jsonl` | whether search ranks the right passage high (recall, MRR, precision). No chat model |
| `chat · knowledge` | `chat.jsonl` | answers grounded in the corpus |
| `knowledge · facts` | `facts.jsonl` | facts extracted, conflicts caught, false alarms, for the entity types the app registers. It never fails a run |
| `chat · conflicts` | `conflicts.jsonl` | whether an answer gives both sides of a planted conflict, with sources. Read a failure's rationale before changing a prompt: the judge may reject a correct extra source |

`--rerank` and `--context` each measure one change to retrieval: compare at least three runs a side. `workers-ai` needs
`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the environment. `RERANK_CANDIDATES=n` before the command sets how
many passages are reordered. Scores differ by model, so set `RERANK_MIN_SCORE` from your own run.

## Run file

A vitest JSON report plus a `rocketflare` header: `{ sha, dirty, createdAt, filters, model,
modelsObserved, judgeModel, promptHashes: { <promptKey>: [hash] } }`. Per case:
`testResults[].assertionResults[]` → `title` (the case id), `status`, `meta.eval.{avgScore, scores[]}`
(each with `metadata.rationale`) and `meta.harness.run` (`session.events`, `usage`, `timings`,
`artifacts`).

## Baselines

`pnpm eval:baseline [suite]` writes `apps/evals/baselines/<suite>.json` from a run you have read and agreed as the new
normal. Commit it, and say why in the pull request. `pnpm eval --compare` then lists regressions, and exits 1 when a judge
drops by more than `--threshold`. **Never refresh a baseline to make a comparison pass.**

## CI

`.github/workflows/evals.yml` runs `pnpm eval --compare` when started by hand, or on a pull request labelled `run-evals`,
with the `ANTHROPIC_API_KEY` repository secret. It uploads the run file. Keep it out of the gate: models vary from run to
run.
