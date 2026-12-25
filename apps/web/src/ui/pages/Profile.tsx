/**
 * Your account: name/avatar (`updateProfileRequestSchema` → `PATCH /api/me`), an avatar
 * upload (the `avatars` target of `/api/uploads` — type/size checked client-side first) and the
 * sign-in methods linked to it. Connecting a provider is a full-page OAuth round trip in LINK
 * mode (`?link=1&returnUrl=/profile`, so the identity attaches to THIS user instead of signing
 * in as whoever it matches); disconnecting is refused when it would leave no way to sign in. Then
 * signing out everywhere, for a lost device.
 */

import { LinkIcon } from '@heroicons/react/24/outline'
import { updateProfileRequestSchema } from '@rocketflare/kit-contracts/identity/user-settings'
import {
  PROVIDER_ICONS,
  providerLabel,
} from '@rocketflare/kit-ui/components/identity/ProviderIcons'
import { McpConnectionsTable } from '@rocketflare/kit-ui/components/mcp/McpConnectionsTable'
import {
  ConfirmModal,
  FieldError,
  fieldErrorFor,
  PageHeader,
  SectionPanel,
  SkeletonRows,
} from '@rocketflare/kit-ui/components/shared'
import { formatDate, initials } from '@rocketflare/kit-ui/display/format'
import { useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import { useAuthMethods } from '@rocketflare/kit-ui/hooks/useAuthMethods'
import { useMyGroups } from '@rocketflare/kit-ui/hooks/useGroups'
import { useMyMcpConnections, useRevokeMcpConnection } from '@rocketflare/kit-ui/hooks/useMcp'
import { useFeature } from '@rocketflare/kit-ui/hooks/usePermissions'
import {
  AVATAR_ACCEPT,
  useLinkedProviders,
  useMe,
  useSignOutEverywhere,
  useUnlinkProvider,
  useUpdateProfile,
  useUploadAvatar,
  validateAvatarFile,
} from '@rocketflare/kit-ui/hooks/useProfile'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { hardNavigate } from '@rocketflare/kit-ui/navigation/navigation'
import { useEffect, useRef, useState } from 'react'

export default function Profile() {
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader
        title="Your account"
        description="How you appear to others, and how you sign in."
      />
      <ProfileForm />
      <YourGroups />
      <SignInMethods />
      <ConnectedApps />
      <SignOutEverywhere />
    </div>
  )
}

/**
 * Read-only: group membership is administered under Settings → Groups, but a person should
 * be able to see what they are in without asking — it is what decides which documents and
 * dashboards they can open. The panel hides itself when they are in none, so an organisation that
 * does not use groups never sees it.
 */
function YourGroups() {
  const { data, isLoading } = useMyGroups()
  const groups = data?.items ?? []
  if (isLoading || groups.length === 0) return null
  return (
    <SectionPanel
      title="Your groups"
      description="What you are in decides which restricted documents and dashboards you can open."
    >
      <ul className="flex flex-wrap gap-2">
        {groups.map(group => (
          <li key={group.id} className="badge badge-lg badge-ghost">
            <span className="text-muted mr-1">{group.typeName}:</span>
            {group.name}
          </li>
        ))}
      </ul>
    </SectionPanel>
  )
}

