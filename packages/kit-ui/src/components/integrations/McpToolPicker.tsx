/**
 * What chat and agents may use of one AI tool connection: its tools, each with the service's own
 * plain description, one choice of whether it only reads or can change things (what the service
 * says, unless the admin says otherwise), and an Allowed switch. Turn on all that only read, Turn on
 * all and Turn off all save every tool at once. A tool that can never be allowed is greyed with the
 * reason. Nothing is allowed until an admin switches it on. Every change is one save, and the
 * controls wait for it, so two quick changes never cross.
 */
import { ArrowPathIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import type {
  IntegrationMcpServerTool,
  IntegrationMcpSideEffects,
} from '@rocketflare/kit-contracts/integrations'
import { timeAgo } from '../../display/format'
import { EFFECT_LABELS, TOOL_PROBLEM_WORDS, toolHeading } from '../../display/mcp'
import { useMcpTools, useRefreshMcpTools, useUpdateMcpTools } from '../../hooks/useMcpServers'
import { SectionPanelSkeleton } from '../shared'

/** What the service itself says the tool does: a write unless it says it only reads. */
const serviceSays = (tool: IntegrationMcpServerTool): IntegrationMcpSideEffects =>
  tool.readOnlyHint === true ? 'read' : 'write'

function ToolRow({
  tool,
  title,
  busy,
  onChange,
}: {
  tool: IntegrationMcpServerTool
  title: string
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
          <label className="flex items-center gap-2 text-sm">
            <span className="sr-only">What {heading} does</span>
            <select
              className="select select-sm"
              aria-label={`What ${heading} does`}
              value={tool.sideEffects ?? ''}
              disabled={busy}
              onChange={e =>
                onChange({
                  exposed: tool.exposed,
                  sideEffects: e.target.value === '' ? null : (e.target.value as 'read' | 'write'),
                })
              }
            >
              <option value="">{`${EFFECT_LABELS[serviceSays(tool)]} (as ${title} says)`}</option>
              <option value="read">{EFFECT_LABELS.read}</option>
              <option value="write">{EFFECT_LABELS.write}</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="toggle toggle-sm"
              aria-label={`Let chat and agents use ${heading}`}
              checked={tool.exposed}
              disabled={busy}
              onChange={e => onChange({ exposed: e.target.checked, sideEffects: tool.sideEffects })}
            />
            Allowed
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
  const usable = tools.filter(t => t.problem === null)
  // One save for every tool whose switch changes; the override each has is kept.
  const setAll = (allowed: (tool: IntegrationMcpServerTool) => boolean) => {
    const changes = usable
      .filter(t => allowed(t) !== t.exposed)
      .map(t => ({ name: t.name, exposed: allowed(t), sideEffects: t.sideEffects }))
    if (changes.length > 0) update.mutate({ tools: changes })
  }
  return (
    <section aria-labelledby={`tools-${serverId}`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 id={`tools-${serverId}`} className="text-sm font-semibold">
            What chat and agents may use
          </h4>
          <p className="text-sm text-muted">
            {data.fetchedAt
              ? `Checked ${timeAgo(data.fetchedAt)}. A tool is used only once you allow it.`
              : 'A tool is used only once you allow it.'}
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
        <>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Allow tools">
            <button
              type="button"
              className="btn btn-sm btn-ghost pointer-coarse:min-h-11"
              disabled={busy || !usable.some(t => !t.exposed && t.effectiveSideEffects === 'read')}
              onClick={() => setAll(t => (t.effectiveSideEffects === 'read' ? true : t.exposed))}
            >
              Turn on all that only read
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost pointer-coarse:min-h-11"
              disabled={busy || usable.every(t => t.exposed)}
              onClick={() => setAll(() => true)}
            >
              Turn on all
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost pointer-coarse:min-h-11"
              disabled={busy || usable.every(t => !t.exposed)}
              onClick={() => setAll(() => false)}
            >
              Turn off all
            </button>
          </div>
          <ul className="divide-y divide-[color:var(--border-subtle)]">
            {tools.map(tool => (
              <ToolRow
                key={tool.name}
                tool={tool}
                title={title}
                busy={busy}
                onChange={change => update.mutate({ tools: [{ name: tool.name, ...change }] })}
              />
            ))}
          </ul>
        </>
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
