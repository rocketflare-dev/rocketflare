---
breaking: false
migrations: []
areas: [docs, api, ui, cli, db]
touches_surfaces: []
requires_surfaces: []
manual: false
replant: true
---

## What changed

Each kit package now explains itself: `packages/kit-<name>/README.md` in one shape, with a `CLAUDE.md` of `@README.md`, and area guides under `src/<area>/README.md` where an area needs more.

- The guidance of eleven folders the move emptied (`api/services`, `services/ai`, `services/knowledge`, `services/mcp`, `api/middleware`, `permissions`, `db`, `db/schema`, `ui/lib`, `api/workflows`, `api/queues`) moved into those READMEs and into `.claude/rules/kit/database.md` and `api.md`; the folders' `KIT.md` and `CLAUDE.md` are deleted.
- Each kit rule's `paths:` now matches the package files it governs.
- The root guidance, docs, skills and the guard's advice name files where they live now, and say to extend the packages through their seams first, and to edit a package file only when none fits.
- Four package doc comments no longer name the kit's CLI. No code behaviour changes.

## How to apply

A copy on 0.x does not port this: 1.0 is the replant release, and a replanted copy receives these files with the packages.

## Conflicts to expect

None for a replanted copy. Text a copy wrote below the `@KIT.md` line of a deleted folder's `CLAUDE.md` belongs in `.claude/rules/app/` or `docs/app/`.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs` reports no rule glob that matches nothing.
- Each `packages/kit-*/CLAUDE.md` is `@README.md`.
