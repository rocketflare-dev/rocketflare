/**
 * A chat about what a page shows, for a unit's or the app's own page: `ChatPanel`, about something a
 * unit registered on the server (`defineChatContext`, `@rocketflare/kit-sdk/ai`), and `useChatPanel`
 * for a page's own "Ask about this" button. It is light: the chat itself loads when it is first shown.
 */

/** The chat, filling the box it is given (`inline`), or a button with a side panel (`side`). */
export { ChatPanel, type ChatPanelProps } from '@rocketflare/kit-ui/components/chat/ChatPanel'
/** Where the chat stands: hold the page's own editing while it is `running` or `stopping`. */
export type { ChatState } from '@rocketflare/kit-ui/components/chat/ChatThread'
/** What `onToolFinished` and `onTurnFinished` are told. */
export type { ChatToolFinished, ChatTurnFinished } from '@rocketflare/kit-ui/hooks/useChat'
/** Open the side panel of a kind from the page's own button, with the person's message if there is one. */
export { type ChatPanelAsk, useChatPanel } from '@rocketflare/kit-ui/hooks/useChatPanel'
