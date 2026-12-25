---
breaking: false
migrations: ["card and card_state columns on chat_tool_approvals, both nullable"]
areas: [api, ui, shared, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./interrupts/chat-approvals#AnswerChatApprovalDeps
    change: compatible
  - row: kit-ai/./chat/schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#RunStreamingChatOptions
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#Tool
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
  - row: kit-sdk/./ai#Tool
    change: compatible
---

## What changed

A tool that asks before it runs can write the card the person approves in chat, worked out on the server.

- `Tool.approvalCard(input, call)` returns a question, labelled rows, before and after values, warnings, how to undo it and the
  button's words. It may only read. The kit makes the card again on Approve; if it differs, nothing runs and the ask is
  over. Its limits: `APPROVAL_CARD_LIMITS` in `@rocketflare/kit-sdk/ai`
- Approving an ask that has a card must send back the `cardDigest` read with it, or it is 409 `approval_unavailable`
  (`card_not_shown`). The kit's card sends it. A tab opened before the upgrade is told to reload. Declining needs none
- The handler of such a call is told the state the person approved, as `call.approvedState`. Compare it, with
  `sameApprovalState` from `@rocketflare/kit-sdk/ai`, under the lock the change is made with
- An approved call goes on to its end, and its outcome is kept, when its person reloads or closes the page: a disconnect
  could stop it half way. A Worker allows it 30 seconds from then (`waitUntil`); a longer one belongs in a job or an
  agent run. While the client waits there is no such limit, as before
- One reply may make 10 calls that need approval, with or without a card. The model is told the rest did not run
- A tool without one is asked about as before. Its card, and the line that says how an approved call went, now show a long
  hyphenated name (`spring-price-list-for-partners-2026`) that they used to hide as a possible key. A passphrase made of
  words and hyphens reads the same, so it shows too, unless its field's name says it is a secret
- An agent run's ask is unchanged: it shows `approvalMessage` and the input

## How to apply

- An app with its own `ApproveToolCallCard`, or its own client of
  `POST /api/chat/conversations/:id/approvals/:approvalId`: draw `card` where there is one, and send
  `{ status: 'resolved', cardDigest }`. Never send the digest without drawing the card
- An app that changed `apps/web/src/api/routes/chat.ts`: its approve route must pass `answerChatApproval` the route's
  `defer`, and `signal` from `c.req.raw`, as the kit's does. Without `defer` it works as before, disconnects included
- An app whose approve route passes `chatToolsFor` a person it resolved itself (the fifth argument) skips the kit's
  second look at them, after the card is made. Leave the argument out, as the kit's route does
- A card that names something people typed puts the name through `isolateName` (`@rocketflare/kit-sdk/ai`) in its
  title, labels, warnings and `undo`, and its amounts in `before` and `after`
- Give a tool its `approvalCard` in a deploy after this one. While both versions of the Worker answer during a rolling
  deploy, the old one approves such a call without the card, as it does today

## Conflicts to expect

- `packages/kit-ui/src/components/chat/ApproveToolCallCard.tsx` → draws the tool's own card where there is one → take the
  kit's and re-make the app's edit.

## Verify

- `pnpm gate` passes.
