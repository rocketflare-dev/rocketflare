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

`rf-how-do-i` `build-map.md`, "Sizing a ticket": a server half whose parts share only the contract (the records' routes, and an import or an agent that writes them) is two tickets that run together, so one long ticket does not become the build's slowest path.

## How to apply

- Take the kit's guidance files as they are; they hold nothing of the app's.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs` passes.
