---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

Three hooks in `.claude/settings.json` follow a `pnpm map` build, each a `packages/kit-tools/bin/map-hook.mjs` call that exits before Node starts when no build is open. SessionStart prints one line while a build is open (its destination, phase and age, `pnpm map next` to resume, `pnpm map stop` to close). PostToolUse on Bash makes the session that ran `pnpm map start` or `pnpm map next` the build's owner. Stop, for the owner only, shows a one-line status when the build is interactive, and holds the turn with the unmet criteria (exit 2) when it was started with `--unattended`, until `pnpm map check` passes or the build is stopped.

## How to apply

- Take the three hook entries in `.claude/settings.json` that name `map-hook.mjs`. <!-- applies: always; done: .claude/settings.json map-hook\.mjs -->

## Conflicts to expect

- `.claude/settings.json`, where the app added hooks of its own: keep both; the map's entries go beside the guard's.

## Verify

- `pnpm test --kit kit-tools config packages/kit-tools/tests/config/map-hook.test.ts` passes.
