# rf-evals reference

## Commands

| Command | What it does |
|---|---|
| `pnpm eval [suite…]` | Run the suites under `apps/evals/suites/` whose path contains the filter (all by default). Writes `apps/evals/.evals/runs/<ts>-<sha>.json`, prints the score/cost/latency table |
| `--case id,id` | Only these case ids (`EVAL_CASE`) |
| `--model <id>` | Pin the TARGET's model: an `agent_models` row per prompt key on each case's tenant |
| `--judge-model <id>` | Pin the JUDGE's model (`evals-judge` on the judge's tenant) |
| `--provider anthropic\|fireworks\|openai\|gemini` | The target's provider: `anthropic` = the platform key (default); the others write an encrypted `ai_configs` row (Fireworks = the kit's `fireworks` preset, OpenAI = the `openai` provider, Gemini = `openai_compatible`) from `FIREWORKS_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` in `.dev.vars` |
| `--judge-provider …` | The same for the judge |
| `--rerank none\|fireworks` | Knowledge search's reranker (`EVAL_RERANK`): `none` (default) searches with `rerank: false`; `fireworks` writes a tenant `rerank` row (`fireworks/qwen3-reranker-8b`, `FIREWORKS_API_KEY`) and the summary prints the median rerank latency |
| `--compare [baseline\|<run.json>]` | Diff against the committed baselines (default) or another run; exit 1 on a regression |
| `--threshold 0.1` | The per-judge drop that counts as a regression |
| `--concurrency 2` | Suite files run at once (`EVAL_CONCURRENCY`) — provider rate limits are the ceiling |
| `pnpm eval:baseline [suite…] [--from <run.json>]` | Write `apps/evals/baselines/<suite>.json` from the latest (or named) run |
| `pnpm eval:view [a.json [b.json]] [--compare …]` | Print the score diff (two runs, or the latest vs the one before / the baselines), then serve the vitest-evals report UI over the runs |
| `pnpm --filter @rocketflare/evals test` | The eval kit's own unit tests (no model, no DB) — in the gate |
| `pnpm cli feedback list [--rating up\|down] [--target message\|agent_run] [--json]` | The thumbs queue (admin+) |
| `pnpm cli evals promote <id> --dataset <name> [--run] [--id <caseId>] [--dir <path>] [--yes]` | Append a draft case from a real message or run (admin+). Refuses to write tenant data unconfirmed |

## `EvalCase` (`packages/kit-contracts/src/ai/evals.ts`)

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

## Judges (`packages/kit-evals/src/judges.ts`)

A judge is attached to a case only when the case declares something for it (`appliesTo`), because
vitest-evals averages a `null` score as 0. A case passes when the mean of its judges reaches the
suite threshold (0.7 by default).

| Judge | Kind | Reads | Score |
|---|---|---|---|
| `ContainsJudge()` | deterministic | `expected.contains` | fraction of substrings present |
| `MatchesJudge(regex)` | deterministic | the output | 1 / 0 |
| `SchemaJudge(zodSchema)` | deterministic | the output | 1 / 0, with the first issues |
| `TrajectoryJudge(mode)` | deterministic | `expected.tools`, `toolsMatch` | 1 / 0 — agentevals semantics: `strict` same order · `unordered` same multiset · `subset` nothing outside · `superset` at least these |
| `BudgetJudge({ maxMs, maxTokens, maxCostUsd })` | deterministic | usage, timing | 1 / 0 (unknown cost never fails) |
| `DecisionJudge()` | deterministic | `expected.decisions` + the run's `agent_run_decisions` (`artifacts.decisions`) | fraction of expected answers given; the Brier score (calibration — 0 is certain-and-right) is in the rationale. A question never asked counts as wrong. No model call |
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

LLM judges run through `judgeHarness`, which calls the kit's resolver on the `evals-judge` prompt
key (so Settings → agent models, or `--judge-model`, picks the model). Every call is an `ai_usage`
row under feature `evals.judge` and a trace `invoke_agent evals-judge` with `rocketflare.eval=true`.
The scorers are plain functions in `packages/kit-evals/src/scoring.ts`. An app's own judge is
`{ name, assess(ctx), appliesTo? }`, where `ctx.input` is the case, `ctx.output` the answer,
`ctx.toolCalls` the calls and `ctx.run` the whole transcript.

## Targets (`packages/kit-evals/src/`)

| | How it runs | Transcript |
|---|---|---|
| `chatHarness({ corpus?, prepare?, seed?, inspect?, evidence? })` | `POST /api/chat/conversations` → seed `messages` → `POST …/messages` in-process (the real route, `prepareChatTurn` included). `seed(world, case)` writes the tenant's rows before the turn; `inspect(world, seeded)` reads them back after | answer text, tool calls from AG-UI, `retrieved` from `search_knowledge` results (plus the results of tools named `evidence…`, kept whole in `artifacts.evidence`), `artifacts.inspected`, usage from `ai_usage` |
| `agentHarness(key, agents, { prepare?, observe? })` | `enqueueRun` → `claimStep` → `executeRun` (retried up to `EXECUTE_RETRIES`) → `finishStep` inline, no Workflow binding. `prepare(world, case)` seeds the tenant and answers the input (default `case.input`) | output, `tool.start`/`tool.end` events, `retrieved` (600-char passage previews), run status, `artifacts.observed` from `observe(world, case, input)` (a run whose verdict is a row) |

| `retrievalHarness(corpus)` | `searchKnowledgeChunks` as the corpus tenant's owner, `limit` 20 | the ranked hits (corpus doc id, text, dense and lexical rank) |

With `corpus`, a chat case runs in the corpus's shared tenant (`corpusWorld`, ingested once per
process), and its spend is the delta its turn added to that tenant's ledger.

A run that parks on a person is settled `cancelled` by `finishStep` and scores as a miss.

## Run file

A vitest JSON report plus a `rocketflare` header: `{ sha, dirty, createdAt, filters, model,
modelsObserved, judgeModel, promptHashes: { <promptKey>: [hash] } }`. Per case:
`testResults[].assertionResults[]` → `title` (the case id), `status`, `meta.eval.{avgScore, scores[]}`
(each with `metadata.rationale`) and `meta.harness.run` (`session.events`, `usage`, `timings`,
`artifacts`).
