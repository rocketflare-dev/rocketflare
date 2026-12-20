/**
 * `/no-access` (invite-only): signed in, in no organisation, and sign-up is by invitation.
 * Any pending invitations for this email are surfaced so the reader can accept one right here.
 */
import { LockClosedIcon } from '@heroicons/react/24/outline'
import {
  AdminAreaLink,
  AuthCard,
  SignedInAs,
} from '@rocketflare/kit-ui/components/identity/AuthCard'
import { PendingInvitationsBanner } from '@rocketflare/kit-ui/components/shell/PendingInvitationsBanner'
import { useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { Navigate } from 'react-router'

export default function NoAccess() {
  const { user, tenant, tenants, logout, isGlobalAdmin } = useAuth()
  const words = useOrgWords()
  if (tenant) return <Navigate to="/" replace />
  if (tenants.length > 0) return <Navigate to="/select-tenant" replace />
  if (!user) return null

  return (
    <AuthCard footer={<SignedInAs email={user.email} onSignOut={() => logout()} />}>
      <div className="flex items-start gap-4">
        <span className="grid place-items-center w-11 h-11 shrink-0 rounded-full surface-inset">
          <LockClosedIcon className="w-5 h-5 text-muted" />
        </span>
        <div className="min-w-0">
          <h1 className="text-lg font-semibold mb-1">You're not in {words.anOrganisation} yet</h1>
          <p className="text-sm text-secondary">
            Access is by invitation. Ask an administrator of your {words.organisation} to invite{' '}
            <span className="font-medium text-base-content">{user.email}</span>; the invitation will
            appear here and in your inbox.
          </p>
        </div>
      </div>
      <PendingInvitationsBanner className="mt-5" />
      {isGlobalAdmin && <AdminAreaLink className="mt-5" />}
    </AuthCard>
  )
}
