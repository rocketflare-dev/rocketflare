---
name: rf-evals
description: Writes, runs and interprets evals for the app's chat and agents. Settles what "good" means, scaffolds a suite and starter cases, runs pnpm eval, explains failures from the judges' reasoning, compares models or prompts on score, cost and latency, turns thumbs-down answers into cases, manages baselines, and runs a disciplined improve loop. Use when someone says "eval", "evaluate", "is this prompt better", "compare models", "did this change make it worse", "regression", "thumbs down", "golden set", or wants to test AI quality.
argument-hint: "[explain | author <what> | run [suite] | compare <a> <b> | harvest | baseline | improve <suite>]"
---

# Evals: measure whether chat and agents got better or worse

> **This app's additions.** If `docs/app/skills/rf-evals.md` exists, read it first. It may add steps and narrow this skill, never relax never editing an `expected` value, a rubric or a baseline to make a case pass, nor never weakening a judge without asking; where it tries to, this skill wins.

The harness is `apps/evals` (how-to: `docs/EVALS.md`). It runs the product's real code against the test database
with a real model, and is never part of the gate. Pick the mode from `$ARGUMENTS` or their words; if unsure,
**Explain**. Read [reference.md](reference.md) (judges, the case schema, every flag) before authoring.

- **Never edit an `expected` value, a rubric or a baseline to make a case pass.** It changes only when a person
  has read the new answer and said it is better.
- **Never weaken a judge** (a lower threshold, one removed, `toolsMatch` loosened) without asking.
- **A run costs tokens**: before a full `pnpm eval`, say roughly how many cases it runs, and suggest a suite or
  `--case`.
- **Promoted cases are tenant data**: say so before one enters the repository.

## Before the first run

1. `pnpm test:db:up`.
2. A model key in `apps/web/.dev.vars`: `ANTHROPIC_API_KEY`, or another vendor's with `--provider`. Without one
   every suite skips: not a failure, but not a result either. Say so.
3. `pnpm cli login`, for Harvest only (admin and up).

## Explain

Ask what "good" means for this surface in a sentence or two, and what would make them distrust an answer. Then:

| Surface | Target | Typical judges |
|---|---|---|
| knowledge chat | `chatHarness()` | `Trajectory`, `Contains`, `Faithfulness`, `Rubric` |
| a tool-calling agent | `agentHarness('<key>')` | `Trajectory`, `Schema`, `Faithfulness`, `Rubric` |
| a structured-output agent | `agentHarness('<key>')` | `Schema`, `Contains`, `Rubric`, `Budget` |

Deterministic judges first: free, instant, never flaky. An LLM judge only for what a string check cannot see
(tone, completeness, grounding).

## Author

1. Agree the surface, the target and 3 or 4 judges, with a reason for each.
2. Draft 5 to 10 cases in `apps/evals/datasets/<name>.jsonl`: happy paths, one it should refuse or not know, one
   that should call no tool, one edge. Every case says what good means (`contains`, `tools`, `rubric` or
   `output`). Explain each in a sentence.
3. Write `apps/evals/suites/<surface>/<name>.eval.ts` with `describeCases(…)`, copying
   `apps/evals/suites/chat/knowledge.eval.ts`.
4. `pnpm --filter @rocketflare/evals test`, then `pnpm eval <name>`.

## Run and interpret

```bash
pnpm eval [suite] [--case id,id] [--model <id>] [--judge-model <id>] [--compare [baseline|<run.json>]]
```

For each failing case, read the run file it names (`jq`), not just the table: the judge's `metadata.rationale`,
and the transcript in `meta.harness.run`. Say in plain words what was asked, what the model did, which judge
failed and **the judge's own reasoning**, and whether the fault is the model, the prompt, the tools or retrieval,
or the case. `pnpm eval:view` shows the transcripts in a browser.

## Compare

- **Models**: run the suite with `--model A`, then `--model B`, then `pnpm eval:view <runA> <runB>`. Same judge for
  both. Another vendor is `--provider`; its cost shows as "—", so compare tokens and latency, and say so.
- **Prompts** are code: run, change the prompt, run again. The run header's `promptHashes` shows which text ran.

Give a table (mean score, passes, tokens, cost, time), the cases that moved and why, and one recommendation with
its trade-off.

## Harvest

1. `pnpm cli feedback list --rating down`: pick candidates with the person.
2. **Warn that the case is tenant data**, then `pnpm cli evals promote <messageId|runId> --dataset <name>`.
   Suggest redacting names, emails and ids in the line it writes.
3. The draft's `expected.output` is the answer the user **disliked**. Draft a corrected one and a `rubric`, and
   **stop for sign-off on every one**. Never commit an unreviewed case.

## Baseline

`pnpm eval:baseline [suite]` records the latest run as normal: only after reading it and agreeing, with a sentence
in the pull request. `pnpm eval --compare` then exits 1 on a drop over `--threshold` (0.1). In CI:
`docs/EVALS.md`, "CI".

## Improve

Only with a target ("Rubric ≥ 0.9 on knowledge-chat") and a cap on tries (default 3).

1. Tag about a third of the cases `holdout`, and do not look at their failures while diagnosing.
2. Find the pattern behind the other failures, not the individual cases.
3. Propose **one** change to the prompt, a tool description or the retrieval, explained. Apply it on a yes.
4. Re-run both sets. Keep it only if the first improves and the held-out one does not regress; otherwise revert and
   say what you learned.
5. Stop at the target, at the cap, or after two changes in a row that do not help. Report before and after, and
   what is left.
