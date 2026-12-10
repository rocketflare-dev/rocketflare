---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The MCP visibility test no longer fails at random: its fact marker is a word no id, score or offset can contain, where `4242` matched a random UUID about once in a few thousand.

- `packages/kit-mcp/tests/api/security/mcp-visibility.test.ts`: the seeded fact's value is `SECRET_FACT`, used in the outsider's leak check and the insider's check alike.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces or merges the test file.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-mcp pnpm test api packages/kit-mcp/tests/api/security/mcp-visibility.test.ts` passes.
- `pnpm gate` passes.
