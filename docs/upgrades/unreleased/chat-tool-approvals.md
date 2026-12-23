---
breaking: false
migrations:
  - "chat_tool_approvals: a new tenant table with row-level security, a tool call waiting for a person's answer and its outcome"
areas: [api, database, config, ui, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./config#aiConfig
    change: compatible
  - row: kit-testkit/./conformance/routes/host#RouteHost
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#runStreamingChat
    change: compatible
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-contracts/./plugins/api#ERROR_CODES
    change: compatible
  - row: kit-ai/./chat/chat-turn#prepareChatTurn
    change: compatible
  - row: kit-sdk/./plugin-types#ChatCardContext
    change: compatible
  - row: kit-sdk/./ui-kit#ChatCardContext
    change: compatible
  - row: kit-sdk/./ui-wiring#ChatCardContext
    change: compatible
  - row: kit-ui/./components/plugins/plugin-slots#ChatCardContext
    change: compatible
  - row: kit-ui/./hooks/useChat#useSendMessage
    change: compatible
  - row: kit-ui/./streams/aguiStream#runChatTurn
    change: compatible
---

## What changed

Chat asks a person before a tool that needs approval runs: a card shows what it will send with Approve and Cancel, and Approve re-checks the tool, then runs it once as them.

- A tool with `requiresApproval` (or `requiresApprovalWhen` answering yes) is now offered in chat. Its call is stored, the card asks, Approve re-checks and runs it under one audit row naming the approver, and the assistant then goes on by itself. Routes under `/api/chat/conversations/:id/approvals/:approvalId` (read, answer, `/continue`). `docs/CONCEPTS.md` §9.
- A remote MCP server's tools that ask first are now offered in chat too, never on the app's own `/mcp`. Under an organisation's `approve` limit a tool that asks on every call is no longer refused; `suggest` still refuses it.
- Chat's composer is one rounded field with the send button inside it, text that grows with the message, and a quiet hint below.

## How to apply

- In the app's edited `apps/web/src/api/routes/chat.ts`, add the kit's three `/conversations/:id/approvals/:approvalId` routes (read, answer, `…/continue`) and their imports: the gate's route conformance case `route:chat` C9 fails without them. <!-- applies: edited apps/web/src/api/routes/chat.ts; done: apps/web/src/api/routes/chat.ts approvals/:approvalId/continue -->
- In the app's edited `apps/web/src/ui/pages/chat/ChatPage.tsx`, take `continueAfter` from `useSendMessage` and pass it to the transcript's `cardContext` as `continueAfterApproval`. <!-- applies: edited apps/web/src/ui/pages/chat/ChatPage.tsx; done: apps/web/src/ui/pages/chat/ChatPage.tsx continueAfterApproval=\{continueAfter\} -->
- People see two changes in chat: the composer is one rounded field with the send button inside it and a short hint below, and a tool that needs approval shows a card with Approve and Cancel. <!-- applies: info -->
- `CHAT_APPROVAL_TTL_SECONDS` (optional, default 600) is how long a person has to answer an approval card; set it in `[vars]` of both tomls only to change it. <!-- applies: info -->

## Conflicts to expect

- `apps/web/src/api/routes/chat.ts` → three routes and their imports added at the end → keep the app's routes and add the kit's.
- `apps/web/src/ui/pages/chat/ChatPage.tsx` → `continueAfter` from `useSendMessage`, passed to `Transcript` and each `cardContext` → keep the app's page and add the wiring.

## Verify

- `pnpm test api packages/kit-agents/tests/api/chat-approvals.test.ts`
- In chat, ask for something a tool that needs approval does: a card with Approve and Cancel appears; Approve says what happened ("Approved: …") and the assistant replies by itself
