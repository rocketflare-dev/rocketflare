---
breaking: false
migrations: ["card and card_state columns on chat_tool_approvals, both nullable"]
areas: [api, ui, shared, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./chat/schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#RunStreamingChatOptions
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#Tool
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

- `Tool.approvalCard(input)` returns a question, labelled rows, before and after values, warnings, how to undo it and the
  button's words. It may only read. The kit makes the card again on Approve, and runs nothing if it differs. Its limits:
  `APPROVAL_CARD_LIMITS` in `@rocketflare/kit-sdk/ai`
- A tool without one is asked about as before. Its card, and the line that says how an approved call went, now show a long
  hyphenated name (`spring-price-list-for-partners-2026`) that they used to hide as a possible key
- An agent run's ask is unchanged: it shows `approvalMessage` and the input

## How to apply

Nothing to do.

## Conflicts to expect

- `packages/kit-ui/src/components/chat/ApproveToolCallCard.tsx` → draws the tool's own card where there is one → take the
  kit's and re-make the app's edit.

## Verify

- `pnpm gate` passes.