function ProfileForm() {
  const { user: sessionUser } = useAuth()
  const { data } = useMe()
  const user = data ?? sessionUser
  const update = useUpdateProfile()
  const [name, setName] = useState('')
  const [avatarUrl, setAvatarUrl] = useState('')
  const [issues, setIssues] = useState<{ path: PropertyKey[]; message: string }[]>()

  useEffect(() => {
    if (user) {
      setName(user.name)
      setAvatarUrl(user.avatarUrl ?? '')
    }
  }, [user])

  if (!user)
    return (
      <SectionPanel title="Profile">
        <SkeletonRows rows={3} />
      </SectionPanel>
    )

  const dirty = name !== user.name || (avatarUrl || null) !== (user.avatarUrl ?? null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = updateProfileRequestSchema.safeParse({
      name,
      avatarUrl: avatarUrl.trim() ? avatarUrl.trim() : null,
    })
    if (!parsed.success) {
      setIssues(parsed.error.issues)
      return
    }
    setIssues(undefined)
    update.mutate(parsed.data)
  }

  return (
    <SectionPanel title="Profile">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="flex items-center gap-4">
          {/* keyed on the URL so a failed load resets when a new photo arrives */}
          <Avatar
            key={user.avatarUrl ?? ''}
            name={user.name}
            email={user.email}
            avatarUrl={user.avatarUrl}
          />
          <div className="text-sm">
            <div className="font-medium">{user.email}</div>
            <div className="text-muted">
              Member since {formatDate(user.createdAt)}
              {user.emailVerifiedAt ? ' · email verified' : ''}
              {user.isGlobalAdmin ? ' · global admin' : ''}
            </div>
          </div>
        </div>
        <AvatarUpload hasAvatar={Boolean(user.avatarUrl)} />
        <div>
          <label htmlFor="profile-name" className="label flex text-sm">
            Name
          </label>
          <input
            id="profile-name"
            className="input w-full max-w-md"
            value={name}
            onChange={e => setName(e.target.value)}
          />
          <FieldError message={fieldErrorFor(issues, 'name')} />
        </div>
        <div>
          <label htmlFor="profile-avatar" className="label flex text-sm">
            Avatar URL <span className="text-muted">(optional)</span>
          </label>
          <input
            id="profile-avatar"
            type="url"
            className="input w-full max-w-md"
            placeholder="https://…"
            value={avatarUrl}
            onChange={e => setAvatarUrl(e.target.value)}
          />
          <FieldError message={fieldErrorFor(issues, 'avatarUrl')} />
        </div>
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={!dirty || update.isPending}
        >
          {update.isPending ? (
            <span className="loading loading-spinner loading-xs" />
          ) : (
            'Save changes'
          )}
        </button>
      </form>
    </SectionPanel>
  )
}

/** The picture, or initials when there is none or it fails to load (e.g. uploaded in another org). */
function Avatar({
  name,
  email,
  avatarUrl,
}: {
  name: string
  email: string
  avatarUrl: string | null
}) {
  const [broken, setBroken] = useState(false)
  if (avatarUrl && !broken) {
    return (
      <img
        src={avatarUrl}
        alt=""
        className="w-14 h-14 rounded-full object-cover"
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <span className="w-14 h-14 rounded-full grid place-items-center text-lg font-semibold tone-primary">
      {initials(name, email)}
    </span>
  )
}

/**
 * Upload a photo. The file is checked against the shared allowlist/limit before any
 * request; the server's 415/413 remain the backstop. "Remove" clears `avatarUrl` via PATCH — the
 * stored object stays until its file is deleted (see CONCEPTS: storage).
 */
function AvatarUpload({ hasAvatar }: { hasAvatar: boolean }) {
  const upload = useUploadAvatar()
  const update = useUpdateProfile()
  const inputRef = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const busy = upload.isPending || update.isPending

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const message = validateAvatarFile(file)
    setProblem(message)
    if (!message) upload.mutate(file)
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          id="profile-avatar-file"
          type="file"
          accept={AVATAR_ACCEPT}
          className="hidden"
          aria-label="Upload photo"
          onChange={onChange}
          disabled={busy}
        />
        <button
          type="button"
          className="btn btn-outline btn-xs"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {upload.isPending ? (
            <span className="loading loading-spinner loading-xs" />
          ) : (
            'Upload photo'
          )}
        </button>
        {hasAvatar && (
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            disabled={busy}
            onClick={() => update.mutate({ avatarUrl: null })}
          >
            Remove
          </button>
        )}
        <span className="text-xs text-muted">PNG, JPEG, GIF or WebP, up to 5 MB.</span>
      </div>
      <FieldError message={problem ?? undefined} />
    </div>
  )
}

