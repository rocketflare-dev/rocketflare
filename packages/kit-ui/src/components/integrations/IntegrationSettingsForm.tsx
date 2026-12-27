/**
 * An integration's own settings, under Configuration on its admin page, drawn from the fields it declares
 * (`settingsForm` on `defineIntegration`): a choice from a list or a short text each, one Save. The
 * server checks what is saved with the integration's own schema. Where its key is for the provider
 * chosen here, the key is asked for as soon as one is picked and saved with it, and a change says before it
 * is saved that the keys already given are removed.
 */
import type {
  IntegrationCredentialField,
  IntegrationSettingField,
  IntegrationSettingsForm as SettingsForm,
} from '@rocketflare/kit-contracts/integrations'
import { useId, useState } from 'react'
import { FieldError } from '../shared'
import { KeyFields } from './ApiKeyForm'
import { CardSection } from './CardSection'

const missing = (field: IntegrationSettingField, value: string) =>
  value.trim() === '' && !(field.kind === 'text' && field.optional)

export function IntegrationSettingsForm({
  title,
  form,
  stored,
  busy,
  keyFields = [],
  hasKey = false,
  onSave,
}: {
  title: string
  form: SettingsForm
  /** Everything saved, so a setting this form does not show is kept. */
  stored: Readonly<Record<string, unknown>>
  busy: boolean
  /** The key to ask for here; none when it is given elsewhere, or not by whoever is reading. */
  keyFields?: readonly IntegrationCredentialField[]
  /** A key that works is kept for the saved choice. */
  hasKey?: boolean
  /** Either is null when there is nothing of it to save. */
  onSave: (
    settings: Record<string, unknown> | null,
    key: Record<string, string> | null
  ) => Promise<unknown>
}) {
  const id = useId()
  const [edits, setEdits] = useState<Readonly<Record<string, string>>>({})
  const [touched, setTouched] = useState(false)
  const shown = (name: string) => edits[name] ?? form.values[name] ?? ''
  const changed = form.fields.some(f => shown(f.name) !== (form.values[f.name] ?? ''))
  const removesKeys =
    form.keyFollows !== undefined &&
    form.values[form.keyFollows] !== undefined &&
    shown(form.keyFollows) !== form.values[form.keyFollows]
  const [key, setKey] = useState<Readonly<Record<string, string>>>({})
  const asksKey =
    keyFields.length > 0 &&
    form.keyFollows !== undefined &&
    shown(form.keyFollows) !== '' &&
    (!hasKey || removesKeys)
  const typed = asksKey && keyFields.some(f => (key[f.name] ?? '').trim() !== '')
  const keyMissing = typed && keyFields.some(f => (key[f.name] ?? '').trim() === '')

  function save() {
    setTouched(true)
    if (keyMissing || form.fields.some(f => missing(f, shown(f.name)))) return
    const settings: Record<string, unknown> = { ...stored }
    for (const { name } of form.fields) {
      const value = shown(name).trim()
      if (value) settings[name] = value
      else delete settings[name]
    }
    // A refusal is said by the request itself; what was typed stays.
    void onSave(changed ? settings : null, typed ? { ...key } : null).then(
      () => {
        setEdits({})
        setKey({})
        setTouched(false)
      },
      () => {}
    )
  }

  return (
    <CardSection title="Settings">
      <form
        noValidate
        className="space-y-3"
        onSubmit={e => {
          e.preventDefault()
          save()
        }}
      >
        {form.fields.map(field => {
          const inputId = `${id}-${field.name}`
          const value = shown(field.name)
          const problem = touched && missing(field, value)
          const shared = {
            id: inputId,
            value,
            'aria-invalid': problem || undefined,
            'aria-describedby': field.help ? `${inputId}-help` : undefined,
            onChange: (e: { target: { value: string } }) =>
              setEdits(before => ({ ...before, [field.name]: e.target.value })),
          }
          return (
            <div key={field.name} className="space-y-1">
              <label htmlFor={inputId} className="block text-sm font-medium">
                {field.label}
                {field.kind === 'text' && field.optional && (
                  <span className="font-normal text-muted"> (optional)</span>
                )}
              </label>
              {field.kind === 'choice' ? (
                <select
                  {...shared}
                  className={`select select-bordered select-sm w-full max-w-sm pointer-coarse:min-h-11 ${problem ? 'select-error' : ''}`}
                >
                  <option value="" disabled>
                    Choose one
                  </option>
                  {field.options.map(o => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  {...shared}
                  type="text"
                  autoComplete="off"
                  maxLength={field.maxLength ?? 200}
                  className={`input input-bordered input-sm w-full max-w-sm pointer-coarse:min-h-11 ${problem ? 'input-error' : ''}`}
                />
              )}
              {problem && (
                <FieldError
                  message={field.kind === 'choice' ? 'Choose one.' : 'This cannot be empty.'}
                />
              )}
              {field.help && (
                <p id={`${inputId}-help`} className="text-sm text-muted">
                  {field.help}
                </p>
              )}
            </div>
          )
        })}
        {asksKey && (
          <div className="max-w-sm space-y-3">
            <KeyFields
              fields={keyFields}
              idPrefix={`${id}-key`}
              values={key}
              onChange={(name, value) => setKey(before => ({ ...before, [name]: value }))}
            />
            {touched && keyMissing && <FieldError message="Fill in every part of the key." />}
            <p className="text-sm text-muted">We keep the key safe and never show it again.</p>
          </div>
        )}
        {removesKeys && (
          <p role="status" className="text-sm text-secondary">
            Saving removes every key already given for {title}, so add a new one.
          </p>
        )}
        <button
          type="submit"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={busy || !(changed || typed)}
        >
          Save
        </button>
      </form>
    </CardSection>
  )
}
