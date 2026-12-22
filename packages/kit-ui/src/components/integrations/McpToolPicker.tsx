/**
 * How chat and agents may use each tool of one AI tool connection, as Claude's connector
 * permissions are: one dense list, one choice per tool.
 *
 * - A one-line head: "Tools", how many are on, and Check for new tools. Under it, while the
 *   organisation's setting overrides the tools' own choices ("every tool asks first", or off), a
 *   muted note says so.
 * - Two collapsible groups, "Read-only tools" then "Tools that change things", each A to Z. Each
 *   header carries the same choice as its rows, reading "Mixed" when they differ; choosing there
 *   sets every tool in the group in ONE request. A tool that can never be used sits last, greyed,
 *   with the reason.
 * - A row: the tool's name, its description on one line (the whole of it on hover and in the
 *   opened row), and its choice: Always allow, Needs approval or Off. The rare correction of what
 *   the service says it does ("treat as changing things") is inside the opened row, and moves the
 *   tool to the other group.
 *
 * A tool that changes things set to Always allow, alone or with its group, is confirmed first:
 * the AI could then change data without asking anyone. Every change is one save, and the controls
 * wait for it, so two quick changes never cross.
 */
import {
  ArrowPathIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExclamationTriangleIcon,
  HandRaisedIcon,
  NoSymbolIcon,
} from '@heroicons/react/24/outline'
import type {
  IntegrationMcpServerPolicy,
  IntegrationMcpServerTool,
  IntegrationMcpSideEffects,
  IntegrationMcpToolApproval,
  UpdateIntegrationMcpToolsRequest,
} from '@rocketflare/kit-contracts/integrations'
import { type ComponentType, type SVGProps, useEffect, useId, useRef, useState } from 'react'
import { timeAgo } from '../../display/format'
import {
  ASKS_ANYWAY_LABEL,
  allowWritesWords,
  approvalLabel,
  MCP_APPROVAL_CHOICES,
  MCP_TOOL_GROUPS,
  MIXED_LABEL,
  policyOverrideNote,
  TOOL_PROBLEM_WORDS,
  toolHeading,
} from '../../display/mcp'
import { useMcpTools, useRefreshMcpTools, useUpdateMcpTools } from '../../hooks/useMcpServers'
import { ConfirmModal, SectionPanelSkeleton } from '../shared'

type Change = UpdateIntegrationMcpToolsRequest['tools'][number]
type SetTools = (
  tools: readonly IntegrationMcpServerTool[],
  approval: IntegrationMcpToolApproval,
  /** One row's choice, not its group's: the confirmation names the tool. */
  single: boolean
) => void

const APPROVAL_ICONS: Record<IntegrationMcpToolApproval, ComponentType<SVGProps<SVGSVGElement>>> = {
  allow: CheckCircleIcon,
  ask: HandRaisedIcon,
  off: NoSymbolIcon,
}

/** What the service itself says the tool does: a write unless it says it only reads. */
const serviceSays = (tool: IntegrationMcpServerTool): IntegrationMcpSideEffects =>
  tool.readOnlyHint === true ? 'read' : 'write'

const byName = (a: IntegrationMcpServerTool, b: IntegrationMcpServerTool) =>
  toolHeading(a).localeCompare(toolHeading(b))

/**
 * The compact choice on a row or a group header: its icon and label, and a menu of the three.
 * `value` null reads "Mixed". The menu closes on a choice, on Escape and on a click elsewhere.
 */