function SignInMethods() {
  const { data: methods } = useAuthMethods()
  const { data: linked, isLoading } = useLinkedProviders()
  const unlink = useUnlinkProvider()
  const linkedSet = new Set((linked?.providers ?? []).map(p => p.provider))
  const providers = methods?.providers ?? []
  const canDisconnect = (methods?.magicLink ?? false) || linkedSet.size > 1

  return (
    <SectionPanel
      title="Sign-in methods"
      description="Connect more than one so you're never locked out."
    >
      {isLoading ? (
        <SkeletonRows rows={2} />
      ) : (
        <ul className="divide-y divide-[color:var(--border-subtle)]">
          {methods?.magicLink && (
            <li className="flex items-center gap-3 py-3">
              <LinkIcon className="w-5 h-5 text-muted" />
              <span className="flex-1 text-sm font-medium">Email sign-in link</span>
              <span className="badge badge-sm badge-success">Always available</span>
            </li>
          )}
          {providers.map(provider => {
            const Icon = PROVIDER_ICONS[provider]
            const isLinked = linkedSet.has(provider)
            return (
              <li key={provider} className="flex items-center gap-3 py-3">
                <Icon className="w-5 h-5" />
                <span className="flex-1 text-sm font-medium">
                  {providerLabel(provider, methods)}
                </span>
                {isLinked ? (
                  <>
                    <span className="badge badge-sm badge-success">Connected</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      disabled={!canDisconnect || unlink.isPending}
                      title={canDisconnect ? undefined : 'Your only way to sign in'}
                      onClick={() => unlink.mutate(provider)}
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    onClick={() =>
                      hardNavigate(
                        `/auth/${provider}?link=1&returnUrl=${encodeURIComponent('/profile')}`
                      )
                    }
                  >
                    Connect
                  </button>
                )}
              </li>
            )
          })}
          {providers.length === 0 && !methods?.magicLink && (
            <li className="py-3 text-sm text-muted">No sign-in providers are configured.</li>
          )}
        </ul>
      )}
    </SectionPanel>
  )
}

/**
 * The AI clients (Claude, ChatGPT…) the reader has connected, in every organisation, each with
 * Revoke. Shown only where the deployment ships MCP, and only once there is something to show.
 */
function ConnectedApps() {
  const shipped = useFeature('mcp')
  const words = useOrgWords()
  const { data } = useMyMcpConnections(shipped)
  const revoke = useRevokeMcpConnection('own')
  const items = data?.items ?? []
  if (!shipped || items.length === 0) return null
  return (
    <SectionPanel
      flush
      title="Connected apps"
      description={`AI clients you connected. Each acts as you, with your permissions, in one ${words.organisation}.`}
    >
      <McpConnectionsTable
        connections={items}
        show="organisation"
        revoking={revoke.isPending}
        onRevoke={(c, done) => revoke.mutate(c.id, { onSuccess: done })}
      />
    </SectionPanel>
  )
}

/** Stays open, still signed in, when it fails (the request shows why): nothing has been ended. */
function SignOutEverywhere() {
  const signOut = useSignOutEverywhere()
  const [asking, setAsking] = useState(false)

  return (
    <SectionPanel
      title="Sign out everywhere"
      description="Lost a device, or left yourself signed in on one? End every session you have."
    >
      <button type="button" className="btn btn-outline btn-sm" onClick={() => setAsking(true)}>
        Sign out everywhere
      </button>
      <ConfirmModal
        isOpen={asking}
        title="Sign out everywhere?"
        message="This signs you out of every browser and mobile app, including this one. API keys, the command line and connected AI apps keep working until their access is revoked: ask an administrator to revoke a key. On a lost device, also sign out of any account you sign in with, such as Google."
        confirmText="Sign out everywhere"
        confirmButtonClass="btn-error"
        isLoading={signOut.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => signOut.mutate()}
      />
    </SectionPanel>
  )
}
