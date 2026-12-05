---
breaking: false
migrations: []
areas: [ai, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./ai#ToolCtx
    change: compatible
  - row: kit-ai/./knowledge/tools#AgentToolContext
    change: compatible
---

## What changed

A plugin's tool reads the platform's document converter as `toolCtx(ctx).platform.converter`, so it turns a fetched HTML or PDF file into markdown without reading the `AI` binding off `env`.

- `ToolCtx.platform` now carries `converter` (`DocumentConverter | null`) beside `ai` and `storage`.
- `AgentToolContext.platform` may carry `converter`; every context the kit builds does, and a hand-built one without it reads `null`.

## How to apply

- Nothing to do. A plugin that read `env.AI.toMarkdown` in a tool may switch to `toolCtx(ctx).platform.converter.convert({ name, blob })`.

## Conflicts to expect

None.

## Verify

- `pnpm test api` passes.
