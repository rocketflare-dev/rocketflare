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

- `mcp` is no longer `environmentGated`, so Settings → MCP server appears in every organisation, and the server stays off until the organisation's admin turns it on there. `/mcp` answers a caller with no credential 401 with a `WWW-Authenticate` challenge, a signed-in caller whose organisation has not turned it on 403 (not 404), and 404 only where the flag is off (`FEATURES_DISABLED`).
- New `[vars]` key `FEATURES_DISABLED` (comma-separated flag keys): a key listed there is off for every organisation and person, gated or not, whatever Admin → Feature flags or an organisation's override says. It wins over `FEATURES_ENABLED` and a unit's `deploymentFeatures`, and also applies to cron tasks, the admin list (shown as not available here) and the public webhook routes.
- New `createMcpConfig({ MCP_ENABLED_DEFAULT: true })` (`@rocketflare/kit-mcp/config`), used in place of `mcpConfig`, makes the MCP server start on in every organisation whose admins have never saved Settings → MCP server. A deployment can override it with `MCP_ENABLED_DEFAULT` in `[vars]`. With nothing set it stays off.
- `updateMcpSettingsAs` takes an optional `cfg`, so a save that leaves `enabled` out keeps the app's default.
- The settings item moves from a "Connections" group into the AI group and is named "MCP server" (`apps/web/src/ui/pages/settings/tabs.ts`), so it is not confused with AI tool connections.

## How to apply

- Add `FEATURES_DISABLED = ""` to `[vars]` in both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, below `FEATURES_ENABLED`, and `FEATURES_DISABLED=` to `apps/web/.dev.vars.example`. <!-- applies: absent apps/web/wrangler.toml ^FEATURES_DISABLED\s*= -->
- Remove `mcp` from `FEATURES_ENABLED` in both tomls and in `apps/web/.dev.vars`: it no longer does anything. <!-- applies: grep apps/web/wrangler*.toml ^FEATURES_ENABLED\s*=.*\bmcp\b -->
- In the app's edited `apps/web/src/ui/pages/settings/tabs.ts`, give the `mcp` tab `group: 'AI'` and `label: 'MCP server'`, unless the app chose its own grouping. <!-- applies: edited apps/web/src/ui/pages/settings/tabs.ts; done: apps/web/src/ui/pages/settings/tabs.ts label: 'MCP server' -->
- In the app's edited `apps/web/src/api/routes/mcp-settings.ts`, pass the request's config to `updateMcpSettingsAs`: `const { db, tenantId, cfg, auth, defer } = withAuthAndDb(c)`, then `updateMcpSettingsAs({ db, tenantId, cfg, auth, defer }, …)`. <!-- applies: edited apps/web/src/api/routes/mcp-settings.ts; done: apps/web/src/api/routes/mcp-settings.ts updateMcpSettingsAs\(\{ db, tenantId, cfg -->
- Settings → MCP server now appears in every organisation, in the AI group, and stays off until the organisation's admin turns it on. To keep it out of a deployment, set `FEATURES_DISABLED = "mcp"` in both tomls (`"mcp,integrations"` to darken integrations too), or remove `kitMcpUnit` from `apps/web/src/kit.ts`. <!-- applies: info -->
- For new organisations to start with the MCP server on, replace `mcpConfig` with `createMcpConfig({ MCP_ENABLED_DEFAULT: true })` in `apps/web/src/config.ts`; it also moves every existing organisation that never saved Settings → MCP server. A deployment may override it with `MCP_ENABLED_DEFAULT` in `[vars]`. <!-- applies: info -->

## Conflicts to expect

- `apps/web/wrangler.toml`, `apps/web/wrangler.staging.toml` → the new `FEATURES_DISABLED` line under `FEATURES_ENABLED` → keep the app's values and add the line.
- `apps/web/src/ui/pages/settings/tabs.ts` → the `mcp` tab's group and label → keep the app's grouping if it chose one, else take the kit's.

## Verify

- `curl -si -X POST <APP_URL>/mcp` with no credential answers 401 with a `WWW-Authenticate` header, with no `FEATURES_ENABLED` entry; with `FEATURES_DISABLED = "mcp"` it answers 404.
- `pnpm gate` passes.
