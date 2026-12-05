---
breaking: false
migrations: []
areas: [docs, config]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

An app extends a kit `rf-*` skill in `docs/app/skills/<skill>.md`, a file it owns: every kit skill tells the agent to read that file before it starts, so the app's addition survives an upgrade that replaces the skill.

- Every kit `rf-*` skill's `SKILL.md` opens, under its title, with a line pointing at `docs/app/skills/<skill>.md`: read it if it exists. The app's file adds steps and may narrow the skill, but never relaxes the skill's non-negotiables, which the line names where the skill has them (`/rf-provision`: user-invoked only, never prints or commits a secret; `/rf-security`: run only when asked, mode and budget agreed first, findings outside the repository; `/rf-plugin`, `/rf-upgrade`: the plan before `--apply`; `/rf-setup`, `/rf-start`, `/rf-evals`, `/rf-preflight`, `/rf-traces`, `/rf-agent-replay`, `/rf-adapt` likewise); where the app's file tries to, the skill wins.
- `docs/app/**` was already the app's (`guidance.app` in `.rocketflare.json`): no upgrade creates, changes or removes a file there.
- `pnpm kit:upgrade`'s report, for a kit skill's `SKILL.md` the app changed, names the file to move the app's lines to (`skillAdditionsFor` in `packages/kit-tools/src/upgrade/guidance-split.mjs`); `appFileFor` sends a skill's `SKILL.md` there too.
- `/rf-agent-docs`'s `check.mjs` fails a `docs/app/skills/<name>.md` whose skill does not exist or that is over the 40,000-character cap, and warns on one its skill does not read.

## How to apply

- Take the kit's `.claude/skills/rf-*/` (kit guidance) and `packages/kit-tools/` (sealed).
- If the app edited a kit skill's `SKILL.md`, move its own lines (a warning, a limit, a step of its own) to `docs/app/skills/<skill>.md`, then restore the kit's `SKILL.md` from the release so the next upgrade replaces it.

## Conflicts to expect

- `.claude/skills/rf-*/SKILL.md` the app changed → the kit added one line under the title → move the app's lines to `docs/app/skills/<skill>.md` and take the kit's file.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs --quiet` passes.
- Every `.claude/skills/rf-*/SKILL.md` names `docs/app/skills/<its name>.md` under its title.
