---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`/rf-design`'s sign-off ends at the build: it says Stage 1's build comes next, and run alone it offers `/rf-build Stage 1`. It checks `git remote get-url origin` before offering GitHub: an app that has a repository is offered only the stage issues there, never a new repository. The issues are optional, since `pnpm map start --stage <n>` reads the stages from `docs/design/04-stages.md`.

## How to apply

- Take `.claude/skills/rf-design/SKILL.md` as it is.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs` passes.
