/**
 * "Run <agent>": the agent's form from the app's registry (the `formFor` prop — every caller passes
 * the app's, `pages/agents/forms`), parsed with its
 * shared input schema on submit, then `POST /api/agents/runs` → 202. A `deduplicated` answer is
 * still a run — the hook toasts and the caller navigates to it. A 503 `agent_runs_not_configured`
 * replaces the form with the explanatory empty state (the Workflow binding is a deployment fact,
 * not something the reader can fix here); a 400 with zod issues maps back onto the fields.
 */

import { CpuChipIcon, PlayIcon } from '@heroicons/react/24/outline'
import type { AgentInfo, CreateAgentRunResponse } from '@rocketflare/kit-contracts/registry/agents'
import { type FormEvent, Suspense, useState } from 'react'
import { isAgentRunsNotConfigured, useCreateAgentRun } from '../../hooks/useAgents'
import { useOrgWords } from '../../kit-ui'
import { EmptyState, Modal, SkeletonRows } from '../shared'
import type { FormFor } from './forms/registry'
import { type Issue, issuesFrom } from './issues'

export function RunAgentModal({
  agent,
  formFor,
  onClose,
  onStarted,
}: {
  /** The agent to run; `null` closes the modal. */
  agent: AgentInfo | null
  /**
   * The app's forms registry: `formFor` from `pages/agents/forms`, or `createFormFor(registered)`
   * (`./forms/registry`). Read once per opened agent.
   */
  formFor: FormFor
  onClose: () => void
  onStarted: (run: CreateAgentRunResponse) => void
}) {
  return (
    <Modal
      open={agent !== null}
      onClose={onClose}
      title={agent ? `Run ${agent.title}` : 'Run agent'}
      className="max-w-2xl"
      actions={
        agent ? (
          <>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" form="run-agent-form" className="btn btn-sm btn-primary gap-1.5">
              <PlayIcon className="w-4 h-4" />
              Run
            </button>
          </>
        ) : null
      }
    >
      {agent && (
        <RunAgentForm key={agent.key} agent={agent} formFor={formFor} onStarted={onStarted} />
      )}
    </Modal>
  )
}

function RunAgentForm({
  agent,
  formFor,
  onStarted,
}: {
  agent: AgentInfo
  formFor: FormFor
  onStarted: (run: CreateAgentRunResponse) => void
}) {
  // Built ONCE per mounted form (the parent keys it by agent): `schemaForm` returns a fresh
  // `Component` on every call, and a new component type each render remounts the fields — the
  // input loses focus after every keystroke.
  const [form] = useState(() => formFor(agent))
  const create = useCreateAgentRun()
  const [draft, setDraft] = useState<unknown>(form.initial)
  const [issues, setIssues] = useState<Issue[] | undefined>()
  const words = useOrgWords()

  if (isAgentRunsNotConfigured(create.error)) {
    return (
      <EmptyState
        icon={CpuChipIcon}
        size="sm"
        message="Agent runs are not configured"
        description="This deployment has no AGENT_RUN_WORKFLOW binding, so runs cannot be started. An operator enables it in wrangler.toml (see the deploy runbook)."
      />
    )
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = form.schema.safeParse(draft)
    if (!parsed.success) return setIssues(parsed.error.issues)
    setIssues(undefined)
    create.mutate(
      { agentKey: agent.key, input: parsed.data },
      {
        onSuccess: onStarted,
        onError: error => setIssues(issuesFrom(error)),
      }
    )
  }

  return (
    <form id="run-agent-form" onSubmit={submit} className="space-y-3" noValidate>
      <p className="text-sm text-secondary">{agent.description}</p>
      {/* A unit's form arrives from a lazy module (`agentForms`): its fields load here. */}
      <Suspense fallback={<SkeletonRows rows={3} />}>
        <form.Component
          value={draft}
          onChange={setDraft}
          issues={issues}
          disabled={create.isPending}
        />
      </Suspense>
      {agent.exclusive && (
        <p className="text-xs text-muted">
          One at a time: if this agent is already queued or running for this {words.organisation},
          you are taken to that run instead.
        </p>
      )}
      {create.isPending && (
        <p className="text-xs text-muted" role="status">
          Starting…
        </p>
      )}
    </form>
  )
}
