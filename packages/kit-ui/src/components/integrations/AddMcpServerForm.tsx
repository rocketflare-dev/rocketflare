/**
 * "Add an AI tool connection": the address, a short name and how it signs in, in plain words, and
 * each mistake said beside its field before anything is sent. The short name becomes what agents
 * call the connection's tools. A surface somebody acts on is a page: this opens in place of the
 * list, with focus on its heading, and goes back to it when done.
 */
import type {
  AddIntegrationMcpServerRequest,
  IntegrationMcpAuth,
  IntegrationMcpServerPolicy,
  IntegrationMcpTrust,
  IntegrationOwnership,
} from '@rocketflare/kit-contracts/integrations'
import { useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../api/api-client'
import {
  addressProblemWords,
  MCP_ADD_LABEL,
  MCP_AUTH_CHOICES,
  MCP_OWNERSHIP_CHOICES,
  MCP_TRUST_CHOICES,
  nameHelp,
  nameProblemWords,
  nameToHandle,
} from '../../display/mcp'
import { useAddMcpServer } from '../../hooks/useMcpServers'
import { FieldError } from '../shared'

/** What a refusal from the server says to a person, beside the field it is about. */
function refusalWords(error: unknown): { field: 'name' | 'form'; text: string } {
  if (error instanceof ApiError && error.code === 'mcp_slug_taken') {
    return { field: 'name', text: 'You already have a connection with that name. Choose another.' }
  }
  if (error instanceof ApiError && error.code === 'mcp_policy_refused') {
    return {
      field: 'form',
      text: 'The setting above does not allow adding this one. Change the setting first.',
    }
  }
  return { field: 'form', text: 'Something went wrong and nothing was added. Try again.' }
}

export function AddMcpServerForm({
  policy,
  onAdded,
  onCancel,
}: {
  policy: IntegrationMcpServerPolicy
  /** The added connection's short name (what its page is named by), once the list has it. */
  onAdded: (slug: string) => void
  onCancel: () => void
}) {
  const id = useId()
  const add = useAddMcpServer()
  const heading = useRef<HTMLHeadingElement>(null)
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const [signIn, setSignIn] = useState<IntegrationMcpAuth['kind']>('oauth2')
  const [ownership, setOwnership] = useState<IntegrationOwnership>('org')
  const [trust, setTrust] = useState<IntegrationMcpTrust>(
    policy === 'trusted_only' ? 'trusted' : 'untrusted'
  )
  const [touched, setTouched] = useState(false)
  const [refusal, setRefusal] = useState<ReturnType<typeof refusalWords> | null>(null)

  useEffect(() => heading.current?.focus(), [])

  const addressProblem = touched ? addressProblemWords(address) : null
  const nameProblem =
    refusal?.field === 'name' ? refusal.text : touched ? nameProblemWords(name) : null

  async function submit() {
    setTouched(true)
    setRefusal(null)
    if (addressProblemWords(address) || nameProblemWords(name)) return
    const body: AddIntegrationMcpServerRequest = {
      slug: nameToHandle(name),
      title: name.trim(),
      url: address.trim(),
      auth: signIn === 'api_key' ? { kind: 'api_key', place: 'bearer' } : { kind: signIn },
      ownership,
      trust,
    }
    try {
      const server = await add.mutateAsync(body)
      onAdded(server.slug)
    } catch (error) {
      setRefusal(refusalWords(error))
    }
  }

  return (
    <form
      className="surface-panel space-y-5"
      aria-labelledby={`${id}-title`}
      noValidate
      onSubmit={e => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-lg font-semibold">
          {MCP_ADD_LABEL}
        </h2>
        <p className="text-sm text-secondary">
          Give agents the tools of another service. You choose which ones they may use afterwards.
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-address`} className="text-sm font-medium">
          Address
        </label>
        <input
          id={`${id}-address`}
          className={`input input-bordered w-full ${addressProblem ? 'input-error' : ''}`}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://"
          value={address}
          aria-invalid={addressProblem ? true : undefined}
          aria-describedby={`${id}-address-help`}
          onChange={e => setAddress(e.target.value)}
        />
        <FieldError message={addressProblem} />
        <p id={`${id}-address-help`} className="text-sm text-muted">
          Where the service gives out its tools. Its provider can tell you.
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-name`} className="text-sm font-medium">
          Short name
        </label>
        <input
          id={`${id}-name`}
          className={`input input-bordered w-full ${nameProblem ? 'input-error' : ''}`}
          autoComplete="off"
          spellCheck={false}
          maxLength={60}
          value={name}
          aria-invalid={nameProblem ? true : undefined}
          aria-describedby={`${id}-name-help`}
          onChange={e => setName(e.target.value)}
        />
        <FieldError message={nameProblem} />
        <p id={`${id}-name-help`} className="text-sm text-muted">
          {nameHelp(name)}
        </p>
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

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-whose`} className="text-sm font-medium">
          Whose account it uses
        </label>
        <select
          id={`${id}-whose`}
          className="select select-bordered w-full max-w-sm"
          value={ownership}
          onChange={e => setOwnership(e.target.value as IntegrationOwnership)}
        >
          {MCP_OWNERSHIP_CHOICES.map(c => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">When agents use it</legend>
        {MCP_TRUST_CHOICES.map(choice => {
          const refused = policy === 'trusted_only' && choice.value === 'untrusted'
          return (
            <label key={choice.value} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name={`${id}-trust`}
                className="radio radio-sm mt-0.5"
                checked={trust === choice.value}
                disabled={refused}
                onChange={() => setTrust(choice.value)}
              />
              <span>
                <span className="block font-medium">{choice.label}</span>
                <span className="block text-muted">
                  {refused
                    ? 'Your setting adds only connections that run without asking.'
                    : choice.help}
                </span>
              </span>
            </label>
          )
        })}
      </fieldset>

      {refusal?.field === 'form' && (
        <p role="alert" className="text-sm text-error">
          {refusal.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={add.isPending}>
          {add.isPending ? 'Adding…' : 'Add'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={add.isPending}>
          Cancel
        </button>
      </div>
    </form>
  )
}
