---
breaking: false
migrations: []
areas: [docs, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`/rf-plugin`, `/rf-upgrade` and `/rf-setup` say what the replant rehearsals taught about plugin manifests, the public surface and the one dev process.

- `/rf-plugin`: a stale `uses` or `release.json` on an app-owned package is fixed with `pnpm plugin export packages/plugin-<id>` (the command `plugin check` names), committed with every edit to the package; a changed export of one app-owned package is checked with plain `pnpm plugin check`, which reaches the packages that import it.
- `/rf-plugin`: `plugin convert` puts a plugin's Node-only `scripts/` at `packages/plugin-<id>/scripts/`, outside `src/`, and its `script` left item is described.
- `/rf-upgrade`: a removed or changed export is replaced from a public subpath (`docs/KIT-API.md` §1); a fix to an app-owned plugin package is followed by `pnpm plugin export`; `pnpm dev` is one process.
- `/rf-setup`: `pnpm dev` is one process, Vite with the Worker inside, on one port.

## How to apply

- Take the kit skills `.claude/skills/rf-plugin/`, `.claude/skills/rf-upgrade/` and `.claude/skills/rf-setup/` (`pnpm kit:upgrade` replaces them while the app has not changed them).

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs --quiet` passes.
