/**
 * The chat routes' conformance suite (`route:chat`, `@rocketflare/kit-contracts/routes/chat`). The turn
 * is answered by the app's own chat model, scripted by the host (`seed.chatReply`), so the stream
 * is the app's real one with no provider behind it.
 *
 * - C1 PROMISED: `listConversationsRoute` answers a page of the caller's conversations, which
 *   parses.
 * - C2 PROMISED: `createConversationRoute` answers 201 with the conversation, which parses; with no
 *   chat model, its declared 503 `ai_not_configured`.
 * - C3 PROMISED: `getConversationRoute` answers the conversation with its messages, which parses.
 * - C4 PROMISED: `sendMessageRoute` answers `text/event-stream`, every frame one `data:` event
 *   that parses, starting `RUN_STARTED` and ending on `RUN_FINISHED` with the reply's text in
 *   between; with no chat model, its declared 503 before the first frame.
 * - C5 PROMISED: `conversationStatsRoute` answers an admin the thread's stats, which parse, and
 *   `compactConversationRoute` 202 for a thread longer than the window; a member is refused both with their declared 403.
 * - C6 PROMISED: `deleteConversationRoute` answers 204.
 * - C7 PROMISED: every one of them refuses a request with no credentials.
 * - C8 PROMISED: `getChatApprovalRoute`, `answerChatApprovalRoute` and `continueChatApprovalRoute`
 *   answer an ask that is not the caller's (an unknown id, or one on another member's conversation)
 *   with their declared 404, and nothing runs.
 * - C9 PROMISED: the same three routes answer the caller's own ask: it reads as pending, a decline
 *   answers it `cancelled`, and continuing streams the assistant's turn to `RUN_FINISHED`. An app
 *   that did not mount them fails here, where C8's 404 could not tell.
 * - C10 PROMISED: `openChatContextRoute` answers a kind no unit registers with its declared 404, and
 *   `createConversationRoute` with it opens no ordinary thread instead. `sendPageChatMessageRoute` and
 *   `continuePageChatApprovalRoute` answer an ordinary thread of the caller's own with theirs, and no
 *   reply is written.
 * - C11 PROMISED: `stopChatReplyRoute` answers `ended` for a reply that is over; another member's
 *   conversation is its declared 404.
 */
import {
  answerChatApprovalRoute,
  compactConversationRoute,
  continueChatApprovalRoute,
  continuePageChatApprovalRoute,
  conversationStatsRoute,
  createConversationRoute,
  deleteConversationRoute,
  getChatApprovalRoute,
  getConversationRoute,
  listConversationsRoute,
  openChatContextRoute,
  sendMessageRoute,
  sendPageChatMessageRoute,
  stopChatReplyRoute,
} from '@rocketflare/kit-contracts/routes/chat'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  type Credentials,
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  expectStream,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
  required,
} from './host'

