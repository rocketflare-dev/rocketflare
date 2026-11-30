---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: [feature-evals]
requires_surfaces: []
manual: false
---

## What changed

`/rf-design` now asks "is this a new domain in the app you already have?" first and records the answer in `docs/design/boundaries.md`, and a new `skills · how-do-i` eval checks that `/rf-how-do-i` places work correctly.

- **The domain question.** `rf-design` `shape.md` §1 opens with "where does this go?". In an existing app it asks "is this a new domain in the app you already have?", and a new copy needs one of the reasons in `docs/POSITIONING.md` or is recorded as "no listed reason". In a fresh app under `/rf-start` it asks which domains the app starts with.
- **`docs/design/boundaries.md`.** One section per domain: the id, the decision and its reason, what it depends on (its `dependsOn`), and the alternatives rejected (a new app, a plugin).
- **`rf-how-do-i` step 0** names the four new-copy reasons and says a new customer is a new organisation, not a new copy.
- **Skill evals.** `skillHarness` (`apps/evals/kit/skill-target.ts`) runs a model with a skill and its documents as its instructions. `PlacementJudge` scores an answer's final `Placement:` line. `suites/skills/how-do-i.eval.ts` with `datasets/how-do-i.jsonl` holds six cases (domain ×2, plugin, tenant, new copy, buy), with a baseline.

## How to apply

- Port `.claude/skills/rf-design/shape.md`, `.claude/skills/rf-design/SKILL.md` and `.claude/skills/rf-how-do-i/SKILL.md` from the release, keeping any wording you changed.
- If you keep the evals: port `apps/evals/kit/skill-target.ts`, `apps/evals/kit/scoring.ts`, `apps/evals/kit/judges.ts`, `apps/evals/kit/index.ts`, `apps/evals/tests/skill-target.test.ts`, `apps/evals/suites/skills/how-do-i.eval.ts`, `apps/evals/datasets/how-do-i.jsonl` and `apps/evals/baselines/skills-how-do-i.json`. Then rewrite the dataset's "The app as it stands" context for your own app, run `pnpm eval how-do-i` three times, and refresh the baseline from a run you have read.

## Conflicts to expect

None.

## Verify

- `pnpm --filter @rocketflare/evals test` passes.
- `pnpm eval how-do-i` places `expenses-approval` as `domain` (needs a model key).
- `pnpm gate` passes.
