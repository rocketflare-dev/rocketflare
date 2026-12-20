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

The person's rules have one home: the build map. The root `KIT.md` loop charts them as numbered lines in the person's words, adds a rule from a later answer the same way at once (telling any running ticket it touches), and before the report reads the request and every numbered rule again line by line (each rule built and tested, or the report says what differs). `rf-how-do-i` `build-map.md`: no separate spec; a brief copies the rules it covers with their numbers, each tested by a test whose name starts with its number, and the report gives each rule's test or why it is not built.

## How to apply

- Take the kit's guidance files as they are; they hold nothing of the app's.

## Conflicts to expect

None.

## Verify

- `node .claude/skills/rf-agent-docs/check.mjs` passes.
