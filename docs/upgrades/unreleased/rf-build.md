---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

Building is one path, run by `pnpm map`: a new `/rf-build` skill for a stage of the design, a feature or a change; the root `KIT.md`'s "How to build" is a few lines pointing at `pnpm map start` and `pnpm map next`; `/rf-start` hands over to `/rf-build Stage 1`, and with nobody to ask runs `pnpm map start --app --unattended`; `/rf-how-do-i` takes questions and plans only, never "build it now". `.claude/skills/rf-how-do-i/build-map.md` is gone: its briefs and sizing are `pnpm map`'s templates.

## How to apply

- Take the kit's guidance files as they are; they hold nothing of the app's. Delete `.claude/skills/rf-how-do-i/build-map.md` if the upgrade left it.
- An app's own `CLAUDE.md` or `docs/app/skills/` that points at "How to build" or `build-map.md` points at `/rf-build` instead. <!-- applies: grep docs/app/** build-map -->

## Conflicts to expect

`KIT.md`, if the app edited its "How to build" section: take the kit's.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs` passes.
