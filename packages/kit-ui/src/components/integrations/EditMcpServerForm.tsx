/**
 * "Edit" on an AI tool connection's page: its name, its address and how it signs in, with the
 * current values, each mistake said beside its field before anything is sent. What agents call its
 * tools never changes. A new address or way of signing in is another service as far as accounts go:
 * the save asks first, because everyone is signed out and its tools are chosen again. A surface
 * somebody acts on is a page: this opens in place of the card, with focus on its heading.
 */
import {
  type IntegrationMcpAuth,
  type IntegrationMcpServer,
  integrationMcpServerUrlSchema,
  type UpdateIntegrationMcpServerRequest,
} from '@rocketflare/kit-contracts/integrations'
import { useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../api/api-client'
import {
  addressProblemWords,
  editSignsOutSentence,
  MCP_AUTH_CHOICES,
  titleProblemWords,
} from '../../display/mcp'
import { useUpdateMcpServer } from '../../hooks/useMcpServers'
import { ConfirmModal, FieldError } from '../shared'

/** What a refusal from the server says to a person, beside the field it is about. */
function refusalWords(error: unknown): { field: 'address' | 'form'; text: string } {
  if (error instanceof ApiError && error.code === 'mcp_server_unreachable') {
    return { field: 'address', text: error.message }
  }
  if (error instanceof ApiError && error.code === 'mcp_policy_refused') {
    return {
      field: 'form',
      text: 'The organisation’s setting is Off. Turn it on before changing the address or sign-in.',
    }
  }
  return { field: 'form', text: 'Something went wrong and nothing was changed. Try again.' }
}

/** The address as the server keeps it, or null while it is not one. */
function keptAddress(value: string): string | null {
  const parsed = integrationMcpServerUrlSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** The way of signing in to send: the one it has when the kind stays (a key keeps its header). */
function authFor(
  kind: IntegrationMcpAuth['kind'],
  current: IntegrationMcpAuth
): IntegrationMcpAuth {
  if (kind === current.kind) return current
  return kind === 'api_key' ? { kind: 'api_key', place: 'bearer' } : { kind }
}

export function EditMcpServerForm({
  server,
  onDone,
}: {
  server: IntegrationMcpServer
  /** Back to the card: after a save, or on Cancel. */
  onDone: () => void
}) {
  const id = useId()
  const update = useUpdateMcpServer(server.id)
  const heading = useRef<HTMLHeadingElement>(null)
  const [title, setTitle] = useState(server.title)
  const [address, setAddress] = useState(server.url)
  const [signIn, setSignIn] = useState<IntegrationMcpAuth['kind']>(server.auth.kind)
  const [touched, setTouched] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [refusal, setRefusal] = useState<ReturnType<typeof refusalWords> | null>(null)

  useEffect(() => heading.current?.focus(), [])

  const addressProblem =
    refusal?.field === 'address' ? refusal.text : touched ? addressProblemWords(address) : null
  const titleProblem = touched ? titleProblemWords(title) : null

  function changes(): UpdateIntegrationMcpServerRequest {
    const kept = keptAddress(address.trim())
    return {
      ...(title.trim() !== server.title ? { title: title.trim() } : {}),
      ...(kept !== null && kept !== server.url ? { url: kept } : {}),
      ...(signIn !== server.auth.kind ? { auth: authFor(signIn, server.auth) } : {}),
    }
  }

  async function save() {
    const body = changes()
    if (Object.keys(body).length === 0) return onDone()
    try {
      await update.mutateAsync(body)
      setConfirming(false)
      onDone()
    } catch (error) {
      setConfirming(false)
      setRefusal(refusalWords(error))
    }
  }

  function submit() {
    setTouched(true)
    setRefusal(null)
    if (addressProblemWords(address) || titleProblemWords(title)) return
    const body = changes()
    if (body.url !== undefined || body.auth !== undefined) setConfirming(true)
    else void save()
  }

  return (
    <>
      <form
        className="surface-panel space-y-5"
        aria-labelledby={`${id}-title`}
        noValidate
        onSubmit={e => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="space-y-1">
          <h2
            id={`${id}-title`}
            ref={heading}
            tabIndex={-1}
            className="text-base font-semibold leading-6"
          >
            Edit {server.title}
          </h2>
          <p className="text-sm text-secondary">
            Agents keep calling its tools by the same names, like {server.slug}_search.
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-name`} className="text-sm font-medium">
            Name
          </label>
          <input
            id={`${id}-name`}
            className={`input input-bordered w-full max-w-xl ${titleProblem ? 'input-error' : ''}`}
            autoComplete="off"
            maxLength={120}
            value={title}
            aria-invalid={titleProblem ? true : undefined}
            onChange={e => setTitle(e.target.value)}
          />
          <FieldError message={titleProblem} />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-address`} className="text-sm font-medium">
            Address
          </label>
          <input
            id={`${id}-address`}
            className={`input input-bordered w-full max-w-xl ${addressProblem ? 'input-error' : ''}`}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={address}
            aria-invalid={addressProblem ? true : undefined}
            onChange={e => {
              setAddress(e.target.value)
              if (refusal?.field === 'address') setRefusal(null)
            }}
          />
          <FieldError message={addressProblem} />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">How it signs in</legend>
          {MCP_AUTH_CHOICES.map(choice => (
            <label key={choice.value} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name={`${id}-signin`}
                className="radio radio-sm mt-0.5"
                checked={signIn === choice.value}
                onChange={() => setSignIn(choice.value)}
              />
              <span>
                <span className="block font-medium">{choice.label}</span>
                <span className="block text-muted">{choice.help}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {refusal?.field === 'form' && (
          <p role="alert" className="text-sm text-error">
            {refusal.text}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="btn btn-sm btn-primary pointer-coarse:min-h-11"
            disabled={update.isPending}
          >
            {update.isPending ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline pointer-coarse:min-h-11"
            onClick={onDone}
            disabled={update.isPending}
          >
            Cancel
          </button>
        </div>
      </form>

      {/* Beside the form, not in it: a dialog holds a form of its own (its backdrop), whose submit
          would reach this one and ask the question again. */}
      <ConfirmModal
        isOpen={confirming}
        title={`Change ${server.title}?`}
        message={editSignsOutSentence(server.title)}
        confirmText="Change it"
        confirmButtonClass="btn-error"
        isLoading={update.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void save()}
      />
    </>
  )
}
