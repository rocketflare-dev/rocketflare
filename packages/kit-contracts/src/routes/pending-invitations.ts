/**
 * The invitation routes the app's first page calls (`route:invitations`, with
 * `routes/invitations`): the shell's pending-invitations banner and Home's
 * invite form. Apart from the rest of the area so a bundle that starts with them keeps none of the
 * organisation's other invitation routes.
 */

import {
  invitationSchema,
  inviteMemberRequestSchemaFor,
  pendingInvitationsResponseSchema,
} from '../org/tenants'
import type { KitContractsSlice } from '../registry/contracts'
import { defineRoute } from './contract'

/** The app's role contracts: what a request may give. */
type Roles = KitContractsSlice<'roles'>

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
  body: ({ roles }: Roles) => inviteMemberRequestSchemaFor(roles.assignableRoleSchema),
  response: invitationSchema,
  status: [201],
  errors: [
    { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' },
    {
      status: 403,
      code: 'email_domain_not_allowed',
      when: 'the address is outside the domains ALLOWED_EMAIL_DOMAINS lists',
    },
  ],
})
