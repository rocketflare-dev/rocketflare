---
breaking: false
migrations: []
areas: [mcp, security, docs, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An MCP tool call runs when the store behind its call limits fails, where parallel calls used to fail without running.

- **A security decision.** Cloudflare KV takes about one write a second per key, so parallel calls on one connection made
  the limit's write throw. A limit (connection, person or organisation) whose store fails is now skipped for that call,
  with one warning that names the kind of limit and never its key. While KV is down, MCP calls are not limited per
  minute; the cost caps still hold.
- A limit that is reached still refuses, and a sign-in limit whose store fails still refuses the request.

## How to apply

- Take the kit's `packages/kit-mcp/src/server.ts` where the app's edit made the limits fail open.
  <!-- applies: edited packages/kit-mcp/src/server.ts -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-mcp api packages/kit-mcp/tests/api/security/mcp-call-limits.test.ts`
