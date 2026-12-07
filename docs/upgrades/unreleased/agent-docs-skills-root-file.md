---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`/rf-agent-docs`' check (`.claude/skills/rf-agent-docs/check.mjs`) no longer fails a plain `.md` file directly under `.claude/skills/` as "skill directory without a SKILL.md": it warns that a file at the skills root is not a skill and never loads.

## How to apply

- Take `.claude/skills/rf-agent-docs/check.mjs`.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs` with a `.claude/skills/<name>.md` file lists it as a warning (`!`) and exits 0 when nothing else fails.
