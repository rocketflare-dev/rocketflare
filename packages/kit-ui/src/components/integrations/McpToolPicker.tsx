/**
 * What chat and agents may use of one AI tool connection, as one compact list.
 *
 * - A one-line head: "Tools", how many are on, and Check for new tools.
 * - Two groups, "Only read" then "Can change things", each A to Z, each with a count and ONE switch
 *   that turns the whole group on or off. A tool that can never be used sits last, greyed, with
 *   the reason.
 * - A row: the tool's name, its description on one line, and its switch. The rare correction of
 *   what the service says it does ("treat as changing things") is in the row's small menu, and
 *   moves the tool to the other group.
 *
 * Nothing is on until an admin turns it on. Every change is one save, and the controls wait for
 * it, so two quick changes never cross.
 */
import {
  ArrowPathIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
} from '@heroicons/react/24/outline'
import type {
  IntegrationMcpServerTool,
  IntegrationMcpSideEffects,
} from '@rocketflare/kit-contracts/integrations'
import { useState } from 'react'
import { timeAgo } from '../../display/format'
import { TOOL_PROBLEM_WORDS, toolHeading } from '../../display/mcp'
import { useMcpTools, useRefreshMcpTools, useUpdateMcpTools } from '../../hooks/useMcpServers'
import { SectionPanelSkeleton } from '../shared'

type Change = { name: string; exposed: boolean; sideEffects: IntegrationMcpSideEffects | null }

/** What the service itself says the tool does: a write unless it says it only reads. */
const serviceSays = (tool: IntegrationMcpServerTool): IntegrationMcpSideEffects =>
  tool.readOnlyHint === true ? 'read' : 'write'

const byName = (a: IntegrationMcpServerTool, b: IntegrationMcpServerTool) =>
  toolHeading(a).localeCompare(toolHeading(b))

/** A tool's switch, with its state in words beside it: On or Off. */
function OnOff({
  checked,
  label,
  busy,
  onChange,
}: {
  checked: boolean
  label: string
  busy: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className="flex shrink-0 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="toggle toggle-sm toggle-primary"
        aria-label={label}
        checked={checked}
        disabled={busy}
        onChange={e => onChange(e.target.checked)}
      />
      <span className={`w-6 ${checked ? 'font-medium' : 'text-muted'}`} aria-hidden>
        {checked ? 'On' : 'Off'}
      </span>
    </label>
  )
}

/**
 * One tool, one dense line: its name, an (i) that opens what it does, and On or Off. The rare
 * correction of what the service says it does sits inside the (i), and moves the tool to the other
 * group.
 */
