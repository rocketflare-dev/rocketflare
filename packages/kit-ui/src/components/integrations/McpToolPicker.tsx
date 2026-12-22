/**
 * What agents may use of one AI tool connection: its tools, each with the service's own plain
 * description, whether it only reads or can change things (the admin may override the service's
 * word), and a switch to offer it to agents. A tool that can never be offered is greyed with the
 * reason. Nothing is offered until an admin switches it on. Every change is one save of that one
 * tool, and the controls wait for it, so two quick changes never cross.
 */
import { ArrowPathIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import type {
  IntegrationMcpServerTool,
  IntegrationMcpSideEffects,
} from '@rocketflare/kit-contracts/integrations'
import { timeAgo } from '../../display/format'
import { EFFECT_CHOICES, EFFECT_LABELS, TOOL_PROBLEM_WORDS, toolHeading } from '../../display/mcp'
import { useMcpTools, useRefreshMcpTools, useUpdateMcpTools } from '../../hooks/useMcpServers'
import { SectionPanelSkeleton } from '../shared'

function ToolRow({
  tool,
  busy,
  onChange,
}: {
  tool: IntegrationMcpServerTool
  busy: boolean
  onChange: (change: { exposed: boolean; sideEffects: IntegrationMcpSideEffects | null }) => void
}) {
  const heading = toolHeading(tool)
  const refused = tool.problem !== null
  return (
    <li
      className={`flex flex-wrap items-start gap-x-4 gap-y-2 py-3 ${refused ? 'text-muted' : ''}`}
    >
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <p className="text-sm font-medium">{heading}</p>
        {tool.description && (
          <p className="line-clamp-3 whitespace-pre-wrap text-sm text-secondary">
            {tool.description}
          </p>
        )}
        {tool.problem && (
          <p className="flex items-start gap-2 text-sm">
            <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <span>{TOOL_PROBLEM_WORDS[tool.problem]}</span>
          </p>
        )}
      </div>
      {!refused && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="badge badge-neutral badge-soft shrink-0">
            {EFFECT_LABELS[tool.effectiveSideEffects]}
          </span>
          <label className="flex items-center gap-2 text-sm">
            <select
              className="select select-sm"
              aria-label={`How ${heading} counts`}
              value={tool.sideEffects ?? ''}
              disabled={busy}
              onChange={e =>
                onChange({
                  exposed: tool.exposed,
                  sideEffects: e.target.value === '' ? null : (e.target.value as 'read' | 'write'),
                })
              }
            >
              {EFFECT_CHOICES.map(c => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="toggle toggle-sm"
              aria-label={`Offer ${heading} to agents`}
              checked={tool.exposed}
              disabled={busy}
              onChange={e => onChange({ exposed: e.target.checked, sideEffects: tool.sideEffects })}
            />
            Offer to agents
          </label>
        </div>
      )}
    </li>
  )
}

export function McpToolPicker({
  serverId,
  title,
  canRefresh,
}: {
  serverId: string
  title: string
  /** The service has a connection to ask: without one, "Check for new tools" cannot work. */
  canRefresh: boolean
}) {
  const { data, isLoading } = useMcpTools(serverId)
  const refresh = useRefreshMcpTools(serverId)
  const update = useUpdateMcpTools(serverId)
  const busy = refresh.isPending || update.isPending
  if (isLoading || !data) return <SectionPanelSkeleton rows={2} />
  const tools = data.tools
  return (
    <section aria-labelledby={`tools-${serverId}`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 id={`tools-${serverId}`} className="text-sm font-semibold">
            What agents can use
          </h4>
          <p className="text-sm text-muted">
            {data.fetchedAt
              ? `Checked ${timeAgo(data.fetchedAt)}. Nothing is offered until you switch it on.`
              : 'Nothing is offered until you switch it on.'}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-ghost pointer-coarse:min-h-11"
          disabled={busy || !canRefresh}
          title={canRefresh ? undefined : `Connect ${title} first`}
          onClick={() => refresh.mutate()}
        >
          <ArrowPathIcon className="size-4" aria-hidden />
          {refresh.isPending ? 'Checking…' : 'Check for new tools'}
        </button>
      </div>
      {tools.length === 0 ? (
        <p className="text-sm text-muted">
          {data.fetchedAt
            ? `${title} has no tools to offer.`
            : `Connect ${title}, then check for new tools to see what it can do.`}
        </p>
      ) : (
        <ul className="divide-y divide-[color:var(--border-subtle)]">
          {tools.map(tool => (
            <ToolRow
              key={tool.name}
              tool={tool}
              busy={busy}
              onChange={change => update.mutate({ tools: [{ name: tool.name, ...change }] })}
            />
          ))}
        </ul>
      )}
      {data.missing.length > 0 && (
        <p className="text-sm text-muted">
          {data.missing.length === 1
            ? 'One tool you chose is no longer listed by the service. It stays off unless the service lists it again.'
            : `${data.missing.length} tools you chose are no longer listed by the service. They stay off unless it lists them again.`}
        </p>
      )}
    </section>
  )
}
