---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit loads its heavy request-specific code on first use, so the bare kit's Worker startup graph falls from 4.70 MB to 3.08 MB of code, with no change in behaviour.

- The Anthropic SDK is imported on a client's first Anthropic call (kit-ai's model client), once per isolate; a failed import is tried again on the next call.
- `/mcp` imports the MCP SDK and its server on the first call past the deployment gate, the Origin rule, the method and the caller; a deployment without `mcp` never compiles them. The server's limits moved to kit-mcp's private `limits.ts`.
- The AG-UI encoder and `@ag-ui/proto` load on a stream's first event. The `Content-Type` is negotiated before that by `acceptsAguiProto` (kit-internal), held equal to the encoder's own rule by a test; the kit-internal `AguiEncoder.encode` now returns a promise.
- The agent run body loads on the `AgentRunWorkflow`'s first `run()` (the class is still exported at startup), and the fact extractor with its first `knowledge.extract` job.

## How to apply

- Take the release: `pnpm kit:upgrade` brings kit-ai, kit-agents, kit-mcp, kit-platform-cloudflare and kit-sdk. No scaffold changes.
- If the app calls `createAguiEncoder` from `@rocketflare/kit-ai/chat/internal/agui` (kit-internal), `await` its `encode`.

## Conflicts to expect

None, unless the app edited `models/internal/client.ts`, `chat/internal/agui.ts` or kit-mcp's `mcp-router.ts`: keep the app's change and the `import()` in place of the static import.

## Verify

- `pnpm build`'s Worker report no longer lists `@anthropic-ai/sdk` or `@modelcontextprotocol/server` among the kit's libraries (a plugin or the app may still import them).
- `pnpm gate` passes.