function ToolRow({
  tool,
  title,
  busy,
  onChange,
}: {
  tool: IntegrationMcpServerTool
  title: string
  busy: boolean
  onChange: (change: Change) => void
}) {
  const [open, setOpen] = useState(false)
  const heading = toolHeading(tool)
  const corrected = tool.sideEffects !== null && tool.sideEffects !== serviceSays(tool)
  const other: IntegrationMcpSideEffects = tool.effectiveSideEffects === 'read' ? 'write' : 'read'
  const panel = `tool-${tool.name}-about`
  const set = (sideEffects: IntegrationMcpSideEffects | null) =>
    onChange({ name: tool.name, exposed: tool.exposed, sideEffects })
  return (
    <li className="py-1">
      <div className="flex items-center gap-2">
        <p className="min-w-0 truncate text-sm">{heading}</p>
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-circle shrink-0 text-muted pointer-coarse:min-h-11"
          aria-label={`About ${heading}`}
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen(o => !o)}
        >
          <InformationCircleIcon className="size-4" aria-hidden />
        </button>
        {corrected && <span className="shrink-0 text-xs text-muted">changed by you</span>}
        <span className="flex-1" />
        <OnOff
          checked={tool.exposed}
          label={`Let chat and agents use ${heading}`}
          busy={busy}
          onChange={on => onChange({ name: tool.name, exposed: on, sideEffects: tool.sideEffects })}
        />
      </div>
      {open && (
        <div id={panel} className="surface-inset mt-1 mb-1.5 space-y-2 px-3 py-2 text-sm">
          {tool.description ? (
            <p className="whitespace-pre-wrap text-secondary">{tool.description}</p>
          ) : (
            <p className="text-muted">{`${title} gives no description of this tool.`}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
            <span>
              {corrected
                ? `You set it to ${tool.effectiveSideEffects === 'read' ? 'only reading' : 'changing things'}.`
                : `${title} says it ${tool.effectiveSideEffects === 'read' ? 'only reads' : 'can change things'}.`}
            </span>
            <button
              type="button"
              className="link link-hover"
              disabled={busy}
              onClick={() => set(other)}
            >
              {other === 'write' ? 'Treat as changing things' : 'Treat as only reading'}
            </button>
            {tool.sideEffects !== null && (
              <button
                type="button"
                className="link link-hover"
                disabled={busy}
                onClick={() => set(null)}
              >
                {`Go by what ${title} says`}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

function Group({
  label,
  every,
  tools,
  title,
  busy,
  onChange,
}: {
  label: string
  /** How the group's switch names its tools: "every tool that only reads". */
  every: string
  tools: readonly IntegrationMcpServerTool[]
  title: string
  busy: boolean
  onChange: (changes: Change[]) => void
}) {
  const on = tools.filter(t => t.exposed).length
  const all = on === tools.length
  return (
    <div>
      <div className="flex items-center gap-3 border-b border-[color:var(--border-subtle)] pb-1.5">
        <h5 className="flex-1 text-sm font-semibold">
          {label}
          <span className="ml-2 font-normal text-muted tabular-nums">
            {on} of {tools.length} on
          </span>
        </h5>
        <label className="flex items-center gap-2 text-sm text-muted">
          {all ? 'All on' : 'Turn all on'}
          <input
            type="checkbox"
            className="toggle toggle-sm"
            aria-label={`${all ? 'Turn off' : 'Turn on'} ${every}`}
            checked={all}
            ref={el => {
              if (el) el.indeterminate = on > 0 && !all
            }}
            disabled={busy}
            onChange={() =>
              onChange(
                tools
                  .filter(t => t.exposed === all)
                  .map(t => ({ name: t.name, exposed: !all, sideEffects: t.sideEffects }))
              )
            }
          />
        </label>
      </div>
      <ul aria-label={label}>
        {tools.map(tool => (
          <ToolRow
            key={tool.name}
            tool={tool}
            title={title}
            busy={busy}
            onChange={change => onChange([change])}
          />
        ))}
      </ul>
    </div>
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
  const reads = usable.filter(t => t.effectiveSideEffects === 'read').sort(byName)
  const writes = usable.filter(t => t.effectiveSideEffects === 'write').sort(byName)
  const refused = tools.filter(t => t.problem !== null).sort(byName)
  const on = usable.filter(t => t.exposed).length
  const save = (changes: Change[]) => {
    if (changes.length > 0) update.mutate({ tools: changes })
  }
  return (
    <section aria-labelledby={`tools-${serverId}`} className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h4 id={`tools-${serverId}`} className="text-sm font-semibold">
            Tools
            {usable.length > 0 && (
              <span className="ml-2 font-normal text-muted tabular-nums">
                {on} of {usable.length} on
              </span>
            )}
          </h4>
          <p className="text-sm text-muted">
            Chat and agents use only the tools you turn on.
            {data.fetchedAt && ` Checked ${timeAgo(data.fetchedAt)}.`}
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
        <div className="space-y-5">
          {reads.length > 0 && (
            <Group
              label="Only read"
              every="every tool that only reads"
              tools={reads}
              title={title}
              busy={busy}
              onChange={save}
            />
          )}
          {writes.length > 0 && (
            <Group
              label="Can change things"
              every="every tool that can change things"
              tools={writes}
              title={title}
              busy={busy}
              onChange={save}
            />
          )}
          {refused.length > 0 && (
            <div>
              <h5 className="border-b border-[color:var(--border-subtle)] pb-1.5 text-sm font-semibold">
                Cannot be used
              </h5>
              <ul
                aria-label="Cannot be used"
                className="divide-y divide-[color:var(--border-subtle)]"
              >
                {refused.map(tool => (
                  <li key={tool.name} className="py-2.5 text-muted">
                    <p className="truncate text-sm font-medium">{toolHeading(tool)}</p>
                    {tool.problem && (
                      <p className="flex items-start gap-2 text-sm">
                        <ExclamationTriangleIcon
                          className="mt-0.5 size-4 shrink-0 text-warning"
                          aria-hidden
                        />
                        <span>{TOOL_PROBLEM_WORDS[tool.problem]}</span>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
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
