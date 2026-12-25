---
name: rf-mcp
description: Turns on the app's MCP server, adds an MCP tool to the app or a plugin, connects Claude (claude.ai, Desktop, Claude Code) or ChatGPT to it, and debugs a connection or a tool that does not show up. Use when someone says "MCP", "connect Claude / ChatGPT / Claude Code to our app", "expose X to MCP", "add an MCP tool", "let an AI client use our data", or a client fails to connect, gets 401/403, or cannot see a tool.
argument-hint: "[enable | add-tool <what> | test | debug <symptom>]"
---

# MCP: turn it on, add a tool, connect a client, debug it

> **This app's additions.** If `docs/app/skills/rf-mcp.md` exists, read it first. It may add steps and narrow this skill, never relax its safety rules (what it says never to do, or to do only with a yes); where it tries to, this skill wins.

A client signs in with the app's own login and acts as that one person in one organisation, at `/mcp` or
`/mcp/t/<slug>` (`docs/CONCEPTS.md` §19, `SETUP.md` §2.10).

- **A feature reaches MCP as a tool**, declared once for chat, agents and MCP. Never coach a new route, an API
  key for the client, or a tool that takes a tenant id.
- **Get a yes** before editing a deployed toml's `FEATURES_ENABLED`, and before starting the tunnel (§3).

## 1. Turn MCP on for a deployment

1. Add `mcp` to `FEATURES_ENABLED`: in `apps/web/.dev.vars` locally; deployed, in the `[vars]` of **both**
   wrangler tomls.
2. In each organisation, an owner or admin opens **Settings → MCP server** and turns it on (it is off by default),
   chooses **who can connect** (everyone, admins only, or chosen groups) and the **exposure** (read-only tools
   by default; "Enable all" adds write tools; or Selected), and copies the **server URL**.
3. Check: `curl -si -X POST <APP_URL>/mcp` answers 401 with a `WWW-Authenticate` header. 404 means step 1 is
   missing.

A global admin can narrow it per organisation at `/admin/feature-flags`.

## 2. Add a tool

1. **Where.** In the app, a domain's `tools(ctx)` in `defineDomain`: copy
   `packages/kit-examples/src/example-hr/web/server/tools.ts`. In a plugin, `ServerPlugin.tools(ctx)`: copy
   `packages/plugin-example-feature/src/tools/list-example-notes.ts`.
2. **Follow `.claude/rules/kit/tools.md`.** Settle with the person: a namespaced snake_case name
   (`orders_find`); whether it changes anything (`sideEffects: true`, hidden under the default exposure);
   whether it can send data outside the organisation (`egress`); `surfaces`, if it must stay off chat or agent
   runs; the `mcp: { title, annotations }` a client shows; if it asks for approval, whether
   it may run here without (`mcp.withoutApproval`). The tenant and person come from `ToolCtx`, **never
   from arguments**.
3. **Test** with `callMcpTool(db, '<tool>', { as, tenant })` from `@testkit/integration`: a member of a second
   organisation (rows absent); someone outside the group, for group-visible rows; a write tool under
   `exposure: 'read_only'` (not listed) and with `scopes: ['mcp:read']` (refused).
4. `pnpm gate`. Then Settings → MCP server lists the tool under its provider; a greyed one says why.

## 3. Test it with a real client

The `callMcpTool` tests already go through the real `/mcp`, tokens and exposure included. A real client needs a
public https URL:

```bash
pnpm web cfld setup   # once: picks a Cloudflare zone
pnpm dev:tunnel       # a public URL for port 3000, passed to the Worker as APP_URL
```

**Say this before starting it:** while the tunnel runs, the whole dev instance is public, its password-less
sign-in included. Anyone with the URL can sign in as any user, read the local database and spend the keys in
`.dev.vars`. Use dummy data, keep real provider keys out, and stop it (Ctrl-C) when done.

Turn MCP on at the tunnel's address, copy the URL shown there, then:

- **Claude Code**: `claude mcp add --transport http <name> <url>`, then `/mcp` to sign in.
- **claude.ai, Claude Desktop**: Settings → Connectors → Add custom connector.
- **ChatGPT**: only against a deployed Worker, so test it on staging.
- A client with only dynamic registration (Cursor) cannot connect: the server takes Client ID Metadata
  Documents.

## 4. Troubleshoot

| Symptom | Cause and fix |
|---|---|
| 404 on `/mcp` or `/.well-known/oauth-authorization-server` | `mcp` is not in `FEATURES_ENABLED` here |
| 401 `invalid_token` | the token is expired, revoked, idle, or was issued for another URL (`/mcp` against `/mcp/t/<slug>`): sign in again |
| 403 `blocked`, `tenant_suspended` | the person is blocked, or the organisation suspended |
| 403 `mcp_disabled` | the organisation's switch or the `mcp` flag is off. Connections return when it is on |
| 403 `mcp_not_allowed` | not a member, a support role, or outside "who can connect" |
| 403 `insufficient_scope` | a write tool on a read-only connection: the client asks again, and the person consents |
| `rate_limited` | wait `retryAfterSeconds`, or raise `MCP_CALLS_PER_GRANT_PER_MINUTE`, `MCP_CALLS_PER_USER_PER_MINUTE` or `MCP_CALLS_PER_TENANT_PER_MINUTE` in both tomls |
| a tool is greyed in Settings → MCP server | `not_on_mcp`: its `surfaces`. `terminal`: no handler. `approval`: it asks a person first and its author has not written `mcp.withoutApproval` (`.claude/rules/kit/tools.md`) |
| a tool is not offered to the client | a write tool under read-only exposure, or not ticked under Selected |
| a tool is nowhere | the plugin's flag is off for the organisation, or the server log says `plugin tools failed` or `plugin tool left out` |
| "The client metadata document could not be used" | the `reason` is in the server log line `oauth: client metadata document refused` |
| claude.ai refuses a second connector | it keeps one per URL: use each organisation's `/mcp/t/<slug>` |
| every call fails after an organisation's slug changed | a grant made at `/mcp/t/<slug>` is bound to that URL: connect again at the new one |
| a call is missing from the log | calls refused before the handler (bad arguments, unknown tool) are not logged |

Deployed logs: `pnpm --filter @rocketflare/web exec wrangler tail`.
