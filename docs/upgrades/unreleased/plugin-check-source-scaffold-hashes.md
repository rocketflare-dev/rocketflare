---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check --source` warns, in a plugin's own source host, when a sorted plugin's `scaffold.hashes` no longer match its scaffold files; a plain `check` still never compares them.

- Before, a scaffold file (a test or a doc among them) edited after `plugin export` left `scaffold.hashes` stale with no word from any check.
- Now `check --source` adds one warning per plugin, `<id>:scaffold-hashes`, naming each file whose hash differs, is gone (`(gone)`) or has none (`(new)`), with the export command that refreshes them.
- In an app, a scaffold file that differs from its release is the app's own edit, which is what the hashes exist to find when plugins move into packages: a plain `check` (and the check at the end of `add` / `upgrade --apply`) never reports it. `--source` is refused on any other command.
- Every scaffold file stays in the hashes, tests and docs included: the move copies all of them into the app and needs each one's hash to tell an edit from the release.

## How to apply

Take `packages/kit-tools/bin/plugin.mjs` (`parseArgs`, `checkScaffoldHashes`, `cmdCheck`, `main`). Nothing for an app to run.

## Conflicts to expect

None expected: a new function and one call in `cmdCheck`.

## Verify

With a sorted plugin authored in this checkout, edit one of its scaffold tests: `pnpm plugin check --source` warns `<id>:scaffold-hashes` naming that file, `pnpm plugin check` does not, and after `pnpm plugin export <id> --in-place` neither does.
