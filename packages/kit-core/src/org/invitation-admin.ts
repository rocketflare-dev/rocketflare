/**
 * Invitations as a person administers them — everything `routes/invitations.ts` answers. Each
 * tenant entry point asserts its own CASL action from the `auth.ability` it is handed, before any
 * query: `read Invitation` (every member) for the pending list, `manage Invitation` (admin+) for
 * create, bulk, resend and revoke. A raw path id is checked with `requireUuid` AFTER the ability,
 * so the 403 comes before the 404, and every query names the auth context's tenant. Who may issue
 * which role (`owner` only by an owner) stays in `invitations.ts`, which these call.
 *
 * {@link listMyPendingInvitations} is about the person, not a tenant: it is a signed-in session
 * only (403 `insufficient_scope` for an API key) and reads the invitations addressed to the
 * caller's own email, never one the request names.
 *
 * Effects arrive as arguments: `jobs` for the email, `defer` for the activity row (recorded after
 * the write, never inline), `realtime` for the `invitation.changed` nudge.
 */

import type { Invitation, TenantRole } from '@rocketflare/kit-contracts/org/tenants'
import type { PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import { recordActivityAs } from '../activity/activity'
import type { CoreConfig } from '../config'
import type { KitDatabase } from '../db/client'
import type { Defer } from '../http/route-helpers'
import type { AuthContext } from '../http/types'
import { assertAccountSession } from '../identity/api-keys/internal/api-key-session'
import type { ValidatedJobs } from '../jobs/internal/producer'
import type { Logger } from '../observability/logger'
import { assertCan, requireUuid } from '../permissions/internal/assert-can'
import type { Realtime } from '../realtime/internal/realtime'
import {
  type BulkInviteOutcome,
  bulkInvite,
  createInvitation,
  listInvitations,
  listPendingForEmail,
  resendInvitation,
  revokeInvitation,
} from './invitations'

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface InvitationAdminScope {
  db: KitDatabase
  tenantId: string
  /**
   * Its `ability` (asserted), the issuer's standing (`isGlobalAdmin`, `tenantUser`, `domainRoles`:
   * only an owner issues `owner`) and `user` — the inviter named in the email and the activity row.
   */
  auth: Pick<
    AuthContext,
    'ability' | 'user' | 'isGlobalAdmin' | 'tenantUser' | 'domainRoles' | 'actor'
  >
}

/** A write: config and the queue for the email, `defer` for the activity row. */
export interface InvitationWriteDeps extends InvitationAdminScope {
  cfg: CoreConfig
  logger: Pick<Logger, 'info' | 'warn' | 'error'>
  /** The platform's queue (`null` without one): the invitation email is an `email.send` job. */
  jobs: ValidatedJobs | null
  defer: Defer
}

/** The tenant's pending invitations, newest first, one page of them (`GET /`). */
export async function listInvitationsAs(
  scope: InvitationAdminScope,
  query: PaginationQuery
): Promise<{ items: Invitation[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Invitation')
  return listInvitations(db, tenantId, query)
}

/**
 * Invitations addressed to the CALLER's email across every tenant (`GET /pending`) — the
 * login-prologue banner. A session only: an API key is 403 `insufficient_scope`.
 */
export async function listMyPendingInvitations(scope: {
  db: KitDatabase
  auth: Pick<AuthContext, 'session' | 'user'>
}): Promise<{ items: Invitation[]; total: number }> {
  const { db, auth } = scope
  assertAccountSession(auth)
  const items = await listPendingForEmail(db, auth.user.email)
  return { items, total: items.length }
}

/** Invite one address (`POST /`): the row, the email job, the nudge, then a `member.invited` row. */
export async function inviteMemberAs(
  deps: InvitationWriteDeps & { realtime: Realtime },
  input: { email: string; role: TenantRole }
): Promise<Invitation> {
  const { db, cfg, logger, jobs, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Invitation')
  const { email, role } = input
  const { invitation } = await createInvitation(db, cfg, logger, jobs, {
    tenantId,
    email,
    role,
    inviter: auth.user,
    actor: auth,
    realtime,
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'member.invited',
        subjectType: 'Invitation',
        subjectId: invitation.id,
        metadata: { email, role },
      },
      auth.actor
    )
  )
  return invitation
}

/**
 * Invite several addresses at one role (`POST /bulk`): one outcome per address, in order, and ONE
 * `member.bulk_invited` row counting those invited.
 */
export async function bulkInviteAs(
  deps: InvitationWriteDeps,
  input: { emails: string[]; role: TenantRole }
): Promise<BulkInviteOutcome[]> {
  const { db, cfg, logger, jobs, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'Invitation')
  const { emails, role } = input
  const results = await bulkInvite(db, cfg, logger, jobs, {
    tenantId,
    emails,
    role,
    inviter: auth.user,
    actor: auth,
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'member.bulk_invited',
        subjectType: 'Invitation',
        metadata: {
          invited: results.filter(r => r.status === 'invited').length,
          total: emails.length,
          role,
        },
      },
      auth.actor
    )
  )
  return results
}

/** Re-send a pending invitation of this tenant (`POST /:id/resend`): a new token, a new email. */
export async function resendInvitationAs(
  deps: InvitationWriteDeps,
  invitationId: string | undefined
): Promise<Invitation> {
  const { db, cfg, logger, jobs, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'Invitation')
  const id = requireUuid(invitationId, 'id')
  const invitation = await resendInvitation(db, cfg, logger, jobs, {
    tenantId,
    id,
    inviter: auth.user,
    actor: auth,
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'invitation.resent',
        subjectType: 'Invitation',
        subjectId: id,
      },
      auth.actor
    )
  )
  return invitation
}

/** Revoke one of this tenant's invitations (`DELETE /:id`); another tenant's id is the absent 404. */
export async function revokeInvitationAs(
  deps: InvitationAdminScope & { defer: Defer; realtime: Realtime },
  invitationId: string | undefined
): Promise<void> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Invitation')
  const id = requireUuid(invitationId, 'id')
  await revokeInvitation(db, tenantId, id, realtime)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'invitation.revoked',
        subjectType: 'Invitation',
        subjectId: id,
      },
      auth.actor
    )
  )
}
