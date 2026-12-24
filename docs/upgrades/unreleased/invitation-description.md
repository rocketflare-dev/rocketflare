---
breaking: false
migrations:
  - "`magic_link_tokens` gains a nullable `intent_description` and a check on it"
areas: [auth, plugins, email, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./schema#magicLinkTokens
    change: compatible
  - row: kit-sdk/./identity#PluginIdentity
    change: compatible
---

## What changed

A plugin can say what an invitation to an outside person is for, and the mail and the link's page show it.

- `identityFor(c, id).invite` takes an optional `description`, and a site's own `mail` gets it cleaned.
  `.claude/skills/rf-plugin/reference.md`, "Identity and SSO"
- An invitation without one reads as before

## How to apply

- Run `pnpm db:generate` then `pnpm db:migrate`, before deploying: the migration adds one nullable column to
  `magic_link_tokens`, which the Worker version still running ignores. <!-- applies: always -->

## Verify

- `pnpm gate` passes.
