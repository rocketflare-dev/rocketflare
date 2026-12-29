/**
 * Settings → AI tool connections: the organisation's one choice over them (Off; On, every tool asks
 * first; On), its connections at a glance, each with its logo, and "Add an AI tool connection".
 * Each connection is also its own item in the sidebar, with the full card, where each tool gets its
 * own choice. The setting is off until an admin chooses, stopping all of them is one click, and
 * "every tool asks first" makes even a tool set to Always allow ask a person. What the reader may
 * do is `can()` over the role matrix, never a role name.
 */
import { PlusIcon, SparklesIcon } from '@heroicons/react/24/outline'
import type {
  IntegrationMcpServerPolicy,
  McpToolsCacheMinutes,
} from '@rocketflare/kit-contracts/integrations'
import { useId, useState } from 'react'
import { statusLabel } from '../../display/integrations'
import {
  MCP_ADD_LABEL,
  MCP_POLICY_CHOICES,
  MCP_POLICY_NOTE,
  MCP_TITLE,
  MCP_TOOLS_CACHE_CHOICES,
  MCP_TOOLS_CACHE_LABEL,
  MCP_TOOLS_CACHE_NOTE,
  policyOffHint,
} from '../../display/mcp'
import { useManageableMcpServers } from '../../hooks/useManageableMcpServers'
import { useUpdateMcpPolicy, useUpdateMcpToolsCache } from '../../hooks/useMcpServers'
import { EmptyState, SectionPanelSkeleton } from '../shared'
import { AddMcpServerForm } from './AddMcpServerForm'
import { IntegrationMark, StatusBadge } from './IntegrationCards'

export function McpOverview({ onOpen }: { onOpen: (slug: string) => void }) {
  const { servers, policy, toolsCacheMinutes, canCreate, isLoading } = useManageableMcpServers()
  const update = useUpdateMcpPolicy()
  const keep = useUpdateMcpToolsCache()
  const cacheId = useId()
  const [adding, setAdding] = useState(false)
  if (isLoading) return <SectionPanelSkeleton rows={3} />
  if (adding) {
    return (
      <AddMcpServerForm
        onCancel={() => setAdding(false)}
        onAdded={slug => {
          setAdding(false)
          onOpen(slug)
        }}
      />
    )
  }
  const off = policy === 'off'
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{MCP_TITLE}</h2>
        <p className="max-w-prose text-sm text-secondary">
          Let agents use the tools of other services, such as a tracker or a calendar.
        </p>
      </div>

      <fieldset className="surface-panel space-y-3" disabled={update.isPending}>
        <legend className="sr-only">Which AI tool connections agents may use</legend>
        <p className="text-sm font-medium" aria-hidden>
          Which AI tool connections agents may use
        </p>
        {MCP_POLICY_CHOICES.map(choice => (
          <label key={choice.value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="mcp-policy"
              className="radio radio-sm mt-0.5"
              checked={policy === choice.value}
              onChange={() => update.mutate(choice.value as IntegrationMcpServerPolicy)}
            />
            <span>
              <span className="block font-medium">{choice.label}</span>
              <span className="block text-muted">{choice.help}</span>
            </span>
          </label>
        ))}
        <p className="max-w-prose text-sm text-muted">{MCP_POLICY_NOTE}</p>
      </fieldset>

      <div className="surface-panel space-y-2">
        <label className="block text-sm font-medium" htmlFor={cacheId}>
          {MCP_TOOLS_CACHE_LABEL}
        </label>
        <select
          id={cacheId}
          className="select select-sm w-full max-w-48 pointer-coarse:min-h-11"
          aria-describedby={`${cacheId}-note`}
          value={toolsCacheMinutes}
          disabled={keep.isPending}
          onChange={event => keep.mutate(Number(event.target.value) as McpToolsCacheMinutes)}
        >
          {MCP_TOOLS_CACHE_CHOICES.map(choice => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
        <p id={`${cacheId}-note`} className="max-w-prose text-sm text-muted">
          {MCP_TOOLS_CACHE_NOTE}
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold">Your connections</h3>
          {canCreate && (
            <button
              type="button"
              className="btn btn-sm btn-primary pointer-coarse:min-h-11"
              disabled={off}
              onClick={() => setAdding(true)}
            >
              <PlusIcon className="size-4" aria-hidden />
              {MCP_ADD_LABEL}
            </button>
          )}
        </div>
        {off && canCreate && <p className="text-sm text-muted">{policyOffHint()}</p>}
        {servers.length === 0 ? (
          <EmptyState
            icon={SparklesIcon}
            message="No AI tool connections yet"
            description={
              off
                ? 'Turn them on above, then add the first one.'
                : 'Add one to give agents the tools of another service.'
            }
          />
        ) : (
          <ul className="divide-y divide-[color:var(--border-subtle)]">
            {servers.map(({ server, status }) => (
              <li
                key={server.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <IntegrationMark title={server.title} iconUrl={server.logo} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{server.title}</p>
                    <p className="text-sm text-muted">
                      {server.exposedToolCount} of {server.toolCount} tools on
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {off ? (
                    <span className="badge badge-neutral badge-soft">
                      {statusLabel('disconnected')}
                    </span>
                  ) : (
                    <StatusBadge status={status} off={false} />
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost pointer-coarse:min-h-11"
                    aria-label={`Open ${server.title}`}
                    onClick={() => onOpen(server.slug)}
                  >
                    Open
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
