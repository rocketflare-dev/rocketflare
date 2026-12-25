/**
 * `/select-tenant` (multi mode only): pick which organisation to work in, or create a new one
 * (`createTenantRequestSchema`; slug derived with the shared `slugify`) when the session's
 * `canCreateTenant` allows it. Disabled in single mode — except to say that the organisation is
 * suspended. A session whose selected organisation is suspended lands here (`suspendedTenant`): the
 * page says so, marks that row and leaves the person's other memberships to choose from.
 * `?returnUrl=` (a sign-in that began outside the app) is where choosing or creating one leads.
 */

import { BuildingOffice2Icon, ChevronRightIcon, PlusIcon } from '@heroicons/react/24/outline'
import {
  type CreateTenantRequest,
  createTenantRequestSchema,
  slugify,
} from '@rocketflare/kit-contracts/org/tenants'
import { AuthCard, SignedInAs } from '@rocketflare/kit-ui/components/identity/AuthCard'
import { RoleBadge } from '@rocketflare/kit-ui/components/permissions/RoleBadge'
import { EmptyState, FieldError, fieldErrorFor } from '@rocketflare/kit-ui/components/shared'
import { useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import { useCreateTenant } from '@rocketflare/kit-ui/hooks/useTenant'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { hardNavigate, safeReturnUrl } from '@rocketflare/kit-ui/navigation/navigation'
import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'

export default function SelectTenant() {
  const navigate = useNavigate()
  const words = useOrgWords()
  const [searchParams] = useSearchParams()
  const {
    user,
    tenant,
    tenants,
    suspendedTenant,
    tenancyMode,
    canCreateTenant,
    selectTenant,
    logout,
  } = useAuth()
  const returnUrl = safeReturnUrl(searchParams.get('returnUrl'))
  const [switching, setSwitching] = useState<string | null>(null)
  const [creating, setCreating] = useState(canCreateTenant && searchParams.get('create') === '1')

  // Single mode has nothing to choose, except when its one organisation is suspended: say so.
  if (tenancyMode === 'single') {
    if (!suspendedTenant) return <Navigate to="/" replace />
    return (
      <AuthCard footer={user ? <SignedInAs email={user.email} onSignOut={() => logout()} /> : null}>
        <SuspendedNotice name={suspendedTenant.name} hasOthers={false} />
      </AuthCard>
    )
  }

  // A return path may be one the server answers (`/auth/native`), so it is a full page load.
  const leave = () => {
    if (returnUrl === '/') navigate('/', { replace: true })
    else hardNavigate(returnUrl)
  }

  const choose = async (id: string) => {
    if (id === tenant?.id) return leave()
    setSwitching(id)
    try {
      await selectTenant(id)
      leave()
    } finally {
      setSwitching(null)
    }
  }

  return (
    <AuthCard
      width="lg"
      footer={user ? <SignedInAs email={user.email} onSignOut={() => logout()} /> : null}
    >
      {creating && canCreateTenant ? (
        <CreateOrgForm
          returnUrl={returnUrl}
          onCancel={tenants.length > 0 ? () => setCreating(false) : undefined}
        />
      ) : (
        <>
          <h1 className="text-lg font-semibold mb-1">Choose {words.anOrganisation}</h1>
          <p className="text-sm text-secondary mb-5">Pick where to continue.</p>
          {suspendedTenant && (
            <SuspendedNotice
              name={suspendedTenant.name}
              hasOthers={tenants.some(t => t.id !== suspendedTenant.id)}
            />
          )}

          {tenants.length === 0 ? (
            <EmptyState
              icon={BuildingOffice2Icon}
              message={`You don't belong to ${words.anOrganisation} yet`}
              description={
                canCreateTenant
                  ? 'Create one to get started.'
                  : 'Ask an administrator to add you to one.'
              }
            />
          ) : (
            <ul className="space-y-2">
              {tenants.map(t => (
                <li key={t.id}>
                  <button
                    type="button"
                    className="w-full flex items-center gap-3 surface-inset px-4 py-3 text-left hover:border-[color:var(--border-strong)] disabled:opacity-60"
                    onClick={() => choose(t.id)}
                    disabled={switching !== null || t.id === suspendedTenant?.id}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{t.name}</div>
                      <div className="flex items-center gap-2 text-xs mt-0.5">
                        <RoleBadge role={t.role} />
                        <span className="text-muted font-mono">@{t.slug}</span>
                        {t.id === tenant?.id && (
                          <span className="badge badge-sm badge-ghost">current</span>
                        )}
                        {t.id === suspendedTenant?.id && (
                          <span className="badge badge-sm badge-warning">suspended</span>
                        )}
                      </div>
                    </div>
                    {switching === t.id ? (
                      <span className="loading loading-spinner loading-sm" />
                    ) : (
                      <ChevronRightIcon className="w-5 h-5 text-muted" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {canCreateTenant && (
            <button
              type="button"
              className="btn btn-outline btn-sm w-full mt-5 gap-2"
              onClick={() => setCreating(true)}
            >
              <PlusIcon className="w-4 h-4" />
              Create {words.organisation}
            </button>
          )}
        </>
      )}
    </AuthCard>
  )
}

/** The session's organisation was suspended: say so, and where to go instead. */
function SuspendedNotice({ name, hasOthers }: { name: string; hasOthers: boolean }) {
  const words = useOrgWords()
  return (
    <div role="alert" className="alert alert-warning text-sm mb-5">
      <span>
        <span className="font-medium">{name}</span> is suspended, so its work is unavailable until a
        platform administrator restores it.
        {hasOthers && ` Choose another ${words.organisation} to continue.`}
      </span>
    </div>
  )
}

function CreateOrgForm({ returnUrl, onCancel }: { returnUrl: string; onCancel?: () => void }) {
  const create = useCreateTenant({ returnUrl })
  const words = useOrgWords()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [issues, setIssues] = useState<{ path: PropertyKey[]; message: string }[]>()

  const effectiveSlug = slugTouched ? slug : name ? slugify(name) : ''

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const body: CreateTenantRequest = { name, ...(effectiveSlug ? { slug: effectiveSlug } : {}) }
    const parsed = createTenantRequestSchema.safeParse(body)
    if (!parsed.success) {
      setIssues(parsed.error.issues)
      return
    }
    setIssues(undefined)
    create.mutate(parsed.data)
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div>
        <h1 className="text-lg font-semibold mb-1">Create {words.anOrganisation}</h1>
        <p className="text-sm text-secondary">You'll be its owner and can invite others.</p>
      </div>
      <div>
        <label htmlFor="org-name" className="label text-sm">
          Name
        </label>
        <input
          id="org-name"
          className="input w-full"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Acme, Inc."
        />
        <FieldError message={fieldErrorFor(issues, 'name')} />
      </div>
      <div>
        <label htmlFor="org-slug" className="label text-sm">
          URL slug
        </label>
        <input
          id="org-slug"
          className="input w-full font-mono"
          value={effectiveSlug}
          onChange={e => {
            setSlugTouched(true)
            setSlug(e.target.value)
          }}
          placeholder="acme"
        />
        <FieldError message={fieldErrorFor(issues, 'slug')} />
      </div>
      <div className="flex gap-2 justify-end">
        {onCancel && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onCancel}
            disabled={create.isPending}
          >
            Back
          </button>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={create.isPending}>
          {create.isPending ? <span className="loading loading-spinner loading-xs" /> : 'Create'}
        </button>
      </div>
    </form>
  )
}
