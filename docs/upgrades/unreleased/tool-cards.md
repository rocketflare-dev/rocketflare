---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./chat/chat-turn#PreparedChatTurn
    change: compatible
  - row: kit-ai/./chat/chat-turn#streamChatTurn
    change: compatible
  - row: kit-ai/./models/types#ChatParams
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#RunStreamingChatOptions
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#RunToolLoopOptions
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-sdk/./ai#ChatContextInput
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-sdk/./chat#ChatParams
    change: compatible
  - row: kit-sdk/./chat#StreamChatOptions
    change: compatible
---

## What changed

With many connected services, chat and agent runs now send the model one line for each of their tools and let it load the ones it needs, instead of sending every tool in full on every turn.

- **When.** Once the definitions of all a loop's tools pass about 10,000 tokens. Below that, and in an app with no connected service, every request is exactly as before
- **Which tools.** Those of a connected service: an integration's own, a declared MCP integration's and an AI tool connection's. The app's own tools, and those of a plugin that are no integration's, are always sent in full
- **How.** Each tool is a card in the system prompt: its name, its fields, whether it reads or changes, and the first sentence of the service's description. The model calls the new tool `load_tools` with the names it wants and has them from its next turn. Approvals, audit records, the data-leak check and the organisation's limits are unchanged, and apply when a loaded tool is called
- **Limits.** The first five turns that only load tools do not count towards `maxTurns` or `AGENT_MAX_TURNS`, and `load_tools` never counts towards `maxToolCalls`
- **Chat** starts a message with the tools its recent replies used already loaded, up to about 3,000 tokens of them
- **`mcp_tool_instructions`** is not offered where there are cards: `load_tools` answers the whole of a description that was cut, up to 40,000 characters
- **Turning it off, or keeping a tool in full**: `toolCards: false`, or `toolCards: { always: ['web_search'] }`, on `runToolLoop`, `agentCtx(ctx).toolLoop`, `streamChat` and `defineChatContext`. The kit's own Chat page has no switch
- **Runs in flight** with that many tools ask the model again for a turn they had recorded but not finished, and a strict `agent:replay` of an older one reports drift
- **Each model call's span** carries `rocketflare.tools.held`, `.sent`, `.definition_tokens` and `.card_tokens`: numbers only
- **New for code**: `Tool.service`, `Tool.cardText`, `Tool.longText` and `Tool.onlyWithoutCards`, set by the integrations; `LOAD_TOOLS` and `ToolCardsOption` in `@rocketflare/kit-sdk/ai`

## How to apply

- Where the app decides something from the names of the tools a run called (who may see an answer, what to count), leave out `LOAD_TOOLS` from `@rocketflare/kit-sdk/ai`: it returns descriptions of tools and nobody's data, and is not in the audit record. <!-- applies: grep apps/web/src/** tool_use|toolNames -->
- If an agent must have some tools of a connected service from its first turn, name them in `toolCards: { always: [...] }` on its loop. <!-- applies: grep apps/web/src/** toolLoop\(|runToolLoop\( -->
- If the app added its own `service` field to `Tool`, drop that edit and take the kit's, which holds the integration's or the server's title too. <!-- applies: edited packages/kit-ai/src/tool-loop/agent-loop.ts -->
- If the app filters which span attributes leave it, allow the four `rocketflare.tools.*` numbers, and the tool name `load_tools`. <!-- applies: grep apps/web/src/** gen_ai\.tool\.name -->

## Conflicts to expect

- `packages/kit-ai/src/tool-loop/agent-loop.ts` → `Tool` gains `service` and three more fields, and both loops ask `internal/tool-cards.ts` what to send → take the kit's, then put back the app's other edits
- `packages/kit-integrations/src/client/tools.ts`, `packages/kit-integrations/src/client/mcp-tools.ts` → each tool names its service → where the app's edit set `service` too, keep one

## Verify

- With enough services connected, ask in Chat for something one of them can do: the reply shows "Choosing its tools", then the call.
