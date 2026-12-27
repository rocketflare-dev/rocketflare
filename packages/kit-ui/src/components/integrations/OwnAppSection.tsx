/**
 * "Use your own <Vendor> app", a section of an integration card, for an administrator of an integration that
 * signs in with the vendor's own sign-in. In plain words: when to use it, the App ID (shown), the
 * App secret (write-only: this page says "Saved" and when it ends, never the secret), and the way
 * back to the app the person who runs this one provides. A failed save is the app's error toast.
 *
 * Where that person provides none (`needsOwnApp`) it is not a choice: the section says it is needed,
 * its form is open until one is saved, and there is no way back to offer.
 */
import type {
  IntegrationDescriptor,
  IntegrationInstallation,
  UpdateIntegrationInstallationRequest,
} from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import { formatDate } from '../../display/format'
import { CardSection, Fact, Facts } from './CardSection'

export interface OwnAppSectionProps {
  integration: IntegrationDescriptor
  installation: IntegrationInstallation | null
  busy: boolean
  onSave: (body: UpdateIntegrationInstallationRequest) => Promise<unknown>
}

export function OwnAppSection({ integration, installation, busy, onSave }: OwnAppSectionProps) {
  const [appId, setAppId] = useState('')
  const [secret, setSecret] = useState('')
  const [expires, setExpires] = useState('')
  const formId = `own-app-${integration.id}`
  const own = installation?.appMode === 'own_app'
  const saved = installation?.hasOwnAppSecret === true
  const required = integration.needsOwnApp === true
  const missing = required && !integration.available
  const [opened, setOpen] = useState(false)
  const open = opened || missing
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
    <CardSection
      title={
        missing
          ? `First, add your ${integration.title} app`
          : required
            ? `Your ${integration.title} app`
            : `Use your own ${integration.title} app`
      }
      description={
        required
          ? `People sign in to ${integration.title} through an app your organisation creates there. ${integration.title} cannot be turned on without one.`
          : `Your organisation can sign in with its own ${integration.title} app instead of the one this service provides. Choose this when your company's rules ask for it.`
      }
      actions={
        missing ? undefined : (
          <>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={busy}
              onClick={openForm}
            >
              {own ? 'Change your app' : `Use your own ${integration.title} app`}
            </button>
            {own && !required && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={busy}
                onClick={() => void onSave({ appMode: 'operator' }).catch(() => undefined)}
              >
                Use the provided app again
              </button>
            )}
          </>
        )
      }
    >
      {own ? (
        <Facts>
          <Fact name="App ID">
            <span className="break-all">{installation?.ownAppClientId}</span>
          </Fact>
          <Fact name="App secret">{saved ? 'Saved' : 'Not saved yet'}</Fact>
          {installation?.ownAppSecretExpiresAt && (
            <Fact name="Ends on">{formatDate(installation.ownAppSecretExpiresAt)}</Fact>
          )}
        </Facts>
      ) : required ? null : (
        <p className="text-sm text-secondary">
          Now using the app this service provides for {integration.title}.
        </p>
      )}
      {open && (
        <form
          id={formId}
          className={`max-w-xl space-y-4 ${
            missing ? '' : 'border-t border-[color:var(--border-subtle)] pt-4'
          }`}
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
            {!missing && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={busy}
                onClick={close}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </CardSection>
  )
}
