---
breaking: false
migrations: []
areas: [auth, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./identity#PluginIdentity
    change: compatible
---

## What changed

A plugin can sign a visitor of its public site out of every site of the organisation at once.

- `identityFor(c, id).signOutEverywhere()`. `.claude/skills/rf-plugin/reference.md`, "Identity and SSO"

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
