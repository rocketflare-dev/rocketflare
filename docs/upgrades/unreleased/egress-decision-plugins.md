---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The `tool-egress` decision no longer says "nothing to decide" while a plugin with a repository of its own still has tools the gate fails on, and a plan no longer asks about the kit's own tools.

- `kit:upgrade` and `--decide tool-egress` list each plugin with a repository of its own whose tools have no `egress` answer, with its tools and source, and say how to answer them: `pnpm plugin upgrade <id>`, or `--decide tool-egress --plugin <id>` for a plugin that is yours.
- `--plugin <id>` (repeatable) adds that plugin's tools to the questions; `--decide … --apply` takes the plugins the proposals were written for.
- A plan (no `--apply`) counts the unanswered tools in files the patch changes instead of asking about them. A jump from 0.46 listed the kit's own tools, which the patch answers.
- The gate's and `plugin check`'s egress failure names `pnpm kit:upgrade --decide tool-egress`.
- The "Skipped N file(s) belonging to surfaces this app does not have" line also names the examples arriving in the release, where it printed `()`.

## How to apply

- Take `scripts/upgrade.mjs`, `scripts/lib/egress-decision.mjs`, `scripts/lib/egress-decision.d.mts` and `scripts/lib/plugin-lib.mjs` as they are if you have not changed them.
- Take the kit's `.claude/skills/rf-upgrade/SKILL.md` and `.claude/rules/tools.md` changes.

## Conflicts to expect

None.

## Verify

- `pnpm kit:upgrade --decide tool-egress` lists any installed plugin whose tools have no `egress` answer.
- `pnpm gate` passes.
