/**
 * "Use your own <Vendor> app", behind a card's Details, for an administrator of an integration that
 * signs in with the vendor's own sign-in. In plain words: when to use it, the App ID (shown), the
 * App secret (write-only: this page says "Saved" and when it ends, never the secret), and the way
 * back to the app the person who runs this one provides. A failed save is the app's error toast.
 */
import type {
  IntegrationDescriptor,
  IntegrationInstallation,
  UpdateIntegrationInstallationRequest,
} from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import { formatDate } from '../../display/format'

export interface OwnAppSectionProps {
  integration: IntegrationDescriptor
  installation: IntegrationInstallation | null
  busy: boolean
  onSave: (body: UpdateIntegrationInstallationRequest) => Promise<unknown>
}

export function OwnAppSection({ integration, installation, busy, onSave }: OwnAppSectionProps) {
  const [open, setOpen] = useState(false)
  const [appId, setAppId] = useState('')
  const [secret, setSecret] = useState('')
  const [expires, setExpires] = useState('')
  const formId = `own-app-${integration.id}`
  const own = installation?.appMode === 'own_app'
  const saved = installation?.hasOwnAppSecret === true
  const complete = appId.trim() !== '' && secret.trim() !== ''

  function close() {
    setOpen(false)
    setSecret('')
    setExpires('')
  }
  function openForm() {
    setAppId(installation?.ownAppClientId ?? '')
    setOpen(true)
  }
  async function save() {
    if (!complete) return
    try {
      await onSave({
        appMode: 'own_app',
        ownApp: {
          clientId: appId.trim(),
          clientSecret: secret,
          secretExpiresAt: expires ? new Date(`${expires}T00:00:00Z`) : null,
        },
      })
      close()
    } catch {
      // The app's error toast has said what went wrong; the form stays open to try again.
    }
  }

  return (
    <section className="space-y-2" aria-label={`Use your own ${integration.title} app`}>
      <h4 className="text-sm font-medium">Use your own {integration.title} app</h4>
      <p className="text-sm text-muted">
        Your organisation can sign in with its own {integration.title} app instead of the one this
        service provides. Choose this when your company's rules ask for it.
      </p>
      {own ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm text-muted">
          <dt>App ID</dt>
          <dd className="break-all">{installation?.ownAppClientId}</dd>
          <dt>App secret</dt>
          <dd>{saved ? 'Saved' : 'Not saved yet'}</dd>
          {installation?.ownAppSecretExpiresAt && (
            <>
              <dt>Ends on</dt>
              <dd>{formatDate(installation.ownAppSecretExpiresAt)}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="text-sm text-muted">
          Now using the app this service provides for {integration.title}.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={openForm}>
          {own ? 'Change your app' : `Use your own ${integration.title} app`}
        </button>
        {own && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => void onSave({ appMode: 'operator' }).catch(() => undefined)}
          >
            Use the provided app again
          </button>
        )}
      </div>
      {open && (
        <form
          id={formId}
          className="space-y-4"
          onSubmit={e => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-id`} className="text-sm font-medium">
              App ID
            </label>
            <input
              id={`${formId}-id`}
              className="input input-bordered w-full"
              autoComplete="off"
              spellCheck={false}
              value={appId}
              onChange={e => setAppId(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-secret`} className="text-sm font-medium">
              App secret
            </label>
            <input
              id={`${formId}-secret`}
              className="input input-bordered w-full"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              value={secret}
              onChange={e => setSecret(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-ends`} className="text-sm font-medium">
              Secret ends on (optional)
            </label>
            <input
              id={`${formId}-ends`}
              className="input input-bordered w-full"
              type="date"
              value={expires}
              onChange={e => setExpires(e.target.value)}
            />
            <p className="text-sm text-muted">We remind your administrators before it ends.</p>
          </div>
          <p className="text-sm text-muted">We keep the secret safe and never show it again.</p>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-sm btn-primary" disabled={!complete || busy}>
              Save
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
