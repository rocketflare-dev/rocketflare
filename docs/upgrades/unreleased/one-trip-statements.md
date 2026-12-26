---
breaking: false
migrations: []
areas: [api, database, deploy, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Under the `postgres` driver, a statement scoped to an organisation or inside a transaction takes one round trip to say what it asks, not two, which roughly halves it through Hyperdrive.

- Its parameters are sent as Postgres's `unknown` type, so the server works each type out as before and the driver no longer stops to ask.
- A statement outside a transaction, the session query among them, still takes two: Hyperdrive's read cache would answer it otherwise, and a session read must not be old.
- `pnpm provision` creates a new Hyperdrive config with its read cache off.
- The `neon` driver, and an app that pins postgres.js 3.4, are unchanged.

## How to apply

- Turn the read cache off on the app's existing Hyperdrive configs, unless its own code relies on it: `pnpm --filter @<scope>/web exec wrangler hyperdrive update <id> --caching-disabled`, once per environment, with each id from the `[[hyperdrive]]` block of its toml. <!-- applies: present apps/web/wrangler.toml ^\[\[hyperdrive\]\] -->

## Conflicts to expect

None.

## Verify

- `pnpm test driver` passes.
- `pnpm gate` passes.
