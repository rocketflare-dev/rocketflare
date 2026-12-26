---
breaking: false
migrations: ["question and question_resume columns on chat_tool_approvals"]
areas: [api, shared, ui, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-agents/./governance/audit#recordApprovedToolCall
    change: compatible
  - row: kit-agents/./governance/audit#recordToolCall
    change: compatible
  - row: kit-agents/./interrupts/chat-approvals#AnswerChatApprovalDeps
    change: compatible
  - row: kit-ai/./chat/schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#ChatApprovalAsk
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#ToolCallInfo
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#runApprovedToolCall
    change: compatible
  - row: kit-contracts/./ai/chat#answerChatApprovalRequestSchema
    change: compatible
  - row: kit-contracts/./ai/chat#chatApprovalSchema
    change: compatible
  - row: kit-contracts/./routes/chat#answerChatApprovalRoute
    change: compatible
  - row: kit-contracts/./routes/chat#getChatApprovalRoute
    change: compatible
  - row: kit-sdk/./ai#ToolCallInfo
    change: compatible
---

## What changed

Chat knows what day it is for the person, an approved tool call that failed is shown as failed with the reason, and Connect works on an integration nobody has set up before.

- Every chat turn tells the model today's date and the person's time zone: the browser's, else the organisation's setting. It gives the day, not the time, so the prompt cache holds. A plugin's own `streamChat` prompt is unchanged.
- A tool call a person approved in chat counts as failed when the tool answers `{ error }`, not only when it throws. A tool that says so another way sets `isFailure`.
- A remote MCP server that refuses a call is said to have refused it, and the model reads the server's reason, marked as untrusted. Before, every refusal read "did not answer". The reason is never logged.
- A remote MCP server that asks the person something before it acts (MCP form elicitation, as Google's servers do before a write) has its question shown on the approval card in chat, with its own choices; the same call is then sent again with the answer. It holds for declared MCP integrations and AI tool connections alike, whatever the server. A tool set to run without asking shows only the server's question; one that asks shows the kit's card first, then the server's.
- A question the app cannot show (free text, several fields, a page to open), and any question in an agent run, fails with that reason, and the model is told not to try again.
- Connect in Settings → Integrations turns on an integration that has never been set up. Before, it was refused as turned off until an admin turned it off and on.

## How to apply

- A tool of the app's own that answers `{ error }` for something that is not a failure, and asks for approval: set `isFailure: () => false` on it. <!-- applies: info -->

- Generate and run the migration: two nullable columns on `chat_tool_approvals`.

## Conflicts to expect

None.

## Verify

- In chat, ask "what is the date today?": the answer is today's date.
