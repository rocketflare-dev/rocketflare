/**
 * How chat and agents may use each tool of one AI tool connection, as Claude's connector
 * permissions are: one dense list, one choice per tool.
 *
 * - A one-line head: "Tools", how many are on, and Check for new tools. Under it, while the
 *   organisation's setting overrides the tools' own choices ("every tool asks first", or off), a
 *   muted note says so.
 * - Two groups, always visible under their headings, "Read-only tools" then "Tools that change
 *   things", each A to Z; a long group shows its first tools and Show more. Each header carries the
 *   same choice as its rows, reading "Mixed" when they differ; choosing there sets every tool in the
 *   group (shown or not) in ONE request. A tool that can never be used sits last, greyed,
 *   with the reason.
 * - A row: the tool's name, its description on one line (the whole of it on hover and in the
 *   opened row), and its choice: Always allow, Needs approval or Off. A click anywhere on the row
 *   but its choice opens it (its name and description are one button, stretched over the row);
 *   the chevron at the end shows which way. The rare correction of what the service says it does
 *   ("treat as changing things") is inside the opened row, and moves the tool to the other group.
 * - A row carries no label that would repeat down the list. An icon, explained on hover and focus,
 *   shows only where the reader would otherwise miss something: a tool set to Always allow that
 *   asks first anyway under the organisation's setting.
 *
 * A tool that changes things set to Always allow, alone or with its group, is confirmed first:
 * the AI could then change data without asking anyone. So is any tool whose author wrote a warning,
 * shown under those words every time Always allow is chosen. Every change is one save, and the controls
 * wait for it, so two quick changes never cross.
 *
 * **With `connectionId` the same list is a person's own** (My connections): the organisation's choice is
 * where each tool starts, and the person sets any of the three for their own account. A tool that
 * follows the organisation's choice shows nothing more. One they set shows a "your own choice" icon and
 * a way back to the organisation's setting (and above the list, a way back for all). One the
 * organisation turned Off shows Off with a lock and cannot be chosen. There is no "Check for new tools"
 * and no correction of what a tool does: those are the admin's.
 *
 * **With `declared` the list is an integration's the code declares**, saved on its installation: the
 * same choices, and no "Check for new tools", for the code says which there are. With `own`
 * it is a person's own (My connections): the choices they may make are those of `connectionId`. One whose
 * tools are the app's own code (`appTools`) has nothing to correct either.
 */

