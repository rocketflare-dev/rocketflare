---
name: rf-agent-replay
description: Replays an agent's past runs with the code in this working tree, with recorded decisions, effects and answers served from Postgres and no model calls by default, and explains what a change would do before it ships. Use when someone changes an agent's threshold, decision questions, routing or prompt and asks "what would this have done?", "is this safe?", "re-judge the old cases", "replay", "backtest", or wants to compare a cheaper variant with the agent's history; also when the gate says to bump an agent's version.
argument-hint: "<agent key> [--tenant <slug>] [--candidate <file>] [--live]"
---

# Replay: run today's agent code over yesterday's runs

> **This app's additions.** If `docs/app/skills/rf-agent-replay.md` exists, read it first. It may add steps and narrow this skill, never relax read-only replays, nor saying before `--live` that it spends tokens; where it tries to, this skill wins.

Replay runs the agent's current `run()` and answers its calls from the record (`docs/CONCEPTS.md` §9). It writes
nothing, and by default calls no model, so you may run it yourself.

- **`--live` costs tokens: say so and get a yes first.**
- **`--db-url` at anything but the local database: confirm first**, even though it is read-only.
- **Never say "safe" over incomplete runs**: say how many were judged.

## 1. Run it

Replay **before** the edit, so the baseline's misses are not blamed on the change, then again after.

```bash
pnpm web agent:replay <agentKey>                       # lists the tenants that have runs
pnpm web agent:replay <agentKey> --tenant <slug> [--since 7d] [--limit 20] [--run <id>] [--json]
pnpm web agent:replay <agentKey> --tenant <slug> --candidate path/to/variant.ts
pnpm web agent:replay <agentKey> --tenant <slug> --live
```

Exit 0: every run matches. 1: something differs or could not be replayed. 2: usage.

`--live` uses the tenant as it is **today** (knowledge base, prompts, model assignments) and needs
`wrangler login` for Workers AI. With a `⚠ live replay:` line knowledge search is degraded: report it, and do
not read an answer that depends on the knowledge base as a behaviour change.

## 2. Read a line

| You see | It means |
|---|---|
| `match` | the change does not touch this case |
| `diff N` | the output differs at N paths: read them (`--json`, `outputDiff[].path`). Intended, or a regression |
| `decisions k:drift` | the question was reworded and the OLD answer used: `--live` shows the new one |
| `decisions k:stale` | code upstream changed what `k` is about: `--live` re-asks |
| `decisions k:unused` | the new code never asks it |
| `decisions k:asked(n changed)` | `--live` asked again and n labels changed: **the number to report** |
| `turns a/b served` | a tool loop's turns answered from its journal |
| `<loop>#<n>:drift` | the change reaches the loop, and the recorded reply was used anyway: `--live` |
| `<loop>#<n>:asked` | `--live` asked the model: count these for the cost |
| `order drift (…)` | a top-level step moved. A run parked across the deploy resumes in the new order: say so |
| `misses decide:k` | a new decision: needs `--live` |
| `misses chat:<loop> turn <n>` | a run older than the journal's retention, or a loop without `journal: ctx.journal` |
| `misses chat:chat` | a model call outside a loop that the record cannot answer |
| `misses once:k` | a new effect, or a run older than it. Never re-run by itself: it may have a side effect |
| `misses tool:<name>` | a tool called outside a `once`: `--live` can answer |
| `refused N write(s)` | the agent tried to write. Harmless unless the status changed too |
| `→ parked` | the new code asks a person something the old one did not |
| `→ input_incompatible` | `inputSchema` changed: old runs cannot be replayed as they are |

## 3. Report

1. How many runs match, differ and are incomplete.
2. What the change did: the paths that move, with two or three runs as examples.
3. What it could not judge, whether `--live` would settle it, and the cost of any live run already made.

Then `pnpm eval <key>` (`/rf-evals`): replay says what CHANGED, evals whether it got BETTER.

## 4. Make an agent replayable

When misses get in the way:

- Everything learned from outside goes through `ctx` (`once`, `decide`, `interrupt`, `tools`, `chat`). A query
  directly on `ctx.db` replays against today's data.
- A `ctx.once` that is only a model call takes `{ replay: 'rerun' }`, so `--live` re-runs it. **Never on one with
  a side effect.**
- Freeze the items a decision is about behind `ctx.once`, or every run reads `stale`.
- Give a tool loop `journal: ctx.journal`.
- A `ctx.once` in a loop passes what differs as `{ inputs }`: the same key twice fails the run.

## 5. Recordings: the version check in the gate

`--record tests/agent-recordings` (paths are from `apps/web`) writes each selected run as a file that every gate replays. Record
**only from a dev or seeded tenant**: it holds the run's input and model turns.

When the gate fails with "bump `meta.version`", a top-level key moved, was renamed or dropped. Tell the person
which agent and key, ask whether runs in flight should `continue`, `fail` or `rerun`, then bump `meta.version`,
set `onVersionChange` and re-record.

## 6. A candidate

A `.ts` file, outside the repository, whose default export is an agent definition with the **same**
`meta.key`, usually wrapping the registry's:

```ts
// kit-internal: a candidate is a throwaway file, never app code
import { decideWithShapes } from '<repo>/packages/kit-agents/src/runtime/internal/decisions'
import { triageResearchAgent } from '<repo>/apps/web/src/api/services/agents/examples/triage-research'
export default {
  meta: triageResearchAgent.meta,
  run: (ctx: any) => {
    const decide = decideWithShapes((k, r) => ctx.decide(k, r))
    const sift = decide.sift
    decide.sift = (key, o) => sift(key, { ...o, threshold: 0.8 })   // the one thing being tried
    return triageResearchAgent.run({ ...ctx, decide })
  },
}
```

Make the real change in the agent's file once the replay supports it.