export const describeChatRoutes = conformance(
  'route:chat',
  (host: RouteHost) => `route:chat over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const create = async (as: Credentials) =>
      (
        (await expectAnswer(
          host,
          createConversationRoute,
          await callAs(host, createConversationRoute, as, { body: { title: 'Conformance' } })
        )) as { id: string }
      ).id
    const mine = once(async () => create((await org()).owner))

    it('C1 chat.conversations.list: a page parses', async () => {
      const { owner } = await org()
      await mine()
      await expectAnswer(
        host,
        listConversationsRoute,
        await callAs(host, listConversationsRoute, owner, { query: { page: 1, pageSize: 5 } })
      )
    })

    it('C2 chat.conversations.create: 201; no chat model is 503 ai_not_configured', async () => {
      const { owner } = await org()
      expect(await mine()).toBeTruthy()
      await expectRefusal(
        await callAs(host, createConversationRoute, owner, { body: {} }, { without: 'models' }),
        declared(createConversationRoute, 503, 'ai_not_configured')
      )
    })

    it('C3 chat.conversations.get: the thread parses', async () => {
      const { owner } = await org()
      await expectAnswer(
        host,
        getConversationRoute,
        await callAs(host, getConversationRoute, owner, { params: { id: await mine() } })
      )
    })

    it('C4 chat.conversations.messages.send: a stream to RUN_FINISHED; no model is 503', async () => {
      const { owner } = await org()
      const id = await mine()
      host.seed.chatReply('Conformance holds.')
      const events = await expectStream(
        host,
        sendMessageRoute,
        await callAs(host, sendMessageRoute, owner, { params: { id }, body: { content: 'Hi' } })
      )
      expect(events[0]?.type).toBe('RUN_STARTED')
      expect(events.at(-1)?.type).toBe('RUN_FINISHED')
      const text = events
        .filter(e => e.type === 'TEXT_MESSAGE_CONTENT')
        .map(e => e.delta)
        .join('')
      expect(text).toBe('Conformance holds.')
      await expectRefusal(
        await callAs(
          host,
          sendMessageRoute,
          owner,
          { params: { id }, body: { content: 'Hi' } },
          { without: 'models' }
        ),
        declared(sendMessageRoute, 503, 'ai_not_configured')
      )
    })

    it('C5 chat.conversations.stats/compact: an admin reads and compacts; a member 403', async () => {
      const o = await org()
      const { owner, member } = o
      const params = { id: await create(owner) }
      await host.seed.pastTheWindow(o, params.id)
      await expectAnswer(
        host,
        conversationStatsRoute,
        await callAs(host, conversationStatsRoute, owner, { params })
      )
      await expectAnswer(
        host,
        compactConversationRoute,
        await callAs(host, compactConversationRoute, owner, { params })
      )
      const theirs = { id: await create(member) }
      await expectRefusal(
        await callAs(host, conversationStatsRoute, member, { params: theirs }),
        declared(conversationStatsRoute, 403)
      )
      await expectRefusal(
        await callAs(host, compactConversationRoute, member, { params: theirs }),
        declared(compactConversationRoute, 403)
      )
    })

    it('C6 chat.conversations.delete: 204', async () => {
      const { owner } = await org()
      const id = await create(owner)
      await expectAnswer(
        host,
        deleteConversationRoute,
        await callAs(host, deleteConversationRoute, owner, { params: { id } })
      )
    })

    it('C8 chat.approvals: an ask that is not the caller’s is 404, to read, to answer and to continue', async () => {
      const { owner, member } = await org()
      for (const id of [await mine(), await create(member)]) {
        const params = { id, approvalId: NO_SUCH_ID }
        await expectRefusal(
          await callAs(host, getChatApprovalRoute, owner, { params }),
          declared(getChatApprovalRoute, 404)
        )
        await expectRefusal(
          await callAs(host, answerChatApprovalRoute, owner, {
            params,
            body: { status: 'resolved' },
          }),
          declared(answerChatApprovalRoute, 404)
        )
        await expectRefusal(
          await callAs(host, continueChatApprovalRoute, owner, { params }),
          declared(continueChatApprovalRoute, 404)
        )
      }
    })

    it('C9 chat.approvals: the caller reads, declines and continues their own ask', async () => {
      const o = await org()
      const id = await create(o.owner)
      const params = { id, approvalId: await required(host.seed.chatAsk, 'seed.chatAsk')(o, id) }
      const read = (await expectAnswer(
        host,
        getChatApprovalRoute,
        await callAs(host, getChatApprovalRoute, o.owner, { params })
      )) as { status: string }
      expect(read.status).toBe('pending')
      const answered = (await expectAnswer(
        host,
        answerChatApprovalRoute,
        await callAs(host, answerChatApprovalRoute, o.owner, {
          params,
          body: { status: 'cancelled' },
        })
      )) as { status: string }
      expect(answered.status).toBe('cancelled')
      host.seed.chatReply('Understood.')
      const events = await expectStream(
        host,
        continueChatApprovalRoute,
        await callAs(host, continueChatApprovalRoute, o.owner, { params })
      )
      expect(events.at(-1)?.type).toBe('RUN_FINISHED')
    })

    const nothing = { context: { kind: 'no-such-unit.thing', ref: { id: '1' } } }
    it('C10 chat.contexts.open: a kind nobody registers is 404, and never an ordinary chat', async () => {
      const { owner } = await org()
      await expectRefusal(
        await callAs(host, openChatContextRoute, owner, { body: nothing }),
        declared(openChatContextRoute, 404)
      )
      const created = await callAs(host, createConversationRoute, owner, { body: nothing })
      expect(created.status).toBe(404)
      const params = { id: await create(owner), approvalId: NO_SUCH_ID }
      await expectRefusal(
        await callAs(host, sendPageChatMessageRoute, owner, { params, body: { content: 'Hi' } }),
        declared(sendPageChatMessageRoute, 404)
      )
      await expectRefusal(
        await callAs(host, continuePageChatApprovalRoute, owner, { params }),
        declared(continuePageChatApprovalRoute, 404)
      )
    })

    it('C11 chat.conversations.stop: a finished reply has ended; another member’s thread is 404', async () => {
      const { owner, member } = await org()
      const body = { messageId: NO_SUCH_ID }
      const answered = (await expectAnswer(
        host,
        stopChatReplyRoute,
        await callAs(host, stopChatReplyRoute, owner, { params: { id: await mine() }, body })
      )) as { ended: boolean }
      expect(answered.ended).toBe(true)
      await expectRefusal(
        await callAs(host, stopChatReplyRoute, owner, {
          params: { id: await create(member) },
          body,
        }),
        declared(stopChatReplyRoute, 404)
      )
    })

    const unknown = () => ({ params: { id: NO_SUCH_ID } })
    itRequiresSignIn(host, openChatContextRoute, () => ({ body: nothing }))
    itRequiresSignIn(host, stopChatReplyRoute, () => ({
      ...unknown(),
      body: { messageId: NO_SUCH_ID },
    }))
    itRequiresSignIn(host, listConversationsRoute)
    itRequiresSignIn(host, createConversationRoute, () => ({ body: {} }))
    for (const route of [
      getConversationRoute,
      deleteConversationRoute,
      conversationStatsRoute,
      compactConversationRoute,
    ]) {
      itRequiresSignIn(host, route, unknown)
    }
    itRequiresSignIn(host, sendMessageRoute, () => ({ ...unknown(), body: { content: 'Hi' } }))
    itRequiresSignIn(host, sendPageChatMessageRoute, () => ({
      ...unknown(),
      body: { content: 'Hi' },
    }))
    const ask = () => ({ params: { id: NO_SUCH_ID, approvalId: NO_SUCH_ID } })
    itRequiresSignIn(host, getChatApprovalRoute, ask)
    itRequiresSignIn(host, answerChatApprovalRoute, () => ({
      ...ask(),
      body: { status: 'cancelled' },
    }))
    itRequiresSignIn(host, continueChatApprovalRoute, ask)
    itRequiresSignIn(host, continuePageChatApprovalRoute, ask)
  },
  { unit: KIT_UNIT_IDS.chat }
)
