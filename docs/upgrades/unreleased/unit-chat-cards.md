---
breaking: false
migrations: []
areas: [ai, ui, docs]
touches_surfaces: [feature-chat, example-sales]
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./chat/schema#messages
    change: compatible
  - row: kit-ai/./schema#messages
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-contracts/./ai/chat#Message
    change: compatible
  - row: kit-contracts/./ai/chat#ToolCallRecord
    change: compatible
  - row: kit-contracts/./ai/chat#conversationWithMessagesSchema
    change: compatible
  - row: kit-contracts/./routes/chat#getConversationRoute
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-sdk/./plugin-types#UiPlugin
    change: compatible
  - row: kit-sdk/./ui-wiring#UiPlugin
    change: compatible
  - row: kit-ui/./components/chat/ChatBubble#ChatBubbleProps
    change: compatible
  - row: kit-ui/./hooks/useChat#StreamingTurn
    change: compatible
  - row: kit-ui/./hooks/useChat#useConversation
    change: compatible
  - row: kit-ui/./kit-ui#KitUiUnit
    change: compatible
---

## What changed

A unit's tool puts cards in a chat answer (`Tool.cards`), streamed as `CUSTOM <unit id>.<name>`, kept on the message's tool call, and rendered by the component the unit registers in `UiPlugin.chatCards`; anything outside the unit's own namespace makes no card.

- `Tool.cards?(result, input)` (new, optional): a pure mapper of a call's result to `{ name: '<unit id>.<name>', value }[]`. A tool without it, and every existing chat, stream exactly as before.
- The kit chat sends each card after the call's `TOOL_CALL_RESULT` and the kit's own cards, and keeps it in `messages.tool_calls[].cards` (a new optional field of the jsonb record; no migration). A name outside the tool's unit, `kit.`, a value that is not JSON, a failed call, a mapper that throws and a tool of no unit make no card; each drop is a `chat card dropped:` warning.
- `UiPlugin.chatCards` (new, optional): `{ '<id>.<name>': lazy(...) }`, each handed `ChatCardProps { name, value }`. `createKitUi` stops at start on a registered name outside `<id>.` or in `kit.`. The chat renders a card only with its own unit's entry, in its own `Suspense` and error boundary; a name no unit registers renders nothing.
- `useChat`: `StreamingTurn.cards` collects every CUSTOM event whose name is not `kit.` and parses as a card name. `ChatBubble` takes `cards` and renders `UnitChatCards`. Nothing else in either changed.
- Contracts: `unitChatCardSchema`, `UnitChatCard`, `UNIT_CHAT_CARD_RE`, `unitChatCardProblem`, `unitChatCardsFromToolCalls` (`@rocketflare/kit-contracts/ai/chat`).
- The example: `example-sales`' leads tool makes an `example-sales.lead` card of one lead read by id.

## How to apply

- Take the kit's packages (sealed) and `apps/web/src/plugins/api/ui.ts`.
- `apps/web/src/ui/pages/chat/ChatPage.tsx` (scaffold): if the app changed it, add `cards={unitChatCardsFromToolCalls(message.toolCalls)}` to the persisted bubble and `cards={turn.cards}` to the streaming one, importing `unitChatCardsFromToolCalls` from `@rocketflare/kit-contracts/ai/chat`. Without it nothing breaks; units' cards just do not show.
- A copy that parsed a tool's `TOOL_CALL_RESULT` in the browser to draw its own card: move the parsing into the tool's `cards`, register the component in `chatCards`, and delete the browser parser.

## Conflicts to expect

- `apps/web/src/ui/pages/chat/ChatPage.tsx` → two props and one import added → keep the app's lines and add the kit's.
- `apps/web/src/plugins/api/ui.ts` → one type added to the SDK re-export list → take the kit's line.

## Verify

- `pnpm test config packages/kit-ai/tests/config/unit-chat-cards.test.ts` passes.
- `pnpm test ui packages/kit-ui/tests/ui/unit-chat-cards.test.tsx apps/web/tests/ui/chat-page.test.tsx` passes.
