---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's agent guidance no longer names files and counts that 1.0 removed: plugin contracts, entries and tests point at the plugin's package, and `TEST_KIT_PACKAGES` names a package by its folder.

- `packages/shared/KIT.md`: a plugin's contracts are its package's `./contracts` entry, wired by one line in `plugins/index.ts`; the stubs paragraph is gone.
- `KIT.md`, `apps/web/src/plugins/KIT.md`, `.claude/rules/kit/testing-plugins.md`, `/rf-how-do-i`, `docs/ADAPTING.md`: a plugin's published entries are its package's `exports`, with no count.
- `KIT.md`, `.claude/rules/kit/testing.md`, `testing-plugins.md`: `TEST_KIT_PACKAGES` takes the folder under `packages/` (`kit-ai`, `plugin-<id>`).
- `KIT.md`: the replant's tools live in a kit checkout at 1.0 and it writes a new tree.
- `.claude/rules/kit/testing.md`: a plugin's ui tests live in its package; the duplicate glob is gone.
- `.claude/rules/kit/plugin-server.md`, `/rf-how-do-i`'s worked example: corrected paths into the example plugin.
- `.claude/rules/kit/ui.md`: Playwright goes in a scratch directory outside the repository.
- `/rf-replant` rule 5 names `pnpm typecheck`.

## How to apply

- Take the files named above where the app has not edited them; otherwise carry the corrected lines by hand.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs --quiet` exits 0.
