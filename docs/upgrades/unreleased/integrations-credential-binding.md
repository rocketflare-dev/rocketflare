---
breaking: false
migrations: []
areas: [api, security, roles, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A person's own integration connection takes a credential only from that person, integration tools follow the requester's ability, and remote MCP tool lists and webhook rate limits are bound more tightly.

- Changing an installation's address (`baseUrl`) moves every person's own connection of that integration to `needs_reconnect` and deletes its credentials in the same transaction; the organisation's connections follow the new address as before.
- Reconnecting a person's own connection (an API key through `startConnectionAs` or `connectApiKeyAs`, a sign-in through `startConnectAs`, an AI tool connection) is refused with 404 to anyone but its owner, and every reconnect must name the connection's own owner.
- A declared integration's tools, and an AI tool connection's, are offered to a requester only while `ctx.can('read', <the Integration instance>)` holds, checked again before each call (a refusal answers `integration_unavailable` or `mcp_tool_unavailable`). A tool context with a requester but no `can` is offered none. A run whose scope names a person who is no longer its requester gets none; a run nobody requested keeps the organisation's connection.
- A remote MCP tool list the server gave no `cacheScope` is treated as private: only the connection that fetched it refreshes it. A listing over a member's own connection no longer writes the organisation's starting choices for its tools.
- Webhook deliveries now also count against one bucket per client IP across every target (3000 a minute), before the per-target bucket.

## How to apply

- Give every `AgentToolContext` the app's own tests build with a `requester` a `can` from that person's ability, or its integration tools are no longer offered. <!-- applies: grep **/*.test.ts integrationTools\( -->
- Check that every role the app narrows with `withCells` or `withAppRoles` still holds `read` on `Integration` (for the integration's id, or `mcp` for AI tool connections) where its people should keep those tools in chat and runs. <!-- applies: grep apps/web/src/kit.ts withCells\(|withAppRoles\( -->
- Tell the people of an organisation whose admin changes an integration's address that they reconnect their own accounts afterwards; Home's "Connect your accounts" and My connections show each one as needing it. <!-- applies: grep **/*.ts baseUrl:\s*\{\s*by: -->

## Conflicts to expect

- `packages/kit-integrations/src/installations.ts` → the upsert runs in a transaction that also holds people's connections when the address changes → keep both your change and the transaction.
- `packages/kit-integrations/src/client/tools.ts`, `packages/kit-integrations/src/client/mcp-tools.ts` → each build and each handler asks `requesterMayUse` (`packages/kit-integrations/src/access.ts`) → keep the checks.

## Verify

- `pnpm test --kit kit-integrations` passes.
- `pnpm gate` passes.
