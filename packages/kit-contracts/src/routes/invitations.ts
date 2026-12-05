/**
 * `/api/invitations` and `/api/invite` — invitations an organisation sends, and the public accept
 * flow keyed by the invitation's token (`route:invitations`). The two the app's first page calls
 * (the person's pending invitations, inviting one address) are `routes/pending-invitations`.
 */
import { sessionResponseSchema } from '../identity/auth'
import {
  bulkInviteRequestSchemaFor,
  bulkInviteResponseSchema,
  invitationDetailsSchema,
  invitationSchema,
} from '../org/tenants'
import { paginatedResponse, paginationQuerySchema } from '../pagination'
import type { KitContractsSlice } from '../registry/contracts'
import { defineRoute } from './contract'

/** The app's role contracts: what a request may give. */
type Roles = KitContractsSlice<'roles'>

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }
const NO_SUCH_INVITATION = {
  status: 404,
  code: 'not_found',
  when: 'the organisation has no invitation with the id',
}

/** `GET /api/invitations?page&pageSize`: the organisation's invitations, newest first. */
export const listInvitationsRoute = defineRoute({
  id: 'invitations.list',
  method: 'GET',
  path: '/api/invitations',
  query: paginationQuerySchema,
  response: paginatedResponse(invitationSchema),
})

/** `POST /api/invitations/bulk`: invite many; each address answered on its own. Admin+. */
export const bulkInviteRoute = defineRoute({
  id: 'invitations.bulk',
  method: 'POST',
  path: '/api/invitations/bulk',
  body: ({ roles }: Roles) => bulkInviteRequestSchemaFor(roles.assignableRoleSchema),
  response: bulkInviteResponseSchema,
  errors: [ADMIN_ONLY],
})

/** `POST /api/invitations/:id/resend`: send the email again, with a fresh expiry. Admin+. */
export const resendInvitationRoute = defineRoute({
  id: 'invitations.resend',
  method: 'POST',
  path: '/api/invitations/:id/resend',
  response: invitationSchema,
  errors: [
    ADMIN_ONLY,
    NO_SUCH_INVITATION,
    { status: 429, code: 'rate_limited', when: 'it was sent within the last few minutes' },
  ],
})

/** `DELETE /api/invitations/:id` → 204: revoke it. Admin+. */
export const revokeInvitationRoute = defineRoute({
  id: 'invitations.revoke',
  method: 'DELETE',
  path: '/api/invitations/:id',
  response: null,
  status: [204],
  errors: [ADMIN_ONLY, NO_SUCH_INVITATION],
})

/**
 * `GET /api/invite/:token`: what the public accept page may show for a token — signed in or not.
 * A token no invitation has is 404, which the page says in its own words.
 */
export const getInvitationDetailsRoute = defineRoute({
  id: 'invitations.details',
  method: 'GET',
  path: '/api/invite/:token',
  auth: 'public',
  response: invitationDetailsSchema,
  errors: [{ status: 404, code: 'not_found', when: 'no invitation has the token' }],
})

/** `POST /api/invite/:token/accept`: join the inviting organisation; the answer is the new session. */
export const acceptInvitationRoute = defineRoute({
  id: 'invitations.accept',
  method: 'POST',
  path: '/api/invite/:token/accept',
  auth: 'session',
  response: sessionResponseSchema,
  errors: [
    { status: 404, code: 'not_found', when: 'no invitation has the token' },
    {
      status: 403,
      code: 'email_domain_not_allowed',
      when: 'the invited address is outside the domains ALLOWED_EMAIL_DOMAINS lists',
    },
  ],
})
