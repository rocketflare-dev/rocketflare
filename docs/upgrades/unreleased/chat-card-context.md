---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/plugins/plugin-slots#ChatCardProps
    change: compatible
  - row: kit-ui/./components/chat/UnitChatCards#UnitChatCardsProps
    change: compatible
  - row: kit-ui/./components/chat/ChatBubble#ChatBubbleProps
    change: compatible
---

## What changed

A unit's chat card is told where it sits, so a card that acts (confirm a proposal) can go read-only once the person has written again: `ChatCardProps` now carries `conversationId?` and `current?`.

- `ChatCardContext` (`conversationId?`, `current?`) in `@rocketflare/kit-ui/components/plugins/plugin-slots`, re-exported by `@rocketflare/kit-sdk/plugin-types`, `/ui-wiring` and `/ui-kit`; `ChatCardProps` extends it.
- `ChatBubble` takes `cardContext?` and `UnitChatCards` takes `context?`, handed to every card; a card's own `name` and `value` always win.
- The scaffold's chat page (`apps/web/src/ui/pages/chat/ChatPage.tsx`) hands each persisted turn `{ conversationId, current }`, `current` true only while no later user message follows and the row is not the optimistic one, and the streaming turn `{ conversationId, current: true }`.

## How to apply

- Take the kit's `ChatPage.tsx`; where the app edited it, add `cardContext={…}` to its two `ChatBubble`s as the kit's does (the persisted list maps with `(message, index, shown)`).
- An app that passed the context by editing `ChatBubble.tsx`, `UnitChatCards.tsx` or `plugin-slots.ts`: take the kit's files (`pnpm kit:upgrade --held <path> --resolved --reason "chat card context is the kit's"` if one was held); the prop names are `cardContext` and `context`, the type `ChatCardContext`.
- A card that acts: read `current` from its props and render read-only unless it is `true`.

## Conflicts to expect

`packages/kit-ui/src/components/chat/ChatBubble.tsx`, `UnitChatCards.tsx` and `components/plugins/plugin-slots.ts` in an app that added the same context: keep the kit's files.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/unit-chat-cards.test.tsx` passes.
- `pnpm gate` passes.
