---
breaking: false
migrations: ["chat_runs table with row-level security; context_kind, context_ref, context_key and context_hint columns on conversations and stop_reason on messages, all nullable"]
areas: [api, ui, shared, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./chat/chat-turn#prepareChatTurn
    change: compatible
  - row: kit-ai/./chat/conversations#createConversationAs
    change: compatible
  - row: kit-ai/./chat/schema#conversations
    change: compatible
  - row: kit-ai/./chat/schema#messages
    change: compatible
  - row: kit-ai/./knowledge/tools#ToolSourceUnit
    change: compatible
  - row: kit-ai/./knowledge/tools#toolsFor
    change: compatible
  - row: kit-ai/./schema#conversations
    change: compatible
  - row: kit-ai/./schema#messages
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#runStreamingChat
    change: compatible
  - row: kit-contracts/./ai/agui#KIT_CUSTOM_EVENTS
    change: compatible
  - row: kit-contracts/./ai/agui#kitCustomPayloadSchema
    change: compatible
  - row: kit-contracts/./ai/chat#Message
    change: compatible
  - row: kit-contracts/./ai/chat#conversationSchema
    change: compatible
  - row: kit-contracts/./ai/chat#conversationWithMessagesSchema
    change: compatible
  - row: kit-contracts/./ai/chat#createConversationRequestSchema
    change: compatible
  - row: kit-contracts/./ai/chat#sendMessageRequestSchema
    change: compatible
  - row: kit-contracts/./routes/chat#createConversationRoute
    change: compatible
  - row: kit-contracts/./routes/chat#getConversationRoute
    change: compatible
  - row: kit-contracts/./routes/chat#listConversationsRoute
    change: compatible
  - row: kit-contracts/./routes/chat#sendMessageRoute
    change: compatible
  - row: kit-sdk/./plugin-types#ChatCardContext
    change: compatible
  - row: kit-sdk/./ui-kit#ChatCardContext
    change: compatible
  - row: kit-sdk/./ui-wiring#ChatCardContext
    change: compatible
  - row: kit-ui/./components/chat/ChatBubble#ChatBubbleProps
    change: compatible
  - row: kit-ui/./components/plugins/plugin-slots#ChatCardContext
    change: compatible
  - row: kit-ui/./hooks/useChat#useConversation
    change: compatible
  - row: kit-ui/./hooks/useChat#useConversations
    change: compatible
  - row: kit-ui/./hooks/useChat#useCreateConversation
    change: compatible
  - row: kit-ui/./hooks/useChat#useSendMessage
    change: compatible
  - row: kit-ui/./streams/aguiStream#ChatTurnResult
    change: compatible
  - row: kit-ui/./streams/aguiStream#runChatTurn
    change: compatible
---

## What changed

A page can carry a chat about what it shows, with the tools its author picked.

- A domain or a plugin registers a chat context (`chatContexts`, `defineChatContext` from `@rocketflare/kit-sdk/ai`):
  a small reference to the record, a function that reads it as the person before every message, and optionally its tools
  (a list or `'all'`), `readOnly` and up to 20 model turns. A page renders `ChatPanel` from
  `@rocketflare/kit-sdk/ui-chat`, in a box of its own or at the side of the window. How:
  `.claude/rules/kit/tools.md`, "A chat on a page". No kit page has one yet; the example lead page does
- It is the kit's own chat: stored threads, approval cards, rights, limits and budgets. A thread keeps the record it was
  started on. Chat lists it under its kind, with that page's tools and not the rest
- A tool's handler and its `approvalCard(input, call)` are told which record the chat is about, as `call.context`
- **Stop ends the reply on the server.** It used to close the connection. What the reply had written is now kept
- A reply that used all its model turns says so and offers Continue
- `ChatPage.tsx` is now thin: the thread and its box are kit-ui's `ChatThread`
- A tool list that `pnpm plugin check` and the gate read now covers chat contexts: a name no installed unit has fails

## How to apply

- An app that changed `apps/web/src/api/routes/chat.ts`: `answerChatApproval`'s `buildTools` is handed the conversation
  and must pass it to `chatToolsFor`, as the kit's route does. Without it, approving in a chat on a page checks the call
  against all of the person's tools <!-- applies: edited apps/web/src/api/routes/chat.ts -->
- Register a first chat context in a deploy after this one. While both versions of the Worker answer during a rolling
  deploy, the old one treats such a thread as ordinary chat, with ordinary chat's tools

## Conflicts to expect

- `apps/web/src/ui/pages/chat/ChatPage.tsx` → the messages, the box and the approval cards moved to kit-ui's
  `components/chat/ChatThread.tsx` → take the kit's; re-make an edit to the list or the page here, and one to a message or
  the box in the package file.
- `apps/web/src/api/routes/chat.ts` → two routes added (`/contexts/open`, `/conversations/:id/stop`), `hint` and
  `buildTools(conversation)` → take the kit's and re-make the app's edit.

## Verify

- `pnpm gate` passes.
- In Chat, a long reply stopped half way is still there after a reload.
