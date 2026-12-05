---
breaking: false
migrations: []
areas: [plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`rf` and `rf-*` are the kit's skill namespace (`.claude/skills/rf-*`), and a plugin can no longer claim it.

- `pluginIdProblem` refuses the plugin id `rf` and any id starting `rf-`; `plugin add`, `plugin check` and `plugin upgrade` refuse such a plugin.
- `skillDirProblem` refuses a plugin skill directory `rf` or `rf-*`, whatever the plugin's id, so a plugin cannot ship a skill under a kit skill's name.

## How to apply

- Take the kit's `packages/kit-tools/` (sealed). An installed plugin whose id or a skill starts `rf-` is renamed by its author; nothing in the app changes.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-lib.test.ts` passes.
- `pnpm plugin check` passes.
