# rf-evals: reference

Contents: [Commands](#commands) · [`EvalCase`](#evalcase) · [Judges](#judges) · [Targets](#targets) ·
[Run file](#run-file)

## Commands

| Command | What it does |
|---|---|
| `pnpm eval [suite…]` | Run the suites under `apps/evals/suites/` whose path contains the filter (all by default). Writes `apps/evals/.evals/runs/<ts>-<sha>.json` |
| `--case id,id` | Only these case ids |
| `--model <id>` | The TARGET's model |
| `--judge-model <id>` | The JUDGE's model |
| `--provider anthropic\|fireworks\|openai\|gemini` | The target's provider (`anthropic` by default), with `FIREWORKS_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` in `.dev.vars` |
| `--judge-provider …` | The same for the judge |
| `--rerank none\|fireworks\|workers-ai` | Knowledge search's reranker (default `none`) |
| `--context` | Situate each passage with the target model before it is indexed |
| `--compare [baseline\|<run.json>]` | Diff against the committed baselines (default) or another run; exit 1 on a regression |
| `--threshold 0.1` | The per-judge drop that counts as a regression |
| `--concurrency 2` | Suite files run at once; provider rate limits are the ceiling |
| `pnpm eval:baseline [suite…] [--from <run.json>]` | Write `apps/evals/baselines/<suite>.json` from the latest (or named) run |
| `pnpm eval:view [a.json [b.json]] [--compare …]` | Print the score diff, then serve the report UI |
| `pnpm --filter @rocketflare/evals test` | The datasets parse (no model, no database) |
| `pnpm cli feedback list [--rating up\|down] [--target message\|agent_run] [--json]` | The thumbs queue (admin+) |
| `pnpm cli evals promote <id> --dataset <name> [--run] [--id <caseId>] [--dir <path>] [--yes]` | Append a draft case from a real message or run (admin+). Refuses to write tenant data unconfirmed |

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
  "agentKey": "research-topic"            // promoted run cases only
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
| `agentHarness(key, agents, { prepare?, observe? })` | the real runtime, inline. `prepare(world, case)` seeds the tenant and answers the input (default `case.input`) | the output, tool events, `retrieved`, the run's status, `artifacts.observed` from `observe(world, case, input)` |
| `retrievalHarness(corpus)` | knowledge search as the corpus tenant's owner, 20 hits | the ranked hits |
| `skillHarness({ skill, task, docs? })` | one model call with a skill's text (and `docs`) as the system prompt | the answer, usage |

With `corpus`, cases share one tenant, ingested once. A run that parks on a person is cancelled and scores as a
miss.

## Run file

A vitest JSON report plus a `rocketflare` header: `{ sha, dirty, createdAt, filters, model,
modelsObserved, judgeModel, promptHashes: { <promptKey>: [hash] } }`. Per case:
`testResults[].assertionResults[]` → `title` (the case id), `status`, `meta.eval.{avgScore, scores[]}`
(each with `metadata.rationale`) and `meta.harness.run` (`session.events`, `usage`, `timings`,
`artifacts`).
