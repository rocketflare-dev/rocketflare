# @rocketflare/kit-mcp

The MCP server and the OAuth 2.1 authorisation server it needs. An AI client (Claude, ChatGPT, an
IDE) connects at `/mcp`, or at `/mcp/t/<slug>` for the same server pinned to one organisation, and
acts as one person in one organisation, with that person's permissions.

**Not here:** the tools themselves (a tool lives with what it serves: the knowledge tools in
`@rocketflare/kit-ai/knowledge/tools`, a domain's or a plugin's in its own unit), and the checks run
before any tool call on any surface (egress, autonomy tiers: `kit-ai`'s `tool-loop/`). How MCP
works and its known gaps: `docs/CONCEPTS.md` §19. Writing a tool that MCP can serve:
`.claude/rules/kit/tools.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`.

Imported by: `@rocketflare/kit-testkit` (its MCP fixture). The app imports it: `apps/web/src/kit.ts` lists `kitMcpUnit`
among its units, and `apps/web/src/api/index.ts` mounts the two routers.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: the standard files, the two routers, the server and its OAuth authorisation server (one capability, 16 modules) |
| `internal/` | the kit-internal modules: the package's database view, the settings reader (`exposedOverMcp`, `mayConnect`) and the token store |
| `tables/` | the package's tables, one file per group: `mcp.ts` (settings, grants, tokens and the call log: the four tenant tables) and `oauth.ts` (client documents and pending authorisation requests, which belong to no tenant yet) |

The root modules, one concept each:

| Module | What |
|---|---|
| `unit.ts` | `kitMcpUnit`, the package's unit: the nightly retention sweep, and `onMembershipEnded`, which revokes a departing member's connections |
| `config.ts` | the config slice: connection lifetimes, call-log retention and the per-minute call caps (`MCP_*`) |
| `schema.ts` | the schema slice: every table the package owns |
| `mcp-router.ts` | the `/mcp` transport the app mounts, and `mcpDeploymentGate`. It imports the SDK and `server.ts` on the first call past its checks, never at Worker startup. It peeks the message's method: the member's tool list is built only for `tools/list` and `tools/call` (and a body it cannot read); `initialize`, its notifications, `ping` and `server/discover` resolve the caller and build none |
| `limits.ts` | the server's size and cache limits (`MCP_RESULT_MAX_CHARS`, `MCP_GET_DOCUMENT_MAX_CHARS`, `MCP_TOOL_LIST_TTL_MS`), apart from `server.ts` so `internal/tools.ts` reads them without the SDK |
| `oauth-router.ts` | the OAuth endpoints and the `/.well-known/oauth-*` discovery documents |
| `server.ts` | `buildMcpServer(ctx, tools)`: a fresh SDK `McpServer` per request. `runMcpToolCall` runs every call the same way: three rate limits, the handler, the untrusted-data notice and `capResult` (`MCP_RESULT_MAX_CHARS`), `structuredContent` for an `outputSchema`, then the call log and a span. The write-tool scope challenge. `mcpInstructions` |
| `internal/caller.ts` | `resolveMcpCaller`: bearer → access token → grant, bound to the URL it was made on. `resolveMcpMember`: the one admission rule, re-read on every call and at consent, its reads (the member's row, groups, flags, settings, grants, unit settings and, for a tool message, the unit autonomy limits) started together and judged row first. `McpChallengeError` (401 with `WWW-Authenticate`) |
| `internal/tools.ts` | `mcpToolsFor`: `toolsFor('mcp', …)` built from the member's own scope, abilities, flags and `requester`, with empty `requesterUrls`, then filtered by `exposedOverMcp`. A tool with a source rule (`egressGuard`) answers 403 `egress_refused` on every call (`guardMcpEgress`): there is no transcript of ours to trace its URL to. A unit's autonomy limit makes its write and egress tools answer 403 `autonomy_limited` (`kit-ai`'s `tool-loop/internal/surface-limits.ts`). Used by `/mcp` and by the consent screen |
| `internal/settings.ts` | `mcp_settings` read and upsert (no row means off, `read_only`, `everyone`). `exposedOverMcp` and `isReadOnlyTool` (the only exposure decision), `mayConnect` (the connect policy) |
| `listing.ts` | Settings → MCP's tool list: every tool, its provider, `unavailableReason`, `exposed`, 30-day call counts |
| `internal/tokens.ts` | grants and token pairs (`mcpat_` / `mcprt_`, SHA-256 at rest). `findMcpAccessToken`, `mcpResourceUrl`, idle and absolute lapse, `touchMcpGrant` |
| `authorization.ts` | the OAuth 2.1 server: authorize → `/login` → consent → code → token (`authorization_code`, a rotating `refresh_token` with reuse detection and `MCP_REFRESH_RETRY_GRACE_MS`), revoke, remembered consent |
| `cimd.ts` | Client ID Metadata Documents: the guarded fetch, validation and the `oauth_clients` cache. `CIMD_UNUSABLE` |
| `seal.ts` | seals a spent refresh token's successor pair under a key derived from that token's plaintext (the retry grace) |
| `connections.ts` | lists and revokes connections (an admin: the organisation's; a person: their own). `revokeMcpGrantsOf`, called on member removal and on a block through `unit.ts`'s `onMembershipEnded` |
| `admin.ts` | the entry points the app's routes `mcp-settings.ts` and `mcp-connections.ts` call. An organisation's (`getMcpSettingsAs`, `updateMcpSettingsAs`, `listMcpToolsAs`, `listMcpToolCallsAs`, `listTenantMcpConnectionsAs`, `revokeTenantMcpConnectionAs`, `revokeAllTenantMcpConnectionsAs`): the tenant's `mcp` flag first (404 `feature_disabled`), then `manage McpSettings`, then the raw id. A person's own (`listMyMcpConnectionsAs`, `revokeMyMcpConnectionAs`): the deployment ships `mcp` (`deploymentFeatures(cfg, units)`), then `assertAccountSession`, then the raw id. `mcpSettingsEvents` names the activity rows a settings change records |
| `retention.ts` | `runPruneMcp`: the nightly sweep of old calls, expired tokens, requests and codes, unredeemed grants and stale client documents |

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. An app, a
  domain or a plugin imports it by name, `@rocketflare/kit-mcp/<subpath>`
  (`@rocketflare/kit-mcp/unit`). The kit records every public name and its signature, and
  changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder
  (`@rocketflare/kit-mcp/internal/settings`). Another kit package may import it; an app or a
  plugin never does.
- **Private:** not listed in `exports`, so it does not resolve by name at all. Only this package's
  own files import it, by a relative path.

An app or a plugin imports public subpaths only. An import containing `/internal/` is wrong
outside the kit, and an import of a private module does not resolve.

This package's public modules: `unit`, `config`, `schema`, `admin`, `mcp-router`, `oauth-router`.

## How it works

A request to `/mcp` carries an OAuth access token and nothing else. `mcp-router.ts` resolves the
caller (`internal/caller.ts`), builds a fresh server with the tools the member may use (`internal/tools.ts`,
`server.ts`) and answers one JSON-RPC call. The client got its token from this package's own
authorisation server (`authorization.ts`, `oauth-router.ts`): the app is its own OAuth issuer, the
person signs in through the app's normal `/login` and consents per organisation. A client
identifies itself with a Client ID Metadata Document (`cimd.ts`), so there is no client
registration step. The whole surface is dark unless the deployment's `FEATURES_ENABLED` names
`mcp` and the organisation switches it on in Settings → MCP.

## Where a new thing goes

- **A new tool for MCP:** not here. Write it in the unit that owns what it serves, as its unit's
  `tools` (`.claude/rules/kit/tools.md`); `mcpToolsFor` serves every tool the member may use and
  the organisation exposes. A feature reaches MCP as a tool, never as a route.
- **A new rule about who may connect or call:** `resolveMcpMember` in `internal/caller.ts`, the one
  admission rule. Never cache it on the grant.
- **A new per-call limit or a change to how a call runs:** `runMcpToolCall` in `server.ts`, with
  its config key in `config.ts`.
- **A new table:** `tables/`, re-exported from `schema.ts`; a tenant table calls
  `tenantIsolation()`.
- **A new sweep or job:** a cron or job on `kitMcpUnit` in `unit.ts`, its body in the module of the
  concept it cleans (`retention.ts`).
- **An endpoint for Settings → MCP:** an `…As` entry point in `admin.ts`, called by the app's route.

## Rules you must not break

Each has a test; keep it passing and never loosen it.

- **An OAuth access token is the only credential on `/mcp`.** No cookie, API key or CLI key: any
  other bearer misses in `findMcpAccessToken` and gets the same 401 as an unknown token. `/mcp` is
  mounted outside the session middleware and outside the global CORS (its own CORS: any origin,
  no credentials), registered before the mount table in `apps/web/src/api/index.ts`. `isMcpPath`
  (`kit-core`'s `http/middleware/cors.ts`) must cover every path with its own CORS, with or
  without a trailing slash. Tests: `packages/kit-mcp/tests/api/mcp-server.test.ts` ("the transport", "the
  401 challenge"), `packages/kit-core/tests/config/security/mcp-cors-paths.test.ts`.
- **Admission is re-read on every call** in `resolveMcpMember`: the block, the membership, the
  tenant's status, the support role (refused), the `mcp` flag, the organisation's switch and the
  connect policy. `isGlobalAdmin` is always `false`. A token problem is a 401 with the challenge.
  A person problem is a 403 with a code (`blocked`, `tenant_suspended`, `mcp_disabled`,
  `mcp_not_allowed`), which must never send the client round the sign-in loop again. Tests:
  `mcp-server.test.ts` ("the 403s"), `packages/kit-mcp/tests/api/mcp-oauth-admission.test.ts`.
- **Removing a member or blocking a person revokes their grants in the same transaction.** Any
  path that deletes a `tenant_users` row or sets `users.blocked_at` calls
  `runMembershipEndedHooks(tx, units, …)` (`kit-core`'s `units/unit-hooks.ts`) inside its
  transaction; `unit.ts` answers it with `revokeMcpGrantsOf`. The callers today are kit-core's
  `org/members.ts`, `admin/internal/admin.ts` and `identity/idp/internal/idp-tenancy.ts`. Test:
  `mcp-oauth-admission.test.ts` ("what ends a connection").
- **One call per request.** A JSON-RPC batch is refused (400, -32600) before the SDK sees it, in
  both protocol eras. `capabilities.tools.listChanged` stays false, so no request is held open.
  Test: `packages/kit-mcp/tests/api/security/mcp-call-limits.test.ts`.
- **Three limit buckets, in order: connection, person, organisation**
  (`MCP_CALLS_PER_GRANT_PER_MINUTE`, `MCP_CALLS_PER_USER_PER_MINUTE`,
  `MCP_CALLS_PER_TENANT_PER_MINUTE`). They answer as tool errors (`rate_limited`), never 429. A
  limiter that cannot be read fails the call closed (`tool_failed`). Tests: `mcp-server.test.ts`
  ("the call log, the limits and the span"), `mcp-call-limits.test.ts`.
- **The call log never stores arguments or results.** `mcp_tool_calls` records who, which
  connection, which tool, the outcome, the code and the duration. Never add a column for either.
- **The CIMD fetch stays guarded, and its refusals look the same to the client.** https on the
  default port only. No IP literal, `localhost`, private suffix or single-label host. No
  redirects, ten seconds, 5 KB, a JSON type, and the document must name its own URL. Every refusal
  of a fetched document shows the same page (`CIMD_UNUSABLE`); only the server log has the cause.
  Never echo what the URL returned. Before `redirect_uri` is checked against the document, an
  error is a page on our origin, never a redirect. Tests: `packages/kit-mcp/tests/config/mcp-cimd.test.ts`,
  `packages/kit-mcp/tests/api/security/mcp-oauth-clients.test.ts`, `packages/kit-mcp/tests/api/mcp-oauth.test.ts`.
- **Tokens and codes are stored as SHA-256 hashes.** No plaintext token goes in a row or a log.
  The retry grace keeps the successor only sealed (`seal.ts`) and clears it after the grace.
  Tests: `mcp-cimd.test.ts` ("the refresh successor seal"), `mcp-oauth.test.ts` ("refresh", "the
  code").
- **Nothing a client sees names the product.** `serverInfo`, the instructions, the notice, every
  error and every authorisation page use `APP_NAME` and the organisation's name. Token prefixes
  are neutral. Tests set `APP_NAME="Acme Tools"` and ban the kit's name: `mcp-server.test.ts` and
  `mcp-oauth-admission.test.ts` ("branding").
- **Visibility is the HTTP routes'.** A group-only document, its facts and its entities do not
  exist for an outsider through any core tool. A new core tool needs a case in
  `packages/kit-mcp/tests/api/security/mcp-visibility.test.ts`, or that test fails.
- **The kit owns `/mcp`, `/oauth/*` and `/.well-known/oauth-*`.** A plugin that claims one stops
  the app at load (`RESERVED_PLUGIN_PATHS`, `kit-core`'s `http/api-prefixes.ts`). Tests:
  `packages/kit-mcp/tests/config/mcp.test.ts`, `packages/kit-tools/tests/config/mcp-plugin-seam.test.ts`.
- **Tenant isolation:** every query filters by the tenant from the caller's grant, and the four
  tenant tables in `tables/mcp.ts` call `tenantIsolation()`.

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the package projects
(`pkg-*`, the counterparts of `api`, `ui`, `config`) over the test kit's fixture app
(`packages/kit-testkit/kit-app/`), never over the checkout's app. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the fixture app by `@kit-app/<module>` (never `@/…`). `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository, kit-only
tests hold that list and the import rule. The API tests need the test database (`pnpm test` starts it).

`tests/api/` (the server, OAuth, the call limits) and `tests/config/`.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them in an app (after editing the package, or after an upgrade merged a release into the edit): `pnpm test --kit kit-mcp api config packages/kit-mcp/tests`
(`all` names every package).
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test api config packages/kit-mcp/tests`.
- One file: `pnpm test api packages/kit-mcp/tests/api/mcp-server.test.ts`.
- The config tests: `pnpm test config packages/kit-mcp/tests/config/mcp-cimd.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-mcp typecheck`.
