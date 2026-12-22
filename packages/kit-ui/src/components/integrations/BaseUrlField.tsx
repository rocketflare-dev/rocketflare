/**
 * The address an admin enters for an integration that lives at the organisation's own address (a
 * self-hosted site, a regional one): one field on the card, labelled with the integration's own
 * words, checked before it is sent and said plainly when it is wrong. What is saved is the origin
 * (the server's rule), so the field shows back what will be used.
 */
import type {
  IntegrationBaseUrlField,
  IntegrationInstallation,
} from '@rocketflare/kit-contracts/integrations'
import { useId, useState } from 'react'
import { addressProblemWords } from '../../display/mcp'
import { FieldError } from '../shared'

export function BaseUrlField({
  field,
  installation,
  busy,
  onSave,
  inputId,
}: {
  field: IntegrationBaseUrlField
  installation: IntegrationInstallation | null
  busy: boolean
  onSave: (baseUrl: string) => Promise<unknown>
  /** A fixed id for the field, so a line elsewhere on the card can point at it. */
  inputId?: string
}) {
  const generated = useId()
  const id = inputId ?? generated
  const saved = installation?.baseUrl ?? ''
  const [typed, setTyped] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const value = typed ?? saved
  const problem = touched ? addressProblemWords(value) : null
  const changed = value.trim() !== saved
  return (
    <form
      noValidate
      className="space-y-1 pl-[3.25rem]"
      onSubmit={e => {
        e.preventDefault()
        setTouched(true)
        if (addressProblemWords(value) === null) {
          void onSave(value.trim()).then(() => {
            setTyped(null)
            setTouched(false)
          })
        }
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        {field.label}
      </label>
      <div className="flex flex-wrap items-start gap-2">
        <input
          id={id}
          className={`input input-bordered input-sm min-w-0 flex-1 basis-64 ${problem ? 'input-error' : ''}`}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://"
          value={value}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-help`}
          onChange={e => setTyped(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={busy || !changed}
        >
          Save address
        </button>
      </div>
      {problem && <FieldError message={problem} />}
      <p id={`${id}-help`} className="text-sm text-muted">
        {field.help ?? 'The web address you use to sign in to it.'}
      </p>
    </form>
  )
}
