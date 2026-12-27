/**
 * An integration's own settings on its admin card, drawn from the fields it declares
 * (`settingsForm` on `defineIntegration`): a choice from a list or a short text each, one Save. The
 * server checks what is saved with the integration's own schema. Where its key is for the provider
 * chosen here, a change says before it is saved that the keys already given are removed, and a saved
 * choice with no key yet offers to add one.
 */
import type {
  IntegrationSettingField,
  IntegrationSettingsForm as SettingsForm,
} from '@rocketflare/kit-contracts/integrations'
import { useId, useState } from 'react'
import { FieldError } from '../shared'
import { CardBlock } from './CardSection'

const missing = (field: IntegrationSettingField, value: string) =>
  value.trim() === '' && !(field.kind === 'text' && field.optional)

export function IntegrationSettingsForm({
  title,
  form,
  stored,
  busy,
  onSave,
  onAddKey,
}: {
  title: string
  form: SettingsForm
  /** Everything saved, so a setting this form does not show is kept. */
  stored: Readonly<Record<string, unknown>>
  busy: boolean
  onSave: (settings: Record<string, unknown>) => Promise<unknown>
  /** Opens the box for the key; absent while there is one, or none can be given. */
  onAddKey?: () => void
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
  const keyChoice = form.fields.find(f => f.name === form.keyFollows)
  const keyFor =
    keyChoice?.kind === 'choice'
      ? keyChoice.options.find(o => o.value === form.values[keyChoice.name])?.label
      : undefined

  function save() {
    setTouched(true)
    if (form.fields.some(f => missing(f, shown(f.name)))) return
    const settings: Record<string, unknown> = { ...stored }
    for (const { name } of form.fields) {
      const value = shown(name).trim()
      if (value) settings[name] = value
      else delete settings[name]
    }
    // A refusal is said by the request itself; what was typed stays.
    void onSave(settings).then(
      () => {
        setEdits({})
        setTouched(false)
      },
      () => {}
    )
  }

  return (
    <CardBlock title="Settings">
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
        {removesKeys && (
          <p role="status" className="text-sm text-secondary">
            Saving removes every key already given for {title}. Connect it again with a new one.
          </p>
        )}
        <button
          type="submit"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={busy || !changed}
        >
          Save settings
        </button>
      </form>
      {onAddKey && keyFor && !changed && (
        <button
          type="button"
          className="btn btn-sm btn-primary mt-3 pointer-coarse:min-h-11"
          disabled={busy}
          onClick={onAddKey}
        >
          Add your {keyFor} key
        </button>
      )}
    </CardBlock>
  )
}
