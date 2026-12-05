---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade --apply` formats the scaffold it wrote with the release's Biome after the install, and runs `drizzle-kit generate` with no terminal, turning a question or a destructive statement into a report item.

- A new `format` step after `pnpm install` formats the text scaffold files the upgrade wrote with the installed Biome and `biome.json`, then records their lock hashes as formatted.
- `drizzle-kit generate` runs with stdin closed and `CI=1`, stopped after three minutes; a question it would ask, or a stopped run, is a `migration-prompt` item.
- Each statement of the generated migration that is not plainly additive is a `migration-destructive` item (the replant's allow-list check, now `packages/kit-tools/src/upgrade/destructive-sql.mjs`).
- The plan's `database` gains `generated`, `destructive` and `prompts`; a command may carry `internal`, `files` and `capture`.

## How to apply

- Nothing is required.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-after-install.test.ts` passes.
- `pnpm gate` passes.
