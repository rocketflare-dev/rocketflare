---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit ships an API table, `packages/kit-tools/api.json`, and `pnpm plugin check|add|upgrade|list` compare a plugin's recorded hashes with it in your app, not only in the kit repository.

- The table lists every kit member a plugin may import, each with its signature hash, the members it names, and whether it is deprecated (with its replacement) or removed.
- `plugin add` and `plugin upgrade` refuse, before writing anything, a plugin that uses a member this kit removed or does not have. The refusal names the member, the plugin file that imports it, and the way on: a newer plugin, or a newer kit. No flag installs it.
- A member whose own signature changed since the plugin's export refuses `add` and `upgrade` unless you re-run with `--accept-changed`, and warns at `plugin check`. A change only in a type the member reaches warns.
- A deprecated member now warns in your app too, naming its replacement.
- A plugin with no recorded hashes is compared by name, as before, with one line telling its author to run `pnpm plugin export <id>`.
- `pnpm plugin export` records `hashes` and `hashesFrom` (the kit release they came from) wherever the kit ships a table. `--no-hashes` drops them.
- `pnpm plugin list` shows each plugin's fit: `api fits`, `api: N removed, N changed`, or `api by name`.

## How to apply

Nothing to do: the table and the commands are sealed kit-tools files, and the upgrade replaces them. Run `pnpm plugin check` after the upgrade and read any new warnings.

## Conflicts to expect

None expected: neither file is one an app edits.

## Verify

`packages/kit-tools/api.json` exists, and `pnpm plugin list` shows an `api` column for each installed plugin.
