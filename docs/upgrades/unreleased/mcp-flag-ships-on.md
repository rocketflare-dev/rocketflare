---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/features#FeatureEvaluationContext
    change: compatible
  - row: kit-mcp/./admin#updateMcpSettingsAs
    change: compatible
  - row: kit-mcp/./config#mcpConfig
    change: compatible
---

## What changed

The `mcp` flag ships on with no `FEATURES_ENABLED` entry, a new `FEATURES_DISABLED` var turns any flag off for the whole deployment, and the app can choose in code whether new organisations start with the MCP server on.

- `mcp` is no longer `environmentGated`, so Settings → MCP server appears in every organisation, and the server stays off until the organisation's admin turns it on there. `/mcp` answers 403 (not 404) in an organisation that has not turned it on, and 404 only where the flag is off.
- New `[vars]` key `FEATURES_DISABLED` (comma-separated flag keys): a key listed there is off for every organisation and person, gated or not, whatever Admin → Feature flags or an organisation's override says. It wins over `FEATURES_ENABLED` and a unit's `deploymentFeatures`, and also applies to cron tasks, the admin list (shown as not available here) and the public webhook routes.
- New `createMcpConfig({ MCP_ENABLED_DEFAULT: true })` (`@rocketflare/kit-mcp/config`), used in place of `mcpConfig`, makes the MCP server start on in every organisation whose admins have never saved Settings → MCP server. A deployment can override it with `MCP_ENABLED_DEFAULT` in `[vars]`. With nothing set it stays off.
- `updateMcpSettingsAs` takes an optional `cfg`, so a save that leaves `enabled` out keeps the app's default.
- The settings item moves from a "Connections" group into the AI group and is named "MCP server" (`apps/web/src/ui/pages/settings/tabs.ts`), so it is not confused with AI tool connections.

## How to apply

- In `apps/web/src/ui/pages/settings/tabs.ts`, give the `mcp` tab `group: 'AI'` and `label: 'MCP server'`, unless the app chose its own grouping.
- Add `FEATURES_DISABLED = ""` to `[vars]` in both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, beside `FEATURES_ENABLED`, and `FEATURES_DISABLED=` to `apps/web/.dev.vars.example`.
- Remove `mcp` from `FEATURES_ENABLED` in both tomls and in `apps/web/.dev.vars` if it is listed there, because it no longer does anything.
- To keep the MCP server out of a deployment, set `FEATURES_DISABLED = "mcp"` in both tomls (or remove `kitMcpUnit` from `apps/web/src/kit.ts`).
- Pass the request's config to `updateMcpSettingsAs` in `apps/web/src/api/routes/mcp-settings.ts`: `const { db, tenantId, cfg, auth, defer } = withAuthAndDb(c)`, then `updateMcpSettingsAs({ db, tenantId, cfg, auth, defer }, …)`.
- For new organisations to start with the MCP server on, replace `mcpConfig` with `createMcpConfig({ MCP_ENABLED_DEFAULT: true })` in `apps/web/src/config.ts`. This also moves every existing organisation that has never saved Settings → MCP server.

## Conflicts to expect

- `apps/web/wrangler.toml`, `apps/web/wrangler.staging.toml`: the new `FEATURES_DISABLED` line sits under `FEATURES_ENABLED`. Keep the app's values.

## Verify

- `curl -si -X POST <APP_URL>/mcp` answers 401 with a `WWW-Authenticate` header, with no `FEATURES_ENABLED` entry.
- `pnpm gate` passes.
