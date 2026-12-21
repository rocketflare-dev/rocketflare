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

`.claude/rules/kit/ui.md` ("Pages and components") gains a line on autosaving forms: one save in flight at a time, and the form counts as clean only when what was saved equals what it holds now. A form that clears its dirty flag when a save returns loses what was typed while the save was running.

## How to apply

- Take `.claude/rules/kit/ui.md` as it is.
- An app with an autosaving form checks it against the line.

<!-- applies: grep apps/web/src/ui/** [Aa]uto-?[Ss]ave -->

## Conflicts to expect

`.claude/rules/kit/ui.md`, if the app edited it: keep the app's lines and add this one.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs` passes.
