# @rocketflare/kit-mcp

The MCP server and the OAuth 2.1 authorisation server it needs. An AI client connects at `/mcp`, or at
`/mcp/t/<slug>` for one organisation, and acts as one person in one organisation with that person's
permissions.

**Not here:** the tools (a tool lives with what it serves: `.claude/rules/kit/tools.md`) and the checks run
before any tool call (`kit-ai`'s `tool-loop/`). Known gaps: `docs/CONCEPTS.md`
§19.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`, `@rocketflare/kit-integrations` (its schema view extends theirs).

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: the standard files, the two routers, the server and its OAuth authorisation server (one capability, 16 modules) |
| `internal/` | the caller and its admission, the tools offered, the settings reader, the token store, the database view |
| `tables/` | `mcp.ts`, the four tenant tables; `oauth.ts`, client documents and pending requests, which belong to no tenant yet |

## How it works

`mcp-router.ts` resolves the caller (`internal/caller.ts`), builds a fresh server with the tools, prompts
and instructions that member's open units give (`internal/tools.ts`, `server.ts`) and answers one
JSON-RPC call. The token came from this
package's own authorisation server (`authorization.ts`, `oauth-router.ts`). Everything answers 404 while
the `mcp` flag is off, and 403 until the organisation turns it on.

## Where a new thing goes

- **A tool:** not here. A feature reaches MCP as a tool, never as a route
- **A prompt or an instruction line:** not here either: a unit's `mcpPrompts` and `mcpInstructions`.
  `internal/tools.ts` picks the caller's and checks the names (`mcpPromptProblems`, refused at build by
  `assertMcpPrompts`); `server.ts` registers them
- **A rule about who may connect or call:** `resolveMcpMember` in `internal/caller.ts`, the one admission
  rule, also used at consent
- **A limit or a change to how a call runs:** `runMcpToolCall` in `server.ts`, its key in `config.ts`
- **A setting an organisation starts with:** a key in `createMcpConfig` (`config.ts`), read where the
  settings default (`internal/settings.ts`)
- **An endpoint for Settings → MCP server:** an `…As` entry point in `admin.ts`, called by the app's route. It
  checks the `mcp` flag, then the ability, then the raw id
- **A table:** `tables/`, re-exported from `schema.ts`
- **A sweep:** a cron on `unit.ts`, its body in `retention.ts`

## Rules you must not break

Each has a test. Never loosen one to make a change pass.

- **An OAuth access token is the only credential on `/mcp`.** A cookie, an API key or a CLI key gets the
  same 401 as an unknown token. `/mcp` is mounted outside the session middleware and the global CORS, and
  before the mount table. `isMcpPath` (`packages/kit-core/src/http/middleware/cors.ts`) must cover every
  path that has its own CORS
- **Admission is read again on every call**: the block, the membership, the organisation's status, its
  switch and its connect policy. Never cache any of it on the grant. `isGlobalAdmin` is always false, and a
  support role is refused
- **A problem with the token is a 401 with the challenge; a problem with the person is a 403 with a code.**
  Mixed up, the client goes round the sign-in loop for ever
- **Removing a member or blocking a person revokes their grants in the same transaction.** A path that
  deletes a `tenant_users` row or sets `users.blocked_at` calls `runMembershipEndedHooks(tx, …)`
- **A grant is bound to the URL it was made on**
- **Tools are built from the member's own scope, abilities and flags**, with empty `requesterUrls`, then
  filtered by `exposedOverMcp`, the only exposure decision
- **Prompts and instruction lines pass the tools' door**: only units open to the member give them, a
  `guard` is asked of their abilities, and a prompt's text is the unit's alone. The `prompts` capability
  is declared on every handshake, `listChanged: false`. The instructions are built on every message:
  `initialize` builds no tool list
- **One call per request**: a JSON-RPC batch is refused before the SDK sees it, or one request passes the
  limits once for many calls. `listChanged` stays false, so no request is held open
- The limits run in order: connection, person, organisation. They answer as a tool error, never a 429. A
  limiter that cannot be read or written is skipped, with a warning, and the call runs: KV takes about one write a
  second per key, so parallel calls would fail unrun. Never move that into the limiter itself: sign-in stays closed
- **The call log never stores arguments or results.** Never add a column for either
- **The client document's fetch is a request to an address a stranger chose** (`cimd.ts`): keep every guard
  in its header. Every refusal of a fetched document shows the one `CIMD_UNUSABLE` page, and never echo what
  the URL returned. Until `redirect_uri` is checked against the document, an error is a page on our origin,
  never a redirect
- **Tokens and codes are stored as hashes only**, and never logged. A spent refresh token's successor is
  kept sealed under that token (`seal.ts`) and cleared after the grace. A spent token used after it ends the
  connection
- Nothing a client sees names the product: use `APP_NAME` and the organisation's name
- A new core tool adds its case to `packages/kit-mcp/tests/api/security/mcp-visibility.test.ts`
- The SDK and `server.ts` load on the first call, never at start-up
- The kit owns `/mcp`, `/oauth/*` and `/.well-known/oauth-*`

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-mcp/tests` (in an app: `pnpm test --kit kit-mcp`)
- `pnpm --filter @rocketflare/kit-mcp typecheck`
