/** Which accounts people may connect, by domain, for an integration that names its accounts. */
import { accountDomainSchema } from '@rocketflare/kit-contracts/integrations'
import { useId, useState } from 'react'
import { FieldError } from '../shared'

const listed = (typed: string) => [
  ...new Set(
    typed
      .split(/[\s,]+/)
      .map(d => d.replace(/^@/, '').toLowerCase())
      .filter(Boolean)
  ),
]

export function AllowedDomainsField({
  title,
  domains,
  busy,
  onSave,
}: {
  title: string
  domains: readonly string[]
  busy: boolean
  onSave: (domains: string[]) => Promise<unknown>
}) {
  const id = useId()
  const [typed, setTyped] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const saved = domains.join(', ')
  const value = typed ?? saved
  const wanted = listed(value)
  const wrong = wanted.find(d => !accountDomainSchema.safeParse(d).success)
  const problem = touched && wrong ? `${wrong} is not a domain. Enter one like acme.com.` : null
  return (
    <form
      noValidate
      className="space-y-1"
      onSubmit={e => {
        e.preventDefault()
        setTouched(true)
        if (wrong) return
        void onSave(wanted).then(() => {
          setTyped(null)
          setTouched(false)
        })
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium">
        Only allow accounts from
      </label>
      <div className="flex flex-wrap items-start gap-2">
        <input
          id={id}
          type="text"
          autoComplete="off"
          spellCheck={false}
          className={`input input-bordered input-sm min-w-0 flex-1 pointer-coarse:min-h-11 ${problem ? 'input-error' : ''}`}
          placeholder="acme.com"
          value={value}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-help`}
          onChange={e => setTyped(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-sm btn-outline pointer-coarse:min-h-11"
          disabled={busy || wanted.join(', ') === saved}
        >
          Save
        </button>
      </div>
      {problem && <FieldError message={problem} />}
      <p id={`${id}-help`} className="text-sm text-muted">
        {`Your organisation's domains, separated by commas. Personal ${title} accounts are then refused, and an account already connected from elsewhere stops working. Leave it empty to allow any account.`}
      </p>
    </form>
  )
}
