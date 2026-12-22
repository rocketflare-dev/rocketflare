---
breaking: false
migrations:
  - "integration_installations, integration_connections, integration_credentials, integration_refresh_claims: an organisation's installation of an integration, the connections under it, their sealed credentials and the single-flight refresh claims (0055_kit-integrations)"
areas: [api, database, config, plugins, roles, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-contracts/./registry/features#CORE_FEATURES
    change: compatible
  - row: kit-contracts/./registry/features#CORE_FEATURE_FLAGS
    change: compatible
  - row: kit-contracts/./registry/features#buildFeatureContracts
    change: compatible
  - row: kit-contracts/./registry/features#buildFeatures
    change: compatible
  - row: kit-contracts/./registry/permissions#CORE_SUBJECTS
    change: compatible
  - row: kit-contracts/./registry/subjects#SubjectShapes
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-core/./units/units#KIT_UNIT_IDS
    change: compatible
  - row: kit-testkit/./conformance/routes/host#Without
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-sdk/./secrets#openSecret
    change: compatible
  - row: kit-sdk/./secrets#sealSecret
    change: compatible
  - row: kit-sdk/./secrets#signState
    change: compatible
  - row: kit-sdk/./secrets#verifyState
    change: compatible
---

## What changed

The kit gains `kit:integrations`: one installation, connection and sealed-credential model that a provider joins by declaring `defineIntegration`, and a keyring whose sealed values name their key and bind to their row.

- New package `@rocketflare/kit-integrations`: four tenant tables, the installation and connection services (abilities asked of the row), a nightly job that re-seals credentials under the current key, and the `integrations` flag (on where shipped).
- New subjects `Integration` and `IntegrationConnection` in the role matrix: owner and admin manage both, a member reads `Integration` and manages their own user connections, support reads. `withCells` and `withAppRoles` change them like any other cell.
- `sealSecret` and `openSecret` now write `v1.<key id>.<value>` and bind to an optional `aad`. A value written before still opens (version 0, no AAD), under the current or the previous key.
- New optional secret `OAUTH_ENCRYPTION_KEY_PREVIOUS`, set only while rotating `OAUTH_ENCRYPTION_KEY`; `pnpm provision` and the secret-name check treat it as a kit secret, so an app cannot declare one of that name.
- New routes under `/api/integrations` (`apps/web/src/api/routes/integrations.ts`, mounted behind `requireFeature('integrations')`): the overview, an installation's update, the connection list, connecting an API key, and a connection's test, disconnect (the row stays) and remove. Each is a thin call to a service that asserts the flag and the ability on the row, so an app's `withCells` or `withAppRoles` change reaches every route. A credential is write-only: no response carries one. Connecting with OAuth answers 501 `oauth_not_available` until its flow ships.
- The route conformance check composes one integration of its own and ships `integrations` with `mcp` (`ROUTE_CHECK_FEATURES`); a new suite, `route:integrations`, holds the routes to their contract.
- New `integrations` slot on a plugin or domain unit, and `INTEGRATIONS_REFRESH_CLAIM_SECONDS` (default 30).

## How to apply

- Run `pnpm db:generate` if the app has its own tables, then `pnpm db:migrate`: the release adds migration `apps/web/migrations/0055_kit-integrations.sql` (four tables, each with row-level security).
- To rotate `OAUTH_ENCRYPTION_KEY`, put the old value in `OAUTH_ENCRYPTION_KEY_PREVIOUS` (a secret, never in a toml), set the new one, deploy, and drop the previous one after the nightly `rotateIntegrationSecrets` run reports nothing failed. Add the name to `apps/web/.dev.vars.example` if the app keeps its own copy.
- Add the new subjects to any app-owned role matrix that lists every subject by hand (`Integration`, `IntegrationConnection`); an app that uses `kitRoles`, `withCells` or `withAppRoles` needs nothing.
- A plugin that sealed its own values with `sealSecret` needs nothing: its old values open and are written in the new form on their next save. A downgrade after the first new write cannot read `v1.` values.

## Conflicts to expect

- `apps/web/src/kit.ts` → the integrations unit is added to the kit's unit list before MCP → keep both when merging.
- `apps/web/src/config.ts` → `integrationsConfig` is added to the slices → keep the app's own slices beside it.
- `apps/web/src/api/index.ts` → one more mount line, `['/api/integrations', integrationsRouter, requireFeature('integrations')]`, and its import → keep both when merging.
- `apps/web/src/db/schema/index.ts` → one more `export * from '@rocketflare/kit-integrations/schema'` line → keep it.

## Verify

- `pnpm test --kit kit-integrations` passes.
- `pnpm web roles:table` shows `Integration` and `IntegrationConnection` rows, and `docs/roles-table.md` is unchanged after it.
- `pnpm gate` passes.
