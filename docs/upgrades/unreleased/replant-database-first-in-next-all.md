---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant next --all` gives the database item a section of its own and says when it comes first.

- The database item, `carry:migrations:generate`, was listed among the carry leftovers with nothing to say that it comes before the kit-code batches. Later `done` runs need the columns its migration brings.
- When it is worked early (no open item edits a kit table), `next --all` says above the table to do it right after the carry leftovers and before any batch of kit code. Its `## database` section repeats that. When it waits, the section names the kit-table edits it waits on and how to close a test that fails meanwhile. `--json` adds `database: { id, early, blockers }`.
- `SKILL.md` and `loop.md` say the same.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
