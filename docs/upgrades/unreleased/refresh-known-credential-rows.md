---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Refreshing a connection's OAuth token sends two fewer database queries: it writes the new tokens to the rows it has just read instead of looking each one up first.

- A row that is gone by then is still looked up by name, so no token is lost

## How to apply

- Nothing to do. <!-- applies: info -->

## Conflicts to expect

- `packages/kit-integrations/src/internal/credentials.ts` → `putCredential` takes an optional row id, and `readCredentials` also answers `ids` → take the kit's, then put your edit back
- `packages/kit-integrations/src/client/tokens.ts` → `Stored` has `ids`, which a refresh hands to `putCredential` → take the kit's, then put your edit back

## Verify

- `pnpm test --kit kit-integrations`
