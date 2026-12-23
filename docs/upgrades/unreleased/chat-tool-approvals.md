---
breaking: false
migrations:
  - "chat_tool_approvals: a tool call chat asked a person to approve, until they answer"
  - "chat_tool_approvals.outcome and continued_at: what the card says happened, and the one continuation"
areas: [api, database, config, ui, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./config#aiConfig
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

- A tool with `requiresApproval` (or `requiresApprovalWhen` answering yes) is now offered in the kit's chat. Its call never runs in the turn: it is stored in `chat_tool_approvals` (the input with its digest, the person, the conversation, `expiresAt`), the model is told it is waiting, and the turn shows the card `<unit id>.approve-tool-call` (`CHAT_APPROVAL_CARD`), which the kit's chat renders for every unit.
- New routes `GET` and `POST /api/chat/conversations/:id/approvals/:approvalId` (`answerChatApproval`, `@rocketflare/kit-agents/interrupts/chat-approvals`): only the person asked, in their own conversation, before it expires and before they write again; one compare-and-set on `pending` (a second answer is 409 `approval_not_pending`). Approve rebuilds the tool for the person and refuses with 409 `approval_unavailable` when it is no longer offered or no longer asks (the policy, the tool's choice, autonomy limit, the unit's door) or its stored input changed; then it runs the stored input under one `tool.called` row whose `approval` names the approval and the approver, inside a trace naming who asked and who approved. The outcome, or the decline, joins the conversation as a `tool` message the next turn reads.
- Once the person answers (approved and run, or declined), the card says what happened in plain words, with the result's own short summary when the tool gave one ("Approved: published q4-report", "Approved, but it did not work: …", "Declined."), and the assistant goes on by itself: `POST /api/chat/conversations/:id/approvals/:approvalId/continue` (`continueChatApprovalRoute`, `prepareChatTurn`'s `afterApprovalId`) streams a turn over the thread as it stands, reading the outcome once, with no user message added, under the same budget, metering and history rules as a reply. Once per answer (409 `approval_not_continuable`), only the person asked, never after they wrote again, and it never runs the call again. `ChatCardContext.continueAfterApproval` and `useSendMessage().continueAfter` wire it in the browser.
- A remote MCP server's tools that ask first (every tool of a server not allowed to run without asking, and a write of any server) are now offered in chat too. They still never reach the app's own `/mcp`, nor does any gated tool.
- Under an organisation's `approve` limit, a chat tool that asks on every call is no longer refused; `suggest` still refuses it, and a refused tool no longer asks first.
- New optional variable `CHAT_APPROVAL_TTL_SECONDS` (default 600). A plugin's `streamChat` still withholds gated tools.
- Chat's composer is one rounded field with the send button inside it, body-size text that grows with the message up to a limit, and a quiet hint below (`ChatPage.tsx`).

## How to apply

- In the app's edited `apps/web/src/api/routes/chat.ts`, add the kit's three `/conversations/:id/approvals/:approvalId` routes (read, answer, `…/continue`) and their imports. <!-- applies: edited apps/web/src/api/routes/chat.ts; done: apps/web/src/api/routes/chat.ts approvals/:approvalId/continue -->
- In the app's edited `apps/web/src/ui/pages/chat/ChatPage.tsx`, take `continueAfter` from `useSendMessage` and pass it to the transcript's `cardContext` as `continueAfterApproval`. <!-- applies: edited apps/web/src/ui/pages/chat/ChatPage.tsx; done: apps/web/src/ui/pages/chat/ChatPage.tsx continueAfterApproval=\{continueAfter\} -->
- People see two changes in chat: the composer is one rounded field with the send button inside it and a short hint below, and a tool that needs approval shows a card with Approve and Cancel. <!-- applies: info -->
- `CHAT_APPROVAL_TTL_SECONDS` (optional, default 600) is how long a person has to answer an approval card; set it in `[vars]` of both tomls only to change it. <!-- applies: info -->

## Conflicts to expect

- `apps/web/src/api/routes/chat.ts` → three routes and their imports added at the end → keep the app's routes and add the kit's.
- `apps/web/src/ui/pages/chat/ChatPage.tsx` → `continueAfter` from `useSendMessage`, passed to `Transcript` and each `cardContext` → keep the app's page and add the wiring.

## Verify

- `pnpm test api packages/kit-agents/tests/api/chat-approvals.test.ts`
- In chat, ask for something a tool that needs approval does: a card with Approve and Cancel appears; Approve says what happened ("Approved: …") and the assistant replies by itself
