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
---

## What changed

A plugin's tool reads the app's units as `toolCtx(ctx).units`, so a tool that reads a registry other units fill calls `extensions(ctx, key)` with its own context.

- `ToolCtx.units` carries the units the run was handed; `toolCtx` and the testkit's `makeToolCtx` set it.

## How to apply

- Nothing to do. A tool that read the units off the raw `AgentToolContext` beside `toolCtx(ctx)` may read `toolCtx(ctx).units` instead.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/context-forms.test.ts` passes.
