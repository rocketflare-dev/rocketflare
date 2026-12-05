---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#runStreamingChat
    change: compatible
  - row: kit-contracts/./ai/agui#KIT_CUSTOM_EVENTS
    change: compatible
  - row: kit-contracts/./ai/agui#kitCustomPayloadSchema
    change: compatible
  - row: kit-testkit/./fixtures/sse#AguiRunOptions
    change: compatible
---

## What changed

A tool may declare `label`, the words the kit chat shows a person for its call, and `promptHint`, one sentence appended to the system prompt only on turns that offer the tool.

- `Tool.label?: string`: `aguiToolEvents` emits a new kit CUSTOM event, `kit.tool.label` (`{ toolCallId, label }`), straight after the call's `TOOL_CALL_START`; kit-ui's `useChat` puts it in that row. Without one the row reads as before: kit-ui's map for the kit's tools, else the name.
- `Tool.promptHint?: string`: `withToolHints(system, tools)` (new, `@rocketflare/kit-ai/tool-loop/agent-loop`) appends each offered tool's hint to the system prompt's stable part, one line each. `runToolLoop` (agent runs) and `runStreamingChat` (chat and a plugin's `streamChat`) apply it; chat leaves out a gated tool's hint, since it withholds the tool.
- A tool set with no hint sends the system prompt exactly as before, and an agent run's journal hashes it the same.
- `runStreamingChat`'s `onToolStart` callback gets `label` when the tool has one.
- `@testkit/…/fixtures/sse` `aguiRun`'s `tools[]` take an optional `label`.

## How to apply

- Nothing is required. A unit whose tools read badly in the chat ("crm_lookup") may set `label`; an app that rewrote the `chat` prompt only to explain its own tools may move each sentence to that tool's `promptHint`.
- A third-party AG-UI client ignores `kit.tool.label` like any unknown CUSTOM event.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-ai/tests/config/tool-label-hint.test.ts packages/kit-ai/tests/config/agui-contract.test.ts` passes.
- `pnpm test ui apps/web/tests/ui/chat-page.test.tsx` passes.
- `pnpm gate` passes.
