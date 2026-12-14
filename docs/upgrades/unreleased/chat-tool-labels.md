---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A chat tool call with no `Tool.label` now shows a generic label from its name while it runs ("Looking up opportunities"), and a call whose JSON result carries a top-level `summary` string shows that summary once it returns.

- `toolLabel(name)` in `@rocketflare/kit-ui/hooks/useChat`: the kit's own words for a kit tool, else `<unit>_<verb>_<what>` read as "Looking up <what>" (`list`, `get`, `find`, `search`, `lookup`, `read`, `fetch`, `query`) or "Preparing <what>" (`propose`, `draft`, `prepare`, `suggest`); any other name (no such verb after its first word, or nothing after the verb) keeps the wire name. `Tool.label` (`kit.tool.label`) still replaces it.
- `toolResultLabel(content, fallback)` beside it: the result's `summary` (trimmed, at most 140 characters), else the running label; `useSendMessage` applies it on `TOOL_CALL_RESULT`.

## How to apply

- Nothing to do. A tool whose name reads badly as "Looking up …" declares `label`; a data tool may add `summary` to its JSON result.
- An app that added generic labels or result summaries by editing `packages/kit-ui/src/hooks/useChat.ts`: take the kit's file (`pnpm kit:upgrade --held <path> --resolved --reason "tool labels are the kit's"` if it was held). The kit guesses only from a read or propose verb: a name without one (`crm_create_ticket`, `crm_pipeline`) keeps the wire name where an app's own rule may have said "Looking up …"; give such a tool its own `label`.

## Conflicts to expect

`packages/kit-ui/src/hooks/useChat.ts` in an app that added `toolLabel`/`toolResultLabel` itself: keep the kit's file.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/chat-tool-labels.test.tsx` passes.
- `pnpm gate` passes.
