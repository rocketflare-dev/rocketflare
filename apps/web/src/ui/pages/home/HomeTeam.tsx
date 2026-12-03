/**
 * Home's team area (core): the faces, how many people hold each role, and the invitations still
 * waiting. With nobody else here yet, the area IS the onboarding: an invite field, through the
 * same invitation mutation People uses. Admins get a way into People; everyone else sees who is
 * here.
 */
import { UserPlusIcon } from '@heroicons/react/24/outline'
import type { HomeTeam as Team } from '@rocketflare/kit-contracts/home'
import { inviteMemberRequestSchema, roleLabel } from '@rocketflare/kit-contracts/org/tenants'
import {
  AvatarStack,
  FieldError,
  SectionPanel,
  SectionPanelSkeleton,
} from '@rocketflare/kit-ui/components/shared'
import { timeAgo } from '@rocketflare/kit-ui/display/format'
import { useHomeSummary, useRefreshHome } from '@rocketflare/kit-ui/hooks/useHome'
import { useInviteMember } from '@rocketflare/kit-ui/hooks/usePendingInvitations'
import { usePermissions } from '@rocketflare/kit-ui/hooks/usePermissions'
import { useRoleLabel } from '@rocketflare/kit-ui/hooks/useRoleLabel'
import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { settingsTabPath } from '../settings/tabs'

/**
 * "1 owner · 2 admins · 9 members" — only the roles somebody holds, in the server's order (the
 * kit's three, then each role the app added that counts as a member), each in the app's words.
 */
export function roleCounts(
  roles: Team['roles'],
  label: (role: string) => string = roleLabel
): string {
  return Object.entries(roles)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => {
      const word = label(r).toLowerCase()
      return `${n} ${n === 1 ? word : `${word}s`}`
    })
    .join(' · ')
}

/**
 * "8 people · 1 owner · 2 admins · 5 members · 1 support visitor". People lists a support
 * membership as a row, so it is named here rather than silently left out of the count.
 */
export function teamDescription(
  team: Pick<Team, 'total' | 'roles' | 'support'>,
  label: (role: string) => string = roleLabel
): string {
  const people = team.total === 1 ? '1 person' : `${team.total} people`
  const support =
    team.support > 0
      ? ` · ${team.support} support ${team.support === 1 ? 'visitor' : 'visitors'}`
      : ''
  return `${people} · ${roleCounts(team.roles, label)}${support}`
}

export function HomeTeam() {
  const { data, isLoading } = useHomeSummary()
  const { can } = usePermissions()
  const label = useRoleLabel()
  if (isLoading) return <SectionPanelSkeleton rows={2} />
  const team = data?.team
  if (!team) return null
  const canManage = can('manage', 'TenantMember')
  const canInvite = can('create', 'Invitation')
  const invitations = team.invitations
  const alone = team.total <= 1 && (invitations?.total ?? 0) === 0

  return (
    <SectionPanel title="Team" description={teamDescription(team, label)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AvatarStack
          people={team.members.map(m => ({ id: m.userId, name: m.name, avatarUrl: m.avatarUrl }))}
          total={team.total}
        />
        {canManage && (
          <Link to={settingsTabPath('people')} className="link text-sm">
            Manage people
          </Link>
        )}
      </div>

      {invitations && invitations.total > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium">
            {invitations.total === 1
              ? '1 invitation waiting'
              : `${invitations.total} invitations waiting`}
          </p>
          <ul className="mt-1.5 space-y-1 text-sm">
            {invitations.recent.map(inv => (
              <li key={inv.id} className="flex items-baseline justify-between gap-3">
                <span className="truncate text-secondary">{inv.email}</span>
                <span className="text-xs text-muted whitespace-nowrap">
                  sent {timeAgo(inv.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {alone && canInvite && (
        <div className="mt-4">
          <p className="text-sm text-secondary mb-2">
            It is just you so far. Invite the people you work with.
          </p>
          <InviteField />
        </div>
      )}
    </SectionPanel>
  )
}

/** One email, one button — People has the rest (roles, many at once). */
export function InviteField() {
  const invite = useInviteMember()
  const refreshHome = useRefreshHome()
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | undefined>()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = inviteMemberRequestSchema.safeParse({ email })
    if (!parsed.success) return setError('Enter an email address')
    setError(undefined)
    invite.mutate(parsed.data, {
      onSuccess: () => {
        setEmail('')
        refreshHome()
      },
    })
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="home-invite-email">
          Email address to invite
        </label>
        <input
          id="home-invite-email"
          type="email"
          className="input input-sm flex-1 min-w-0"
          placeholder="name@company.com"
          value={email}
          onChange={e => setEmail(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'home-invite-error' : undefined}
          disabled={invite.isPending}
        />
        <button
          type="submit"
          className="btn btn-sm btn-primary gap-1.5"
          disabled={invite.isPending}
        >
          <UserPlusIcon className="w-4 h-4" />
          Invite
        </button>
      </div>
      <FieldError id="home-invite-error" message={error} />
    </form>
  )
}
