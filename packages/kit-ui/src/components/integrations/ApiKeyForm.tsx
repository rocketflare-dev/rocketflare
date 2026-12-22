/**
 * Connecting with an API key: a small form with the integration's own declared fields. The key is
 * write-only: it is sent once, held only while the form is open, cleared on close, and never shown
 * again (no response carries it). Secret fields are masked and kept out of autofill.
 */
import type { IntegrationDescriptor } from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import { Modal } from '../shared'

export function ApiKeyForm({
  open,
  integration,
  pending,
  onClose,
  onSubmit,
}: {
  open: boolean
  integration: IntegrationDescriptor
  pending: boolean
  onClose: () => void
  onSubmit: (fields: Record<string, string>, label: string | undefined) => void | Promise<void>
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [label, setLabel] = useState('')
  const formId = `connect-${integration.id}`
  const complete = integration.credentialFields.every(f => (values[f.name] ?? '').trim() !== '')
  const close = () => {
    setValues({})
    setLabel('')
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      dismissable={!pending}
      title={`Connect ${integration.title}`}
      description="We keep the key safe and never show it again."
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={pending}>
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            className="btn btn-primary"
            disabled={!complete || pending}
          >
            Connect
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={e => {
          e.preventDefault()
          if (complete) void onSubmit(values, label.trim() || undefined)
        }}
      >
        {integration.credentialFields.map((f, i) => (
          <div key={f.name} className="flex flex-col gap-1">
            <label htmlFor={`${formId}-${f.name}`} className="text-sm font-medium">
              {f.label}
            </label>
            <input
              id={`${formId}-${f.name}`}
              className="input input-bordered w-full"
              type={f.secret ? 'password' : 'text'}
              autoComplete={f.secret ? 'new-password' : 'off'}
              spellCheck={false}
              // biome-ignore lint/a11y/noAutofocus: the form just opened, and its first field is the point
              autoFocus={i === 0}
              value={values[f.name] ?? ''}
              onChange={e => setValues(v => ({ ...v, [f.name]: e.target.value }))}
            />
            {f.help && <p className="text-sm text-muted">{f.help}</p>}
          </div>
        ))}
        <div className="flex flex-col gap-1">
          <label htmlFor={`${formId}-label`} className="text-sm font-medium">
            Name (optional)
          </label>
          <input
            id={`${formId}-label`}
            className="input input-bordered w-full"
            maxLength={120}
            value={label}
            onChange={e => setLabel(e.target.value)}
          />
        </div>
      </form>
    </Modal>
  )
}
