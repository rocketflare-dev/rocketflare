/**
 * Settings → Domains → Agents and tools: the unit inventory (`GET /api/agents/inventory`). For
 * the kit's core and every unit, its agents, its tools and the functions it publishes to other
 * units (with who calls each), with the autonomy tier each set computes to, any `maxAutonomy`,
 * egress and approval, and the trifecta for chat's and the agents' whole sets. The tier and the
 * trifecta are computed from the code, so the page says what to change in it instead; the one
 * thing an admin sets here is an autonomy LIMIT, which only lowers what the code allows — for one
 * agent or for every agent of the unit (`PUT|DELETE /api/agents/autonomy-limits/:scope/:key`).
 *
 * `InventoryView` is the whole list (its own sub-nav entry); `UnitInventorySection` is one unit's
 * part, shown inside that unit's view.
 */
import { ExclamationTriangleIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import {
  type AutonomyLimitScope,
  type AutonomyTier,
  exceedsAutonomy,
  type InventoryTool,
  type InventoryUnit,
  MAX_AUTONOMY_VALUES,
  type MaxAutonomy,
  type ToolSetAssessment,
} from '@rocketflare/kit-contracts/ai/governance'
import {
  EmptyState,
  SectionPanel,
  SectionPanelSkeleton,
} from '@rocketflare/kit-ui/components/shared'
import { useSetAutonomyLimit, useUnitInventory } from '@rocketflare/kit-ui/hooks/useUnitInventory'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'

const TIER_LABELS: Record<AutonomyTier, string> = {
  suggest: 'Suggest',
  approve: 'Approve',
  act: 'Act',
}

const TIER_HINTS: Record<AutonomyTier, string> = {
  suggest: 'Every tool only reads.',
  approve: 'Every tool that writes or sends data out asks a person first.',
  act: 'At least one tool writes or sends data out without asking.',
}

const TIER_BADGES: Record<AutonomyTier, string> = {
  suggest: 'badge-ghost',
  approve: 'badge-info',
  act: 'badge-warning',
}

function TierBadge({ tier }: { tier: AutonomyTier }) {
  return (
    <span className={`badge badge-sm ${TIER_BADGES[tier]}`} title={TIER_HINTS[tier]}>
      {TIER_LABELS[tier]}
    </span>
  )
}

/** The tier a single tool contributes to a set. */
function toolTier(t: InventoryTool): AutonomyTier {
  if (!t.writes && t.egress === false) return 'suggest'
  return t.approval === 'always' ? 'approve' : 'act'
}

function egressLabel(t: InventoryTool): string {
  if (t.egress === null) return 'Not answered (counted as yes)'
  return t.egress ? 'Yes' : 'No'
}

/**
 * How an egress tool answers the trifecta without a person: its source rule (which URLs it may
 * request) or its recorded acceptance, with the reason the code gives.
 */
function EgressAnswer({ t }: { t: InventoryTool }) {
  if (t.egressGuard) {
    const from = t.egressGuard.urlFrom.map(s => (s === 'user' ? 'the person' : s)).join(' or ')
    return (
      <span className="block text-xs text-muted">
        Only to a URL from {from}; any other asks a person in a run and is refused in chat
      </span>
    )
  }
  if (t.egressAccepted) {
    return <span className="block text-xs text-muted">Accepted: {t.egressAccepted}</span>
  }
  return null
}

const APPROVAL_LABELS: Record<InventoryTool['approval'], string> = {
  always: 'Always',
  conditional: 'Some calls',
  none: 'No',
}

/** Loosest first: each step down the list takes more away. */
const LIMIT_ORDER = [...MAX_AUTONOMY_VALUES].reverse()

const LIMIT_LABELS: Record<MaxAutonomy, string> = {
  approve: 'Ask before acting',
  suggest: 'Suggest only',
}

/**
 * This organisation's autonomy limit on one agent or one unit. `None` is what the code allows;
 * a value above the agent's own `maxAutonomy` is not offered (a limit only lowers).
 */
function LimitSelect({
  scope,
  target,
  value,
  ceiling,
  label,
}: {
  scope: AutonomyLimitScope
  target: string
  value: MaxAutonomy | null
  ceiling?: MaxAutonomy
  label: string
}) {
  const set = useSetAutonomyLimit()
  return (
    <select
      aria-label={label}
      className="select select-sm select-bordered"
      value={value ?? ''}
      disabled={set.isPending}
      onChange={e =>
        set.mutate({
          scope,
          key: target,
          maxAutonomy: (e.target.value || null) as MaxAutonomy | null,
        })
      }
    >
      <option value="">{ceiling ? 'As the code allows' : 'No limit'}</option>
      {LIMIT_ORDER.filter(v => !exceedsAutonomy(v, ceiling)).map(v => (
        <option key={v} value={v}>
          {LIMIT_LABELS[v]}
        </option>
      ))}
    </select>
  )
}

/** A refused trifecta for one set, in words, or nothing. */
function TrifectaNotice({ where, a }: { where: string; a: ToolSetAssessment }) {
  const words = useOrgWords()
  if (!a.trifecta.violated) return null
  return (
    <div role="alert" className="alert alert-warning alert-soft text-sm">
      <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span>
        {where} can read this {words.organisation}’s content ({a.trifecta.readers.join(', ')}) and
        send data out with nothing to answer for it ({a.trifecta.egress.join(', ')}), so those tools
        are refused: a planted instruction in a document could make them leak. The code fixes it — a
        source rule, a recorded acceptance or <code>requiresApproval</code> on each.
      </span>
    </div>
  )
}

function UnitTables({ unit }: { unit: InventoryUnit }) {
  const words = useOrgWords()
  return (
    <div className="space-y-3 pb-3">
      {unit.unreadable && (
        <p className="px-5 text-sm text-warning">
          Its tools could not be read ({unit.unreadable}), so they are missing below.
        </p>
      )}
      {unit.assessment.trifecta.violated && (
        <div className="px-5">
          <TrifectaNotice where={`${unit.id}’s tools`} a={unit.assessment} />
        </div>
      )}
      {unit.agents.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5">
          <p className="max-w-prose text-sm text-secondary">
            Limit for every agent of {unit.id} in this {words.organisation}.{' '}
            <em>Ask before acting</em> makes each tool that writes or sends data out wait for a
            person; <em>Suggest only</em> stops a run whose tools could act. Limits only lower what
            the code allows.
          </p>
          <LimitSelect
            scope="domain"
            target={unit.id}
            value={unit.tenantMaxAutonomy}
            label={`Autonomy limit for every agent of ${unit.id}`}
          />
        </div>
      )}
      {unit.agents.length > 0 && (
        <div className="overflow-x-auto">
          <table className="data-table" aria-label={`${unit.id} agents`}>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Offered tier</th>
                <th>Max autonomy</th>
                <th>{words.Organisation} limit</th>
                <th>Starts on</th>
              </tr>
            </thead>
            <tbody>
              {unit.agents.map(a => (
                <tr key={a.key}>
                  <td>
                    <div className="font-medium">{a.title}</div>
                    <code className="text-xs text-muted">{a.key}</code>
                  </td>
                  <td>
                    <TierBadge tier={a.offeredTier} />
                  </td>
                  <td className="text-secondary">
                    {a.maxAutonomy ? TIER_LABELS[a.maxAutonomy] : '—'}
                    {a.mayExceed && (
                      <span className="block text-xs text-warning">
                        Below what it is offered: refused if its loop uses them
                      </span>
                    )}
                  </td>
                  <td>
                    <LimitSelect
                      scope="agent"
                      target={a.key}
                      value={a.tenantMaxAutonomy}
                      {...(a.maxAutonomy && { ceiling: a.maxAutonomy })}
                      label={`Autonomy limit for ${a.title}`}
                    />
                  </td>
                  <td className="text-secondary">
                    {a.triggers.length > 0 ? a.triggers.join(', ') : 'On request'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unit.tools.length > 0 && (
        <div className="overflow-x-auto">
          <table className="data-table" aria-label={`${unit.id} tools`}>
            <thead>
              <tr>
                <th>Tool</th>
                <th>Tier</th>
                <th>Sends data out</th>
                <th>Asks first</th>
                <th>Offered on</th>
              </tr>
            </thead>
            <tbody>
              {unit.tools.map(t => (
                <tr key={t.name}>
                  <td>
                    <code className="text-sm">{t.name}</code>
                    <span className="block text-xs text-muted">
                      {[t.writes ? 'Writes' : 'Reads', t.readsContent ? 'returns content' : null]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </td>
                  <td>
                    <TierBadge tier={toolTier(t)} />
                  </td>
                  <td className={t.egress === null ? 'text-warning' : 'text-secondary'}>
                    {egressLabel(t)}
                    <EgressAnswer t={t} />
                  </td>
                  <td className="text-secondary">
                    {APPROVAL_LABELS[t.approval]}
                    {t.surfaces.includes('mcp') && t.mcpWithoutApproval && (
                      <span className="block text-xs text-muted">
                        Not over MCP: {t.mcpWithoutApproval}
                      </span>
                    )}
                  </td>
                  <td className="text-secondary">
                    {t.surfaces.length > 0 ? t.surfaces.join(', ') : 'Nowhere'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unit.publicFunctions.length > 0 && (
        <div className="overflow-x-auto">
          <table className="data-table" aria-label={`${unit.id} public functions`}>
            <thead>
              <tr>
                <th>Public function</th>
                <th>Called by</th>
              </tr>
            </thead>
            <tbody>
              {unit.publicFunctions.map(f => (
                <tr key={f.name}>
                  <td>
                    <code className="text-sm">{f.name}</code>
                  </td>
                  <td className="text-secondary">
                    {f.callers.length > 0 ? f.callers.join(', ') : 'No unit yet'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unit.agents.length === 0 && unit.tools.length === 0 && unit.publicFunctions.length === 0 && (
        <p className="px-5 text-sm text-secondary">
          {unit.id} contributes no agents, no tools and no public functions.
        </p>
      )}
    </div>
  )
}

/** One unit's agents and tools, inside its view on Settings → Domains. */
export function UnitInventorySection({ unitId }: { unitId: string }) {
  const inventory = useUnitInventory()
  const unit = inventory.data?.units.find(u => u.id === unitId)
  return (
    <section
      aria-label={`${unitId} agents and tools`}
      className="border-t border-[var(--border-subtle)] pt-4"
    >
      <h3 className="px-5 pb-2 text-sm font-medium">Agents, tools and public functions</h3>
      {inventory.isLoading ? (
        <p className="px-5 pb-4 text-sm text-secondary">Reading the inventory…</p>
      ) : unit ? (
        <UnitTables unit={unit} />
      ) : (
        <p className="px-5 pb-4 text-sm text-secondary">The inventory could not be read.</p>
      )}
    </section>
  )
}

/** Every unit's agents and tools, and the whole sets chat and agent runs are offered. */
export function InventoryView() {
  const inventory = useUnitInventory()
  if (inventory.isLoading) return <SectionPanelSkeleton rows={4} />
  const data = inventory.data
  if (!data) {
    return (
      <SectionPanel>
        <EmptyState
          icon={WrenchScrewdriverIcon}
          message="The inventory could not be read"
          description="Try again in a moment."
        />
      </SectionPanel>
    )
  }
  return (
    <>
      <SectionPanel
        title="Agents and tools"
        description="Read from the code, not declared: what each agent and tool can do, and how far a model may act through it."
      >
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {(['chat', 'agents'] as const).map(name => (
            <div key={name} className="space-y-1">
              <dt className="font-medium">{name === 'chat' ? 'Chat' : 'Agent runs'}</dt>
              <dd className="flex items-center gap-2 text-secondary">
                <TierBadge tier={data.surfaces[name].tier} />
                {data.surfaces[name].tools} tools offered
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-3 space-y-2">
          <TrifectaNotice where="Chat" a={data.surfaces.chat} />
          <TrifectaNotice where="An agent run" a={data.surfaces.agents} />
        </div>
        <p className="mt-3 text-xs text-muted">
          An MCP client is not judged here: it runs its own loop. An agent’s own tools are checked
          when its loop starts, and a run above its max autonomy is refused.
        </p>
      </SectionPanel>
      {data.units.map(u => (
        <SectionPanel
          key={u.id}
          flush
          title={u.id}
          description={
            u.kind === 'core' ? 'Built in' : u.kind === 'domain' ? 'App domain' : 'Plugin'
          }
        >
          <UnitTables unit={u} />
        </SectionPanel>
      ))}
    </>
  )
}