function ApprovalMenu({
  value,
  label,
  busy,
  onChoose,
}: {
  value: IntegrationMcpToolApproval | null
  /** What the control is about, for a screen reader: "Search issues", "Every read-only tool". */
  label: string
  busy: boolean
  onChoose: (approval: IntegrationMcpToolApproval) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const menu = useId()
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const Icon = value ? APPROVAL_ICONS[value] : null
  const shown = value ? approvalLabel(value) : MIXED_LABEL
  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        className={`btn btn-ghost btn-sm gap-1.5 px-2 font-normal pointer-coarse:min-h-11 ${
          value === 'off' ? 'text-muted' : ''
        }`}
        aria-label={`${label}: ${shown}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menu : undefined}
        disabled={busy}
        onClick={() => setOpen(o => !o)}
      >
        {Icon && <Icon className="size-4 shrink-0" aria-hidden />}
        <span>{shown}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted" aria-hidden />
      </button>
      {open && (
        <div
          id={menu}
          role="menu"
          aria-label={label}
          className="popover-surface absolute right-0 z-50 mt-1 w-64 space-y-0.5 p-1.5"
        >
          {MCP_APPROVAL_CHOICES.map(choice => {
            const ChoiceIcon = APPROVAL_ICONS[choice.value]
            return (
              <button
                key={choice.value}
                type="button"
                role="menuitemradio"
                aria-checked={value === choice.value}
                className="nav-item flex w-full items-start gap-2 px-2.5 py-1.5 text-left text-sm pointer-coarse:min-h-11"
                onClick={() => {
                  setOpen(false)
                  if (choice.value !== value) onChoose(choice.value)
                }}
              >
                <ChoiceIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{choice.label}</span>
                  <span className="block text-muted">{choice.help}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * One tool, one dense line: its name, its description cut to a line, its choice, and a chevron
 * that opens the whole description and the correction of what it does.
 */
function ToolRow({
  tool,
  title,
  busy,
  asksAnyway,
  onChoose,
  onCorrect,
}: {
  tool: IntegrationMcpServerTool
  title: string
  busy: boolean
  /** The organisation's setting makes every tool ask first. */
  asksAnyway: boolean
  onChoose: (approval: IntegrationMcpToolApproval) => void
  onCorrect: (sideEffects: IntegrationMcpSideEffects | null) => void
}) {
  const [open, setOpen] = useState(false)
  const heading = toolHeading(tool)
  const corrected = tool.sideEffects !== null && tool.sideEffects !== serviceSays(tool)
  const other: IntegrationMcpSideEffects = tool.effectiveSideEffects === 'read' ? 'write' : 'read'
  const panel = `tool-${tool.name}-about`
  return (
    <li className="py-1">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 truncate text-sm sm:w-56 sm:flex-none" title={heading}>
          {heading}
        </p>
        <p
          className="hidden min-w-0 flex-1 truncate text-sm text-muted sm:block"
          title={tool.description ?? undefined}
        >
          {tool.description}
        </p>
        {asksAnyway && tool.approval === 'allow' && (
          <span className="shrink-0 text-xs text-muted">{ASKS_ANYWAY_LABEL}</span>
        )}
        <ApprovalMenu value={tool.approval} label={heading} busy={busy} onChoose={onChoose} />
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-circle shrink-0 text-muted pointer-coarse:min-h-11"
          aria-label={`More about ${heading}`}
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen(o => !o)}
        >
          <ChevronRightIcon
            className={`size-4 transition-transform ${open ? 'rotate-90' : ''}`}
            aria-hidden
          />
        </button>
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
              onClick={() => onCorrect(other)}
            >
              {other === 'write' ? 'Treat as changing things' : 'Treat as only reading'}
            </button>
            {tool.sideEffects !== null && (
              <button
                type="button"
                className="link link-hover"
                disabled={busy}
                onClick={() => onCorrect(null)}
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
  asksAnyway,
  onSet,
  onCorrect,
}: {
  label: string
  /** How the group's choice names its tools, for a screen reader: "Every read-only tool". */
  every: string
  tools: readonly IntegrationMcpServerTool[]
  title: string
  busy: boolean
  asksAnyway: boolean
  onSet: SetTools
  onCorrect: (tool: IntegrationMcpServerTool, sideEffects: IntegrationMcpSideEffects | null) => void
}) {
  const [open, setOpen] = useState(true)
  const list = useId()
  const first = tools[0]?.approval ?? null
  const same = tools.every(t => t.approval === first) ? first : null
  return (
    <div>
      <div className="flex items-center gap-3 border-b border-[color:var(--border-subtle)] pb-1">
        <h5 className="min-w-0 flex-1">
          <button
            type="button"
            className="flex items-center gap-1.5 text-sm font-semibold pointer-coarse:min-h-11"
            aria-expanded={open}
            aria-controls={list}
            onClick={() => setOpen(o => !o)}
          >
            {label}
            <span className="font-normal text-muted tabular-nums">{tools.length}</span>
            <ChevronDownIcon
              className={`size-4 text-muted transition-transform ${open ? '' : '-rotate-90'}`}
              aria-hidden
            />
          </button>
        </h5>
        <ApprovalMenu
          value={same}
          label={every}
          busy={busy}
          onChoose={approval =>
            onSet(
              tools.filter(t => t.approval !== approval),
              approval,
              false
            )
          }
        />
        {/* Lines the group's choice up with the rows' choices, which have a chevron after them. */}
        <span className="w-6 shrink-0" aria-hidden />
      </div>
      <ul id={list} aria-label={label} hidden={!open}>
        {tools.map(tool => (
          <ToolRow
            key={tool.name}
            tool={tool}
            title={title}
            busy={busy}
            asksAnyway={asksAnyway}
            onChoose={approval => onSet([tool], approval, true)}
            onCorrect={sideEffects => onCorrect(tool, sideEffects)}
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
  policy,
}: {
  serverId: string
  title: string
  /** The service has a connection to ask: without one, "Check for new tools" cannot work. */
  canRefresh: boolean
  /** The organisation's setting, which may override every tool's own choice. */
  policy: IntegrationMcpServerPolicy
}) {
  const { data, isLoading } = useMcpTools(serverId)
  const refresh = useRefreshMcpTools(serverId)
  const update = useUpdateMcpTools(serverId)
  /** Changes that let a tool that changes things run without asking, until the admin confirms. */
  const [confirming, setConfirming] = useState<{
    changes: Change[]
    tool: string | null
    count: number
  } | null>(null)
  const busy = refresh.isPending || update.isPending
  if (isLoading || !data) return <SectionPanelSkeleton rows={2} />
  const tools = data.tools
  const usable = tools.filter(t => t.problem === null)
  const reads = usable.filter(t => t.effectiveSideEffects === 'read').sort(byName)
  const writes = usable.filter(t => t.effectiveSideEffects === 'write').sort(byName)
  const refused = tools.filter(t => t.problem !== null).sort(byName)
  const on = usable.filter(t => t.approval !== 'off').length
  const note = policyOverrideNote(policy)
  const asksAnyway = policy === 'trusted_only'
  const save = (changes: Change[]) => {
    if (changes.length > 0) update.mutate({ tools: changes })
  }
  const set: SetTools = (chosen, approval, single) => {
    const changes = chosen.map(t => ({ name: t.name, approval }))
    const risky = approval === 'allow' ? chosen.filter(t => t.effectiveSideEffects === 'write') : []
    const first = risky[0]
    if (first) {
      setConfirming({ changes, tool: single ? toolHeading(first) : null, count: risky.length })
    } else save(changes)
  }
  const words = confirming ? allowWritesWords(title, confirming.tool, confirming.count) : null
  const group = (label: string, every: string, list: IntegrationMcpServerTool[]) =>
    list.length > 0 && (
      <Group
        label={label}
        every={every}
        tools={list}
        title={title}
        busy={busy}
        asksAnyway={asksAnyway}
        onSet={set}
        onCorrect={(tool, sideEffects) => save([{ name: tool.name, sideEffects }])}
      />
    )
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
            Choose how chat and agents may use each tool.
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

      {note && tools.length > 0 && <p className="text-sm text-muted">{note}</p>}

      {tools.length === 0 ? (
        <p className="text-sm text-muted">
          {data.fetchedAt
            ? `${title} has no tools to offer.`
            : `Connect ${title}, then check for new tools to see what it can do.`}
        </p>
      ) : (
        <div className="space-y-5">
          {group(MCP_TOOL_GROUPS.read, 'Every read-only tool', reads)}
          {group(MCP_TOOL_GROUPS.write, 'Every tool that changes things', writes)}
          {refused.length > 0 && (
            <div>
              <h5 className="border-b border-[color:var(--border-subtle)] pb-1.5 text-sm font-semibold">
                {MCP_TOOL_GROUPS.refused}
              </h5>
              <ul
                aria-label={MCP_TOOL_GROUPS.refused}
                className="divide-y divide-[color:var(--border-subtle)]"
              >
                {refused.map(tool => (
                  <li key={tool.name} className="py-2 text-muted">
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
            ? 'One tool you chose is no longer listed by the service. It is not used unless the service lists it again.'
            : `${data.missing.length} tools you chose are no longer listed by the service. They are not used unless it lists them again.`}
        </p>
      )}
      <ConfirmModal
        isOpen={confirming !== null}
        title={words?.title ?? ''}
        message={words?.message ?? ''}
        confirmText={words?.confirm ?? 'Always allow'}
        confirmButtonClass="btn-warning"
        isLoading={update.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() =>
          confirming &&
          update.mutate({ tools: confirming.changes }, { onSuccess: () => setConfirming(null) })
        }
      />
    </section>
  )
}
