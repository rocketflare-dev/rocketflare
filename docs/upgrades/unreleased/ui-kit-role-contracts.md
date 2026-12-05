---
breaking: false
migrations: []
areas: [ui, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin page can now read the app's roles: `@rocketflare/kit-sdk/ui-kit` exports `useRoleContracts()` and `useRoleLabel()`, so a role picker offers the app's added roles instead of a list of the kit's role names.

- `useRoleContracts()`: the app's role contracts (`useContracts().roles`): every role highest rank first, each with its label and rank, and the schemas of what an invitation (`assignableRoleSchema`) or an identity provider (`idpRoleSchema`) may give.
- `useRoleLabel()`: the label of a stored role key; a role the app no longer has reads as its key.
- Found converting the `sso` plugin to a package: its group → role map offered `admin` and `member` only.

## How to apply

- Take `packages/kit-sdk/src/ui-kit.ts`; nothing else changes.
- A plugin page that lists role names (`['admin', 'member']`) picks from `useRoleContracts()` instead, filtered by the schema of what it gives.

## Conflicts to expect

None.

## Verify

- `pnpm kit:ledger --check` passes.
- `pnpm gate` passes.