import {
  ArrowPathIcon,
  ArrowUturnLeftIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExclamationTriangleIcon,
  HandRaisedIcon,
  LockClosedIcon,
  NoSymbolIcon,
  UserIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import type {
  IntegrationDeclaredTools,
  IntegrationMcpMyTool,
  IntegrationMcpServerPolicy,
  IntegrationMcpServerTool,
  IntegrationMcpSideEffects,
  IntegrationMcpToolApproval,
  UpdateIntegrationMcpMyToolsRequest,
  UpdateIntegrationMcpToolsRequest,
} from '@rocketflare/kit-contracts/integrations'
import { MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import {
  type ComponentType,
  type ReactNode,
  type SVGProps,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { timeAgo } from '../../display/format'
import {
  ASKING_LEAVES_OTHER_APPS_WORDS,
  ASKS_ANYWAY_WORDS,
  ASKS_IN_RUNS_WORDS,
  ASKS_SOMETIMES_WORDS,
  allowWritesWords,
  approvalLabel,
  BACK_TO_ORGANISATION_LABEL,
  backToOrganisationWords,
  LOCKED_BY_ORGANISATION_WORDS,
  MCP_APPROVAL_CHOICES,
  MCP_TOOL_GROUPS,
  MIXED_LABEL,
  MY_TOOLS_HELP,
  organisationChoseSentence,
  ownChoiceWords,
  policyOverrideNote,
  TOOL_PROBLEM_WORDS,
  TURN_ON_TOOLS_LABEL,
  toolHeading,
  toolsTurnedOffWords,
} from '../../display/mcp'
import {
  useUpdateIntegrationInstallation,
  useUpdateMyIntegrationTools,
} from '../../hooks/useIntegrations'
import {
  useMcpServerTools,
  useMyMcpTools,
  useRefreshMcpTools,
  useResetMyMcpTools,
  useUpdateMcpPolicy,
  useUpdateMcpTools,
  useUpdateMyMcpTools,
} from '../../hooks/useMcpServers'
import { usePermissions } from '../../hooks/usePermissions'
import { LINK_ROW, ROW_LINK } from '../agents/rowLink'
import { instanceOf } from '../permissions/AbilityContext'
import { ConfirmModal, EmptyState, SectionPanelSkeleton, ShowMore } from '../shared'
import { CardSection, ROWS_CLASS } from './CardSection'

type Change = UpdateIntegrationMcpToolsRequest['tools'][number]

/** How many tools a group shows before "Show more": one line each, so more than a log's few. */
const GROUP_INITIAL = 8

/**
 * A tool as the list shows it. In a person's own list `approval` is what they see (their own
 * choice, else the organisation's), `floor` the organisation's, `own` theirs.
 */
type PickerTool = Omit<IntegrationMcpServerTool, 'inputSchema'> & {
  floor?: IntegrationMcpToolApproval
  own?: IntegrationMcpMyTool['mine']
  /** Always allow is only where it starts, for chat: an agent run asks until an admin chooses. */
  asksInRuns?: true
  /** Needs approval is only where it starts, before some uses: chosen, it asks before every one. */
  asksSometimes?: true
  /** What its author wants read before Always allow. */
  warning?: string
}
/** Its choice may be made again: it says more than where the tool starts. */
const startsHalfway = (tool: PickerTool) => Boolean(tool.asksInRuns || tool.asksSometimes)
type SetTools = (
  tools: readonly PickerTool[],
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
const serviceSays = (tool: PickerTool): IntegrationMcpSideEffects =>
  tool.readOnlyHint === true ? 'read' : 'write'

const byName = (a: PickerTool, b: PickerTool) => toolHeading(a).localeCompare(toolHeading(b))

/**
 * A row's icon with its words in a tooltip, on hover and on keyboard focus; the same words are
 * the focused element's accessible name. `children` is that one focusable element.
 */
function Hint({ words, children }: { words: string; children: ReactNode }) {
  return (
    <span className="tooltip tooltip-left flex shrink-0" data-tip={words}>
      {children}
    </span>
  )
}

/** An icon that only explains: focusable, so a keyboard reaches its words too. */
function HintIcon({
  words,
  icon: Icon,
}: {
  words: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
}) {
  return (
    <Hint words={words}>
      <span
        role="img"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: focus is how a keyboard reads the icon's words
        tabIndex={0}
        aria-label={words}
        className="flex size-6 items-center justify-center rounded-[var(--radius-control)] text-muted"
      >
        <Icon className="size-4" aria-hidden />
      </span>
    </Hint>
  )
}

/**
 * The compact choice on a row or a group header: its icon and label, and a menu of the three.
 * `value` null reads "Mixed". The menu closes on a choice, on Escape and on a click elsewhere.
 */
function ApprovalMenu({
  value,
  label,
  busy,
  again = false,
  onChoose,
}: {
  value: IntegrationMcpToolApproval | null
  /** What the control is about, for a screen reader: "Search issues", "Every read-only tool". */
  label: string
  busy: boolean
  /** The choice shown may be made again: it says more than where the tool starts. */
  again?: boolean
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
        className={`btn btn-sm btn-outline w-36 justify-between sm:w-44 gap-1.5 px-2.5 font-normal pointer-coarse:min-h-11 ${
          value === 'off' ? 'text-muted' : ''
        }`}
        aria-label={`${label}: ${shown}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menu : undefined}
        disabled={busy}
        onClick={() => setOpen(o => !o)}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {Icon && <Icon className="size-4 shrink-0" aria-hidden />}
          <span className="truncate">{shown}</span>
        </span>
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
                  if (again || choice.value !== value) onChoose(choice.value)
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
 * One tool, one dense line: its name and its description cut to a line, which together are the
 * button that opens the row (stretched over the whole row, so a click anywhere but the choice
 * opens it), any icon the row needs, its choice, and a chevron showing whether it is open.
 */
function ToolRow({
  tool,
  title,
  busy,
  asksAnyway,
  fixed,
  onChoose,
  onCorrect,
  onBack,
}: {
  tool: PickerTool
  title: string
  busy: boolean
  /** The organisation's setting makes every tool ask first. */
  asksAnyway: boolean
  /** What it does is the app's own word (`appTools`), and not the admin's to correct. */
  fixed: boolean
  onChoose: (approval: IntegrationMcpToolApproval) => void
  onCorrect: (sideEffects: IntegrationMcpSideEffects | null) => void
  /** A person's own list: this tool back to the organisation's choice. */
  onBack: () => void
}) {
  const [open, setOpen] = useState(false)
  const heading = toolHeading(tool)
  const corrected = tool.sideEffects !== null && tool.sideEffects !== serviceSays(tool)
  const other: IntegrationMcpSideEffects = tool.effectiveSideEffects === 'read' ? 'write' : 'read'
  const panel = `tool-${tool.name}-about`
  const floor = tool.floor
  const personal = floor !== undefined
  // The organisation turned it off: it is shown off and there is nothing to choose.
  const locked = floor === 'off'
  return (
    <li className="py-0.5">
      <div
        className={`${LINK_ROW} -mx-2 flex min-h-9 items-center gap-3 rounded-[var(--radius-control)] px-2 py-1 pointer-coarse:min-h-11`}
      >
        <button
          type="button"
          className={`${ROW_LINK} flex min-w-0 flex-1 items-center gap-3 text-left`}
          aria-label={`More about ${heading}`}
          aria-expanded={open}
          aria-controls={panel}
          title={tool.description?.slice(0, 500) ?? heading}
          onClick={() => setOpen(o => !o)}
        >
          <span className="min-w-0 flex-1 truncate text-sm font-medium sm:w-56 sm:flex-none">
            {heading}
          </span>
          <span className="hidden min-w-0 flex-1 truncate text-sm text-muted sm:block">
            {tool.description}
          </span>
        </button>
        {/* Positioned after the row's button, so it sits above its stretched overlay: a click here never opens the row. */}
        <div className="relative flex shrink-0 items-center gap-1.5">
          {asksAnyway && tool.approval === 'allow' && (
            <HintIcon words={ASKS_ANYWAY_WORDS} icon={HandRaisedIcon} />
          )}
          {!asksAnyway && tool.asksInRuns && (
            <HintIcon words={ASKS_IN_RUNS_WORDS} icon={HandRaisedIcon} />
          )}
          {tool.asksSometimes && <HintIcon words={ASKS_SOMETIMES_WORDS} icon={HandRaisedIcon} />}
          {locked ? (
            <Hint words={LOCKED_BY_ORGANISATION_WORDS}>
              <span
                role="img"
                // biome-ignore lint/a11y/noNoninteractiveTabindex: focus is how a keyboard reads why it is locked
                tabIndex={0}
                aria-label={`${heading}: ${approvalLabel('off')}. ${LOCKED_BY_ORGANISATION_WORDS}`}
                className="flex h-8 w-36 items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-sm text-muted sm:w-44"
              >
                <LockClosedIcon className="size-4 shrink-0" aria-hidden />
                {approvalLabel('off')}
              </span>
            </Hint>
          ) : (
            <>
              {personal && tool.own && (
                <>
                  <HintIcon words={ownChoiceWords(floor)} icon={UserIcon} />
                  <Hint words={backToOrganisationWords(floor)}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-square text-muted pointer-coarse:min-h-11"
                      aria-label={backToOrganisationWords(floor)}
                      disabled={busy}
                      onClick={onBack}
                    >
                      <ArrowUturnLeftIcon className="size-4" aria-hidden />
                    </button>
                  </Hint>
                </>
              )}
              <ApprovalMenu
                value={tool.approval}
                label={heading}
                busy={busy}
                again={startsHalfway(tool)}
                onChoose={onChoose}
              />
            </>
          )}
        </div>
        <span className="flex w-6 shrink-0 justify-center text-muted" aria-hidden>
          <ChevronRightIcon className={`size-4 transition-transform ${open ? 'rotate-90' : ''}`} />
        </span>
      </div>
      {open && (
        <div id={panel} className="surface-inset mt-1.5 mb-0.5 space-y-2 px-3 py-2 text-sm">
          {tool.description ? (
            <p className="max-h-64 overflow-y-auto whitespace-pre-wrap text-secondary">
              {tool.description}
            </p>
          ) : (
            <p className="text-muted">{`${title} gives no description of this tool.`}</p>
          )}
          {personal && floor && <p className="text-muted">{organisationChoseSentence(floor)}</p>}
          {fixed && (
            <p className="text-muted">
              {tool.effectiveSideEffects === 'read' ? 'It only reads.' : 'It can change things.'}
            </p>
          )}
          {!personal && !fixed && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
              <span>
                {corrected
                  ? `You set it to ${tool.effectiveSideEffects === 'read' ? 'only reading' : 'changing things'}.`
                  : `${title} says it ${tool.effectiveSideEffects === 'read' ? 'only reads' : 'can change things'}.`}
              </span>
              <button
                type="button"
                className="btn btn-xs btn-outline pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => onCorrect(other)}
              >
                {other === 'write' ? 'Treat as changing things' : 'Treat as only reading'}
              </button>
              {tool.sideEffects !== null && (
                <button
                  type="button"
                  className="btn btn-xs btn-outline pointer-coarse:min-h-11"
                  disabled={busy}
                  onClick={() => onCorrect(null)}
                >
                  {`Go by what ${title} says`}
                </button>
              )}
            </div>
          )}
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
  fixed,
  onSet,
  onCorrect,
  onBack,
  personal,
}: {
  label: string
  /** How the group's choice names its tools, for a screen reader: "Every read-only tool". */
  every: string
  tools: readonly PickerTool[]
  title: string
  busy: boolean
  asksAnyway: boolean
  fixed: boolean
  onSet: SetTools
  onCorrect: (tool: PickerTool, sideEffects: IntegrationMcpSideEffects | null) => void
  onBack: (tool: PickerTool) => void
  /** A person's own list: the group's choice sets only what the organisation left open. */
  personal: boolean
}) {
  // Tools the organisation turned off are not the person's to set, so they do not count here.
  const adjustable = personal ? tools.filter(t => t.floor !== 'off') : tools
  const first = adjustable[0]?.approval ?? null
  const same = adjustable.every(t => t.approval === first) ? first : null
  return (
    <div>
      <div className="flex min-h-9 items-center gap-3 border-b border-[color:var(--border-strong)] pb-2">
        <h3 className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 text-sm font-semibold">
          <span className="whitespace-nowrap">{label}</span>
          <span className="font-normal text-muted tabular-nums">{tools.length}</span>
        </h3>
        {adjustable.length > 0 ? (
          <ApprovalMenu
            value={same}
            label={every}
            busy={busy}
            onChoose={approval =>
              onSet(
                adjustable.filter(t => t.approval !== approval || startsHalfway(t)),
                approval,
                false
              )
            }
          />
        ) : (
          <span className="w-0" aria-hidden />
        )}
        {/* Lines the group's choice up with the rows' choices, which have a chevron after them. */}
        <span className="w-6 shrink-0" aria-hidden />
      </div>
      <ShowMore items={tools} initial={GROUP_INITIAL} noun={label.toLowerCase()}>
        {shown => (
          <ul aria-label={label} className={ROWS_CLASS}>
            {shown.map(tool => (
              <ToolRow
                key={tool.name}
                tool={tool}
                title={title}
                busy={busy}
                asksAnyway={asksAnyway}
                fixed={fixed}
                onChoose={approval => onSet([tool], approval, true)}
                onCorrect={sideEffects => onCorrect(tool, sideEffects)}
                onBack={() => onBack(tool)}
              />
            ))}
          </ul>
        )}
      </ShowMore>
    </div>
  )
}

export function McpToolPicker({
  serverId = '',
  title,
  heading = 'Tools',
  canRefresh = false,
  policy,
  connectionId,
  declared,
}: {
  /** The AI tool connection; absent with `declared`. */
  serverId?: string
  title: string
  /** The panel's own heading, where a card has several. */
  heading?: string
  /** The service has a connection to ask: without one, "Check for new tools" cannot work. */
  canRefresh?: boolean
  /** The organisation's setting, which may override every tool's own choice. */
  policy: IntegrationMcpServerPolicy
  /** The reader's own connection: the list is theirs to set, for themselves. */
  connectionId?: string
  /** `prefix` goes before each name that is saved: the product, where the integration has several. */
  declared?: {
    integrationId: string
    list: IntegrationDeclaredTools
    prefix?: string
    /** On My connections: the reader sets it for the account they connected. */
    own?: boolean
  }
}) {
  const personal = connectionId !== undefined || declared?.own === true
  const adminTools = useMcpServerTools(serverId, !personal && !declared)
  const myTools = useMyMcpTools(connectionId ?? '', personal && !declared)
  const refresh = useRefreshMcpTools(serverId)
  const serverUpdate = useUpdateMcpTools(serverId)
  const installationUpdate = useUpdateIntegrationInstallation()
  const mineUpdate = useUpdateMyMcpTools(connectionId ?? '')
  const mineDeclared = useUpdateMyIntegrationTools()
  const mineReset = useResetMyMcpTools(connectionId ?? '')
  const isLoading = declared ? false : personal ? myTools.isLoading : adminTools.isLoading
  const theirs = declared?.list ?? myTools.data
  const data: { fetchedAt: Date | null; missing: string[]; tools: PickerTool[] } | undefined =
    personal
      ? theirs && {
          fetchedAt: theirs.fetchedAt,
          missing: [],
          tools: theirs.tools.map(
            ({ mine = null, ...t }): PickerTool => ({
              ...t,
              floor: t.approval,
              own: mine,
              approval: mine ?? t.approval,
              // Their own Always allow is for agent runs too.
              ...(mine && { asksInRuns: undefined, asksSometimes: undefined }),
            })
          ),
        }
      : (declared?.list ?? adminTools.data)
  /** Changes that let a tool that changes things run without asking, until the admin confirms. */
  const [confirming, setConfirming] = useState<{
    changes: Change[]
    tool: string | null
    count: number
    reads: boolean
    warnings: string[]
  } | null>(null)
  const saving =
    serverUpdate.isPending ||
    installationUpdate.isPending ||
    mineUpdate.isPending ||
    mineDeclared.isPending
  const busy = refresh.isPending || saving || mineReset.isPending
  if (isLoading) return <SectionPanelSkeleton rows={2} />
  // A person's own list the service would not give (nothing of theirs to choose): no list.
  if (!data) return null
  if (personal && data.tools.length === 0) return null
  const tools = data.tools
  const usable = tools.filter(t => t.problem === null)
  const reads = usable.filter(t => t.effectiveSideEffects === 'read').sort(byName)
  const writes = usable.filter(t => t.effectiveSideEffects === 'write').sort(byName)
  const refused = tools.filter(t => t.problem !== null).sort(byName)
  const on = usable.filter(t => t.approval !== 'off').length
  const rule = personal ? (myTools.data?.policy ?? policy) : policy
  // An integration's own page says it over all of its tools (`ToolsTurnedOff`).
  const note = declared && !personal && rule === 'off' ? null : policyOverrideNote(rule, personal)
  const asksAnyway = rule === 'trusted_only'
  const fixed = declared?.list.appTools === true
  const anyOwn = tools.some(t => t.own)
  const nameOf = (name: string) => `${declared?.prefix ?? ''}${name}`
  /** `null`: back to the organisation's choice. */
  const saveOwn = (changes: UpdateIntegrationMcpMyToolsRequest['tools']) => {
    if (changes.length === 0) return
    const done = { onSuccess: () => setConfirming(null) }
    if (declared) {
      const tools = changes.map(change => ({ ...change, name: nameOf(change.name) }))
      mineDeclared.mutate({ integrationId: declared.integrationId, body: { tools } }, done)
    } else mineUpdate.mutate({ tools: changes }, done)
  }
  const save = (changes: Change[]) => {
    if (changes.length === 0) return
    const done = { onSuccess: () => setConfirming(null) }
    if (personal) {
      // The organisation's choice again is none of their own, but where it only asks sometimes.
      const same = new Map(tools.map(t => [t.name, t.asksSometimes ? undefined : t.floor]))
      saveOwn(
        changes.map(({ name, approval = 'ask' }) => ({
          name,
          approval: approval === same.get(name) ? null : approval,
        }))
      )
    } else if (declared) {
      const tools = Object.fromEntries(changes.map(({ name, ...change }) => [nameOf(name), change]))
      installationUpdate.mutate(
        { integrationId: declared.integrationId, body: { policy: { tools } } },
        done
      )
    } else serverUpdate.mutate({ tools: changes }, done)
  }
  const set: SetTools = (chosen, approval, single) => {
    const changes = chosen.map(t => ({ name: t.name, approval }))
    // Going back to what the organisation already allows is no new risk to confirm.
    const risky =
      approval === 'allow'
        ? chosen.filter(t => t.effectiveSideEffects === 'write' && t.floor !== 'allow')
        : []
    const warned = approval === 'allow' ? chosen.filter(t => t.warning) : []
    const asked = risky.length > 0 ? risky : warned
    const first = asked[0]
    if (first) {
      setConfirming({
        changes,
        tool: single ? toolHeading(first) : null,
        count: asked.length,
        reads: risky.length === 0,
        warnings: [...new Set(warned.flatMap(t => t.warning ?? []))],
      })
    } else save(changes)
  }
  const words = confirming
    ? allowWritesWords(title, confirming.tool, confirming.count, confirming.reads)
    : null
  const group = (label: string, every: string, list: PickerTool[]) =>
    list.length > 0 && (
      <Group
        label={label}
        every={every}
        tools={list}
        title={title}
        busy={busy}
        asksAnyway={asksAnyway}
        fixed={fixed}
        personal={personal}
        onSet={set}
        onCorrect={(tool, sideEffects) => save([{ name: tool.name, sideEffects }])}
        onBack={tool => saveOwn([{ name: tool.name, approval: null }])}
      />
    )
  const headAction = personal ? (
    anyOwn && (
      <button
        type="button"
        className="btn btn-sm btn-outline pointer-coarse:min-h-11"
        disabled={busy}
        onClick={() =>
          declared
            ? saveOwn(tools.filter(t => t.own).map(({ name }) => ({ name, approval: null })))
            : mineReset.mutate()
        }
      >
        {BACK_TO_ORGANISATION_LABEL}
      </button>
    )
  ) : declared ? undefined : (
    <button
      type="button"
      className="btn btn-sm btn-outline gap-1.5 pointer-coarse:min-h-11"
      disabled={busy || !canRefresh}
      title={canRefresh ? undefined : `Connect ${title} first`}
      onClick={() => refresh.mutate()}
    >
      <ArrowPathIcon className="size-4" aria-hidden />
      {refresh.isPending ? 'Checking…' : 'Check for new tools'}
    </button>
  )
  return (
    <CardSection
      title={
        <>
          {heading}
          {usable.length > 0 && (
            <span className="ml-2 text-sm font-normal text-muted tabular-nums">
              {on} of {usable.length} on
            </span>
          )}
        </>
      }
      description={
        personal
          ? MY_TOOLS_HELP
          : `Choose how chat and agents may use each tool.${fixed ? ` ${ASKING_LEAVES_OTHER_APPS_WORDS}` : ''}${data.fetchedAt ? ` Checked ${timeAgo(data.fetchedAt)}.` : ''}`
      }
      actions={headAction}
    >
      {note && tools.length > 0 && <p className="text-sm text-muted">{note}</p>}

      {tools.length === 0 ? (
        <EmptyState
          size="sm"
          icon={WrenchScrewdriverIcon}
          message={data.fetchedAt || fixed ? `${title} has no tools to offer.` : 'No tools yet'}
          description={
            data.fetchedAt || fixed
              ? undefined
              : `Connect ${title}, then check for new tools to see what it can do.`
          }
        />
      ) : (
        <div className="space-y-8">
          {group(MCP_TOOL_GROUPS.read, 'Every read-only tool', reads)}
          {group(MCP_TOOL_GROUPS.write, 'Every tool that changes things', writes)}
          {refused.length > 0 && (
            <div>
              <h3 className="flex min-h-9 items-center border-b border-[color:var(--border-strong)] pb-2 text-sm font-semibold">
                {MCP_TOOL_GROUPS.refused}
              </h3>
              <ShowMore
                items={refused}
                initial={GROUP_INITIAL}
                noun={MCP_TOOL_GROUPS.refused.toLowerCase()}
              >
                {shown => (
                  <ul aria-label={MCP_TOOL_GROUPS.refused} className={ROWS_CLASS}>
                    {shown.map(tool => (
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
                )}
              </ShowMore>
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
        message={
          <div className="space-y-2">
            <p>{words?.message}</p>
            {confirming?.warnings.map(warning => (
              <p key={warning}>{warning}</p>
            ))}
          </div>
        }
        confirmText={words?.confirm ?? 'Always allow'}
        confirmButtonClass="btn-warning"
        isLoading={saving}
        onCancel={() => setConfirming(null)}
        onConfirm={() => confirming && save(confirming.changes)}
      />
    </CardSection>
  )
}

/**
 * Over an integration's tools on its Settings page, while the organisation has AI tool connections
 * turned off: the integration may be on and connected, and still nobody gets a tool. It says so, with
 * the button that turns them on for whoever the role matrix lets change that setting (the reserved
 * `mcp` integration), and whom to ask for anyone else.
 */
export function ToolsTurnedOff({ title }: { title: string }) {
  const { can } = usePermissions()
  const update = useUpdateMcpPolicy()
  const mayChange = can('update', instanceOf('Integration', { integrationId: MCP_INTEGRATION_ID }))
  const words = toolsTurnedOffWords(title)
  return (
    <div
      role="group"
      aria-label={words.what}
      className="surface-inset flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[var(--radius-control)] px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-3 text-sm">
        <ExclamationTriangleIcon className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
        <div className="max-w-prose space-y-1">
          <p className="font-medium">{words.what}</p>
          <p className="text-secondary">{mayChange ? words.turnOn : words.ask}</p>
        </div>
      </div>
      {mayChange && (
        <button
          type="button"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={update.isPending}
          onClick={() => update.mutate('any')}
        >
          {TURN_ON_TOOLS_LABEL}
        </button>
      )}
    </div>
  )
}
