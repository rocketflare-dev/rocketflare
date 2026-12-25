---
breaking: false
migrations: []
areas: [api, ui, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./chat/chat-turn#chatToolsFor
    change: compatible
  - row: kit-ai/./chat/schema#messages
    change: compatible
  - row: kit-ai/./schema#messages
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#StreamingToolCall
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#ToolCallInfo
    change: compatible
  - row: kit-contracts/./ai/chat#Message
    change: compatible
  - row: kit-contracts/./ai/chat#ToolCallRecord
    change: compatible
  - row: kit-contracts/./ai/chat#conversationWithMessagesSchema
    change: compatible
  - row: kit-contracts/./routes/chat#getConversationRoute
    change: compatible
  - row: kit-sdk/./ai#StreamingToolCall
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-sdk/./ai#ToolCallInfo
    change: compatible
  - row: kit-ui/./hooks/useChat#useConversation
    change: compatible
---

## What changed

A tool is told which conversation or connection a call belongs to, and may word a call for the person from its input.

- `call.thread` in a tool's handler and in its `approvalCard` (`ToolCallInfo.thread`): one value for all calls of one chat,
  approved ones and later replies included, and one for each MCP connection. The kit sets it, never the model or the
  client. It is for a tool that must remember between calls, whose handler is built again for each. Absent in agent runs
  and in a unit's own `streamChat`. An MCP connection may live for months, so what a tool keeps by it must age
- `Tool.label` may be a function of the call's validated input (`({ page }) => ...`). It is one plain line of at most
  120 characters; where it throws or gives no words, the kit's own words stand. The input's type is the schema's, so a
  named function that reads part of it fits
- The label is kept with the call, so a reply that ended early still reads well after a reload

## How to apply

- An app whose `apps/web/src/api/routes/chat.ts` does not hand the conversation to `chatToolsFor` in `answerChatApproval`'s
  `buildTools`: hand it, as the kit's route does. Else an approved call has no `call.thread`, and a card made with it is
  refused as changed <!-- applies: edited apps/web/src/api/routes/chat.ts -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
