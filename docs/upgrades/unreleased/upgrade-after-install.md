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

- A new `format` step after `pnpm install` formats the text scaffold files the upgrade wrote with the installed Biome and `biome.json`, then records their lock hashes as formatted. Biome's JSON report is read: a lint finding it cannot fix passes (the gate shows it); a broken `biome.json`, a file it cannot parse or a crash fails the step, re-hashes nothing and is a `format-failed` item. The step's command, and its resume line, is `node packages/kit-tools/bin/upgrade.mjs --format-written <files…>`: Biome over exactly those files, then their lock hashes taken again.
- `drizzle-kit generate` runs with stdin closed and `CI=1`, in a process group of its own stopped (with everything it started) after three minutes; a question it would ask, a stopped run, or an `Error:` line from a run that exited 0 (drizzle-kit 0.31's `Interactive prompts require a TTY terminal`, which writes no migration) is a `migration-prompt` item.
- Each statement of the generated migration that is not plainly additive is a `migration-destructive` item (the replant's allow-list check, now `packages/kit-tools/src/upgrade/destructive-sql.mjs`). An additive one a person should still read is a `migration-review` item: `CREATE POLICY` (named when it is `USING (true)` or `WITH CHECK (true)`), `CREATE RULE`, `CREATE TRIGGER`, `GRANT`, `INSERT` (and `ON CONFLICT DO UPDATE`), and a body calling `dblink` or `dblink_exec`.
- The plan's `database` gains `generated`, `destructive`, `review` and `prompts`; a command may carry `internal`, `files` and `capture`.

## How to apply

- Nothing is required.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-after-install.test.ts` passes.
- `pnpm gate` passes.
