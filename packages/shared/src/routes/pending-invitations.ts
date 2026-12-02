/**
 * The invitation routes the app's first page calls (`route:invitations`, with
 * `routes/invitations`): the shell's pending-invitations banner and Home's
 * invite form. Apart from the rest of the area so a bundle that starts with them keeps none of the
 * organisation's other invitation routes.
 */
import {
  invitationSchema,
  inviteMemberRequestSchema,
  pendingInvitationsResponseSchema,
} from '../tenants'
import { defineRoute } from './contract'

/** `GET /api/invitations/pending`: the signed-in person's own invitations, across organisations. */
export const listPendingInvitationsRoute = defineRoute({
  id: 'invitations.pending',
  method: 'GET',
  path: '/api/invitations/pending',
  response: pendingInvitationsResponseSchema,
})

/** `POST /api/invitations` → 201: invite one address with a role. Admin+. */
export const inviteMemberRoute = defineRoute({
  id: 'invitations.create',
  method: 'POST',
  path: '/api/invitations',
  body: inviteMemberRequestSchema,
  response: invitationSchema,
  status: [201],
  errors: [{ status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }],
})
