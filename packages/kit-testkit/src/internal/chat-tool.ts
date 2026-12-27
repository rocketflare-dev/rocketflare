/**
 * One tool asked for in chat and, when it needs approval, answered: what a person does, through the real
 * app. An approval names the card that was shown (`cardDigest`), and one that does not is a 409 whatever
 * the tool would have done, so a test that answers by hand can take that for the refusal it wanted.
 */
import type { KitAguiEvent } from '@rocketflare/kit-contracts/ai/agui'
import {
  CHAT_APPROVAL_CARD,
  type ChatApproval,
  chatApprovalCardValueSchema,
  chatApprovalSchema,
  conversationSchema,
} from '@rocketflare/kit-contracts/ai/chat'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { aguiFrames, customEvents, type PlatformChatCall, scriptPlatformChat } from '../fixtures/ai'
import { json, request } from '../fixtures/request'

export interface CallToolInChatOptions {
  readonly env: TestEnv
  /** Who asks: `sessionCookieHeader(await createTestSession(db, user.id, tenant.id))`. */
  readonly headers: Record<string, string>
  /** The tool as the model is offered it (`acme_create_item`). */
  readonly tool: string
  readonly input: unknown
}

export interface ToolCalledInChat {
  readonly conversationId: string
  /** What the model read of the call: its result, or that it waits for an approval. */
  readonly text: string
  readonly frames: KitAguiEvent[]
  /** What the model was sent; `modelCalls[0].tools` is what it was offered. */
  readonly modelCalls: PlatformChatCall[]
  /** The ask as its card reads it, `card` the tool's own; null when nobody was asked. */
  readonly asked: ChatApproval | null
  /** Approve what was shown, or cancel it, as the card does. */
  answer(status: 'resolved' | 'cancelled'): Promise<Response>
}

/**
 * Say one thing in a new conversation to a model that calls `tool` once with `input`. Nothing has run while
 * `asked` is there: change what the card was made from before `answer('resolved')` and the 409 is about that.
 */
export async function callToolInChat(options: CallToolInChatOptions): Promise<ToolCalledInChat> {
  const { env, headers, tool, input } = options
  const post = (path: string, body: unknown) =>
    request(path, { method: 'POST', headers }, { env, json: body })
  const ok = async (res: Response) => {
    if (!res.ok) throw new Error(`callToolInChat: ${res.status} ${await res.text()}`)
    return res
  }
  const made = await ok(await post('/api/chat/conversations', {}))
  const conversationId = conversationSchema.parse(await json(made)).id
  const at = `/api/chat/conversations/${conversationId}`
  const modelCalls = scriptPlatformChat(env as { AI?: unknown }, [
    { toolCalls: [{ id: `call_${conversationId}`, name: tool, input }] },
    { text: 'Done.' },
  ])
  const frames = await aguiFrames(await ok(await post(`${at}/messages`, { content: 'Do it' })))
  const result = frames.find(f => f.type === 'TOOL_CALL_RESULT') as { content: string } | undefined
  const card = customEvents(frames).find(e => e.name.endsWith(`.${CHAT_APPROVAL_CARD}`))
  const ask = card && `${at}/approvals/${chatApprovalCardValueSchema.parse(card.value).approvalId}`
  const asked = ask
    ? chatApprovalSchema.parse(await json(await ok(await request(ask, { headers }, { env }))))
    : null
  return {
    conversationId,
    text: result?.content ?? '',
    frames,
    modelCalls,
    asked,
    answer: status => {
      if (!ask) throw new Error(`callToolInChat: nobody was asked about ${tool}`)
      const cardDigest = status === 'resolved' ? asked?.cardDigest : null
      return post(ask, { status, ...(cardDigest && { cardDigest }) })
    },
  }
}
