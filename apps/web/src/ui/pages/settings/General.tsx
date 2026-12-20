/**
 * Settings → General: organisation name (admin), slug (owner-only), tenant settings
 * (timezone, notifications), and the danger zone — delete the organisation, owner-only, hidden
 * entirely in single mode. Forms validate with the shared request schemas before submitting.
 */

import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { updateTenantSettingsRequestSchema } from '@rocketflare/kit-contracts/org/tenant-settings'
import { updateTenantRequestSchema } from '@rocketflare/kit-contracts/org/tenants'
import {
  FieldError,
  fieldErrorFor,
  Modal,
  SectionPanel,
  SectionPanelSkeleton,
  SettingInput,
  SettingToggle,
} from '@rocketflare/kit-ui/components/shared'
import { useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import { useDraft } from '@rocketflare/kit-ui/hooks/useDraft'
import { useMemberAccess } from '@rocketflare/kit-ui/hooks/useMemberAccess'
import {
  useDeleteTenant,
  useTenant,
  useTenantSettings,
  useUpdateTenant,
  useUpdateTenantSettings,
} from '@rocketflare/kit-ui/hooks/useTenant'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { useState } from 'react'

type Issues = { path: PropertyKey[]; message: string }[] | undefined

export default function General() {
  return (
    <div className="space-y-4">
      <OrganisationPanel />
      <PreferencesPanel />
      <DangerZone />
    </div>
  )
}

function OrganisationPanel() {
  const { tenancyMode } = useAuth()
  const { canEditSlug } = useMemberAccess()
  const words = useOrgWords()
  const { data: tenant, isLoading } = useTenant()
  const update = useUpdateTenant()
  const [name, setName] = useDraft(tenant, t => t.name, '')
  const [slug, setSlug] = useDraft(tenant, t => t.slug, '')
  const [issues, setIssues] = useState<Issues>()

  if (isLoading || !tenant) return <SectionPanelSkeleton rows={2} />

  const dirty = name !== tenant.name || (canEditSlug && slug !== tenant.slug)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const body = {
      ...(name !== tenant.name ? { name } : {}),
      ...(canEditSlug && slug !== tenant.slug ? { slug } : {}),
    }
    const parsed = updateTenantRequestSchema.safeParse(body)
    if (!parsed.success) {
      setIssues(parsed.error.issues)
      return
    }
    setIssues(undefined)
    update.mutate(parsed.data)
  }

  return (
    <SectionPanel
      title={tenancyMode === 'single' ? 'Workspace' : words.Organisation}
      description="What members see in the header and the switcher."
    >
      <form onSubmit={submit} noValidate>
        <SettingInput
          id="tenant-name"
          label="Name"
          value={name}
          onChange={setName}
          error={fieldErrorFor(issues, 'name')}
        />
        <SettingInput
          id="tenant-slug"
          label="URL slug"
          description={
            canEditSlug
              ? 'Lower-case letters, digits and hyphens. Changing it breaks old links.'
              : 'Only the owner can change the slug.'
          }
          value={slug}
          onChange={setSlug}
          disabled={!canEditSlug}
          error={fieldErrorFor(issues, 'slug')}
        />
        <FieldError message={issues?.find(i => i.path.length === 0)?.message} />
        <div className="flex justify-end pt-4">
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={!dirty || update.isPending}
          >
            {update.isPending ? <span className="loading loading-spinner loading-xs" /> : 'Save'}
          </button>
        </div>
      </form>
    </SectionPanel>
  )
}

function PreferencesPanel() {
  const { data: settings, isLoading } = useTenantSettings()
  const update = useUpdateTenantSettings()
  const words = useOrgWords()
  const [timezone, setTimezone] = useDraft(settings, s => s.timezone, '')
  const [issues, setIssues] = useState<Issues>()

  if (isLoading || !settings) return <SectionPanelSkeleton rows={2} />

  const saveTimezone = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = updateTenantSettingsRequestSchema.safeParse({ timezone })
    if (!parsed.success) {
      setIssues(parsed.error.issues)
      return
    }
    setIssues(undefined)
    update.mutate(parsed.data)
  }

  return (
    <SectionPanel
      title="Preferences"
      description={`Defaults for everyone in this ${words.organisation}.`}
    >
      <form onSubmit={saveTimezone} noValidate>
        <SettingInput
          id="tenant-timezone"
          label="Timezone"
          description="IANA name, e.g. Europe/London."
          value={timezone}
          onChange={setTimezone}
          error={fieldErrorFor(issues, 'timezone')}
        />
        <div className="flex justify-end pt-4">
          <button
            type="submit"
            className="btn btn-sm"
            disabled={timezone === settings.timezone || update.isPending}
          >
            Save timezone
          </button>
        </div>
      </form>
      <SettingToggle
        id="tenant-notifications"
        label="In-app notifications"
        description={`Turn off to silence every notification for this ${words.organisation}.`}
        checked={settings.notificationsEnabled}
        disabled={update.isPending}
        onChange={notificationsEnabled => update.mutate({ notificationsEnabled })}
      />
    </SectionPanel>
  )
}

/** Owner ONLY (explicit role) and multi mode ONLY. */
function DangerZone() {
  const { tenant } = useAuth()
  const { canDeleteTenant } = useMemberAccess()
  const remove = useDeleteTenant()
  const words = useOrgWords()
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState('')

  if (!tenant || !canDeleteTenant) return null
  const matches = confirm.trim() === tenant.slug

  return (
    <SectionPanel
      title={<span className="text-error">Danger zone</span>}
      description="Deleting removes every member, invitation, key and record. There is no undo."
    >
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-secondary">Delete {tenant.name} permanently.</p>
        <button
          type="button"
          className="btn btn-error btn-sm btn-outline"
          onClick={() => setOpen(true)}
        >
          Delete {words.organisation}
        </button>
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Delete this ${words.organisation}?`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setOpen(false)}
              disabled={remove.isPending}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-sm btn-error"
              disabled={!matches || remove.isPending}
              onClick={() => remove.mutate(confirm.trim())}
            >
              {remove.isPending ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                'Delete forever'
              )}
            </button>
          </>
        }
      >
        <div className="alert alert-warning text-sm mb-4" role="alert">
          <ExclamationTriangleIcon className="w-5 h-5 shrink-0" />
          <span>This cannot be undone. Every member loses access immediately.</span>
        </div>
        <label htmlFor="delete-confirm" className="label text-sm">
          Type <code className="font-mono">{tenant.slug}</code> to confirm
        </label>
        <input
          id="delete-confirm"
          className="input w-full font-mono"
          value={confirm}
          onChange={e => setConfirm(e.target.value)}
          autoComplete="off"
        />
      </Modal>
    </SectionPanel>
  )
}
