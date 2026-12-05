/**
 * The invitations routes' conformance suite (`route:invitations`,
 * `@rocketflare/kit-contracts/routes/invitations`).
 *
 * - I1 PROMISED: `listInvitationsRoute` answers a page that parses.
 * - I2 PROMISED: `inviteMemberRoute` answers 201 with the invitation; a member gets its 403.
 * - I3 PROMISED: `bulkInviteRoute` answers each address; a member gets its 403.
 * - I4 PROMISED: `resendInvitationRoute` answers the invitation; sent again at once is its 429; an
 *   unknown id is its 404; a member gets its 403.
 * - I5 PROMISED: `revokeInvitationRoute` answers 204; an unknown id is its 404; a member its 403.
 * - I6 PROMISED: `listPendingInvitationsRoute` answers the invitee their own invitations.
 * - I7 PROMISED: `getInvitationDetailsRoute` is public and parses; an unknown token is its 404.
 * - I8 PROMISED: `acceptInvitationRoute` answers the invitee's new session; an unknown token is its
 *   404.
 * - I9 PROMISED: every route but the public one refuses a request with no credentials.
 */
import {
  acceptInvitationRoute,
  bulkInviteRoute,
  getInvitationDetailsRoute,
  listInvitationsRoute,
  resendInvitationRoute,
  revokeInvitationRoute,
} from '@rocketflare/kit-contracts/routes/invitations'
import {
  inviteMemberRoute,
  listPendingInvitationsRoute,
} from '@rocketflare/kit-contracts/routes/pending-invitations'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
  required,
} from './host'

const NO_SUCH_TOKEN = 'no-such-invitation-token-0123456789abcdef'
const address = () => `invitee-${crypto.randomUUID().slice(0, 8)}@example.test`

export const describeInvitationsRoutes = conformance(
  'route:invitations',
  (host: RouteHost) => `route:invitations over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const invitation = async () => required(host.seed.invitation, 'seed.invitation')(await org())

    it('I1 invitations.list: a page parses', async () => {
      const res = await callAs(host, listInvitationsRoute, (await org()).owner, {
        query: { page: 1 },
      })
      await expectAnswer(host, listInvitationsRoute, res)
    })

    it('I2 invitations.create: 201 with the invitation; a member is 403', async () => {
      const { owner, member } = await org()
      const body = { email: address(), role: 'member' as const }
      const res = await callAs(host, inviteMemberRoute, owner, { body })
      expect(await expectAnswer(host, inviteMemberRoute, res)).toMatchObject({ email: body.email })
      await expectRefusal(
        await callAs(host, inviteMemberRoute, member, { body: { ...body, email: address() } }),
        declared(inviteMemberRoute, 403)
      )
    })

    it('I3 invitations.bulk: each address answered; a member is 403', async () => {
      const { owner, member } = await org()
      const body = { emails: [address(), address()], role: 'member' as const }
      const res = await callAs(host, bulkInviteRoute, owner, { body })
      const answer = (await expectAnswer(host, bulkInviteRoute, res)) as { results: unknown[] }
      expect(answer.results).toHaveLength(2)
      await expectRefusal(
        await callAs(host, bulkInviteRoute, member, { body }),
        declared(bulkInviteRoute, 403)
      )
    })

    it('I4 invitations.resend: the invitation; again at once 429; unknown 404; member 403', async () => {
      const { owner, member } = await org()
      const { id } = await invitation()
      await expectAnswer(
        host,
        resendInvitationRoute,
        await callAs(host, resendInvitationRoute, owner, { params: { id } })
      )
      await expectRefusal(
        await callAs(host, resendInvitationRoute, owner, { params: { id } }),
        declared(resendInvitationRoute, 429)
      )
      await expectRefusal(
        await callAs(host, resendInvitationRoute, owner, { params: { id: NO_SUCH_ID } }),
        declared(resendInvitationRoute, 404)
      )
      await expectRefusal(
        await callAs(host, resendInvitationRoute, member, { params: { id } }),
        declared(resendInvitationRoute, 403)
      )
    })

    it('I5 invitations.revoke: 204; unknown is 404; a member is 403', async () => {
      const { owner, member } = await org()
      const { id } = await invitation()
      await expectRefusal(
        await callAs(host, revokeInvitationRoute, member, { params: { id } }),
        declared(revokeInvitationRoute, 403)
      )
      await expectRefusal(
        await callAs(host, revokeInvitationRoute, owner, { params: { id: NO_SUCH_ID } }),
        declared(revokeInvitationRoute, 404)
      )
      await expectAnswer(
        host,
        revokeInvitationRoute,
        await callAs(host, revokeInvitationRoute, owner, { params: { id } })
      )
    })

    it('I6 invitations.pending: the invitee’s own invitations parse', async () => {
      const { id, invitee } = await invitation()
      const res = await callAs(host, listPendingInvitationsRoute, invitee)
      const answer = (await expectAnswer(host, listPendingInvitationsRoute, res)) as {
        items: { id: string }[]
      }
      expect(answer.items.map(i => i.id)).toContain(id)
    })

    it('I7 invitations.details: public, parses; an unknown token is 404', async () => {
      expect(getInvitationDetailsRoute.auth).toBe('public')
      const { token } = await invitation()
      await expectAnswer(
        host,
        getInvitationDetailsRoute,
        await callAs(host, getInvitationDetailsRoute, undefined, { params: { token } })
      )
      await expectRefusal(
        await callAs(host, getInvitationDetailsRoute, undefined, {
          params: { token: NO_SUCH_TOKEN },
        }),
        declared(getInvitationDetailsRoute, 404)
      )
    })

    it('I8 invitations.accept: the new session; an unknown token is 404', async () => {
      const o = await org()
      const { token, invitee } = await invitation()
      await expectRefusal(
        await callAs(host, acceptInvitationRoute, invitee, { params: { token: NO_SUCH_TOKEN } }),
        declared(acceptInvitationRoute, 404)
      )
      const res = await callAs(host, acceptInvitationRoute, invitee, { params: { token } })
      const session = (await expectAnswer(host, acceptInvitationRoute, res)) as {
        tenant: { id: string } | null
      }
      expect(session.tenant?.id).toBe(o.id)
    })

    const one = () => ({ params: { id: NO_SUCH_ID } })
    itRequiresSignIn(host, listInvitationsRoute)
    itRequiresSignIn(host, inviteMemberRoute, () => ({
      body: { email: address(), role: 'member' },
    }))
    itRequiresSignIn(host, bulkInviteRoute, () => ({
      body: { emails: [address()], role: 'member' },
    }))
    itRequiresSignIn(host, resendInvitationRoute, one)
    itRequiresSignIn(host, revokeInvitationRoute, one)
    itRequiresSignIn(host, listPendingInvitationsRoute)
    itRequiresSignIn(host, acceptInvitationRoute, () => ({ params: { token: NO_SUCH_TOKEN } }))
  },
  { unit: KIT_UNIT_IDS.core }
)
