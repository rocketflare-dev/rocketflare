/**
 * Settings → Domains. A left sub-nav (`DomainNav`: Overview, then the app's domains, then
 * plugins as the API lists them) and, beside it, the one view it selects, kept in `?unit=` so a
 * unit is linkable and the back button works:
 *
 * - **Overview** (no `unit`): the data-flow diagram (`DomainFlows`, readers first, an arrow per
 *   `dependsOn`) and a short summary — which units are off, which have grants, which have a
 *   lowered budget. Selecting a chip in the diagram opens that unit.
 * - **Agents and tools** (`view=inventory`): the unit inventory (`UnitInventory.tsx`) — every
 *   unit's agents and tools, their computed autonomy tier, egress and the trifecta.
 * - **One unit**: its organisation-wide controls, its data flows in words, the groups granted a
 *   role inside it, and its budget.
 *
 * A grant only RAISES a role inside one unit, and only for that unit's own permissions: core
 * screens (documents, people, settings) keep the organisation role. With no grants nobody's access
 * changes, which the page says rather than showing an empty table.
 *
 * `dependsOn` is shown, never edited: it is declared in code, and a call along it is not gated by
 * the other unit's grants. Granting a unit therefore also exposes what it chooses to show of the
 * units it reads from, and the view says so in those words, each unit named a link to its own.
 *
 * The controls are who may open it (everyone, or only the granted groups and the organisation's
 * admins) and the kill switch, which stops it for everyone. Turning off a unit others read from
 * asks first and names them, because their calls into it stop too.
 *
 * The BUDGET is what the unit's runs and its own chat may spend per day and how many of its runs
 * may be active at once. The ceiling comes from code and the deployment; the organisation may only
 * lower it here (`/api/budget-overrides`, `manage AiConfig`).
 *
 * `manage Group` (admin+), like the Groups tab; changes save at once with no success toast.
 */
import { ArrowLongRightIcon, PuzzlePieceIcon, TrashIcon } from '@heroicons/react/24/outline'
import type { BudgetCaps, BudgetTarget } from '@rocketflare/kit-contracts/budgets'
import type {
  DomainAccess,
  DomainGrant,
  DomainGrantRole,
  DomainSettings,
  DomainUnit,
} from '@rocketflare/kit-contracts/org/domain-grants'
import { DOMAIN_GRANT_ROLES } from '@rocketflare/kit-contracts/org/domain-grants'
import type { Group } from '@rocketflare/kit-contracts/org/groups'
import {
  ConfirmModal,
  EmptyState,
  SectionPanel,
  SectionPanelSkeleton,
  SettingRow,
  SettingToggle,
} from '@rocketflare/kit-ui/components/shared'
import {
  useBudgetOverview,
  useRemoveBudgetOverride,
  useSetBudgetOverride,
} from '@rocketflare/kit-ui/hooks/useBudgetOverrides'
import {
  useDomainGrants,
  useRemoveDomainGrant,
  useSetDomainGrant,
  useUpdateDomainSettings,
} from '@rocketflare/kit-ui/hooks/useDomainGrants'
import { useGroups } from '@rocketflare/kit-ui/hooks/useGroups'
import { INVENTORY_VIEW, useUnitHref } from '@rocketflare/kit-ui/hooks/useUnitHref'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { DomainFlows } from './DomainFlows'
import { DomainNav, type UnitMarkers } from './DomainNav'
import { settingsTabPath } from './tabs'
import { InventoryView, UnitInventorySection } from './UnitInventory'

const ROLE_LABELS: Record<DomainGrantRole, string> = { member: 'Member', admin: 'Admin' }

/** The view a selection moves focus to when the control that chose it goes away. */
const VIEW_ID = 'domain-view'

/** "a", "a and b", "a, b and c". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** Like `joinNames`, each name a link to its unit. `onPick` runs before the link navigates. */
function UnitLinks({ ids, onPick }: { ids: readonly string[]; onPick: (id: string) => void }) {
  const href = useUnitHref()
  return (
    <>
      {ids.map((id, i) => (
        <Fragment key={id}>
          {i > 0 && (i === ids.length - 1 ? ' and ' : ', ')}
          <Link className="link" to={href(id)} onClick={() => onPick(id)}>
            {id}
          </Link>
        </Fragment>
      ))}
    </>
  )
}

const DEFAULT_SETTINGS = (domain: string): DomainSettings => ({
  domain,
  access: 'tenant',
  defaultAccess: 'tenant',
  enabled: true,
})

export default function DomainAccessSettings() {
  const grants = useDomainGrants()
  const groups = useGroups()
  const budgets = useBudgetOverview()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const href = useUnitHref()
  const [traced, setTraced] = useState<string | null>(null)
  const inventoryShown = params.get('view') === INVENTORY_VIEW
  const selected = inventoryShown ? null : params.get('unit')
  // A selection made from inside the view (a diagram chip, a unit named in a flow) unmounts the
  // control that made it; focus then moves to the new view rather than falling to the page.
  // `undefined` = no such selection pending; `null` = the overview.
  const focusView = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (focusView.current === undefined || focusView.current !== selected) return
    focusView.current = undefined
    document.getElementById(VIEW_ID)?.focus()
  }, [selected])
  const pick = (id: string | null) => {
    focusView.current = id
  }

  if (grants.isLoading) {
    return (
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
        <SectionPanelSkeleton rows={4} />
        <SectionPanelSkeleton rows={3} />
      </div>
    )
  }

  const units = grants.data?.units ?? []
  const items = grants.data?.items ?? []
  const settings = grants.data?.settings ?? []
  const allGroups = groups.data?.items ?? []

  if (units.length === 0) {
    // The built-in agents and tools still have an inventory with no unit installed.
    if (inventoryShown) return <InventoryView />
    return (
      <SectionPanel>
        <EmptyState
          icon={PuzzlePieceIcon}
          message="No domains or plugins installed"
          description="Once the app has a domain or a plugin, you can give groups a role inside it here."
          action={
            <Link className="btn btn-sm" to={href({ view: INVENTORY_VIEW })}>
              Agents and tools
            </Link>
          }
        />
      </SectionPanel>
    )
  }

  const offUnits = new Set(settings.filter(s => !s.enabled).map(s => s.domain))
  const budgetOf = (id: string) =>
    budgets.data?.targets.find(t => t.scope === 'domain' && t.key === id)
  const markers = (id: string): UnitMarkers => ({
    off: offUnits.has(id),
    grants: items.filter(g => g.domain === id).length,
    budgetLowered: Boolean(budgetOf(id)?.override),
  })
  const unit = selected ? units.find(u => u.id === selected) : undefined

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
      <DomainNav
        units={units}
        selected={selected}
        markers={markers}
        traced={traced}
        inventory={inventoryShown}
      />
      <div id={VIEW_ID} tabIndex={-1} className="min-w-0 space-y-4 focus:outline-none">
        {inventoryShown ? (
          <InventoryView />
        ) : selected === null ? (
          <Overview
            units={units}
            offUnits={offUnits}
            markers={markers}
            anyGrant={items.length > 0}
            traced={traced}
            onTrace={setTraced}
            onSelect={id => {
              pick(id)
              setTraced(null)
              navigate(href(id))
            }}
            onPick={pick}
          />
        ) : unit ? (
          <UnitView
            key={unit.id}
            unit={unit}
            units={units}
            settings={settings.find(s => s.domain === unit.id) ?? DEFAULT_SETTINGS(unit.id)}
            grants={items.filter(g => g.domain === unit.id)}
            groups={allGroups}
            groupsLoading={groups.isLoading}
            budget={budgetOf(unit.id)}
            onPick={pick}
          />
        ) : (
          <SectionPanel>
            <EmptyState
              icon={PuzzlePieceIcon}
              message={`No domain or plugin called ${selected}`}
              description="It may have been removed or renamed. Pick one from the list, or go back to the overview."
              action={
                <Link className="btn btn-sm" to={href(null)} onClick={() => pick(null)}>
                  Overview
                </Link>
              }
            />
          </SectionPanel>
        )}
      </div>
    </div>
  )
}

function Overview({
  units,
  offUnits,
  markers,
  anyGrant,
  traced,
  onTrace,
  onSelect,
  onPick,
}: {
  units: readonly DomainUnit[]
  offUnits: ReadonlySet<string>
  markers: (id: string) => UnitMarkers
  anyGrant: boolean
  traced: string | null
  onTrace: (id: string | null) => void
  onSelect: (id: string) => void
  onPick: (id: string | null) => void
}) {
  const words = useOrgWords()
  const domains = units.filter(u => u.kind === 'domain').length
  const plugins = units.length - domains
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const ids = (test: (m: UnitMarkers) => boolean) =>
    units.filter(u => test(markers(u.id))).map(u => u.id)
  const facts = [
    { label: `Off for the ${words.organisation}`, ids: ids(m => m.off) },
    { label: 'Groups with a role', ids: ids(m => m.grants > 0) },
    { label: 'Budget lowered', ids: ids(m => m.budgetLowered) },
  ].filter(f => f.ids.length > 0)

  return (
    <>
      <SectionPanel
        title="Overview"
        description={[
          domains > 0 && count(domains, 'app domain', 'app domains'),
          plugins > 0 && count(plugins, 'plugin', 'plugins'),
        ]
          .filter(Boolean)
          .join(' and ')}
      >
        <p className="max-w-prose text-sm text-secondary">
          {anyGrant
            ? ''
            : `No group has a role in any domain yet, so everyone keeps their ${words.organisation} role everywhere. `}
          Granting a group <span className="font-medium">Admin</span> of a domain makes its people
          administrators inside that domain only. Their role everywhere else, including documents,
          people and settings, stays the same.
        </p>
        {facts.length > 0 && (
          <dl className="mt-4 space-y-1.5 border-t border-[var(--border-subtle)] pt-4 text-sm">
            {facts.map(f => (
              <div key={f.label} className="flex flex-wrap gap-x-2">
                <dt className="text-secondary">{f.label}:</dt>
                <dd>
                  <UnitLinks ids={f.ids} onPick={onPick} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </SectionPanel>
      <DomainFlows
        units={units}
        offUnits={offUnits}
        active={traced}
        onActive={onTrace}
        onSelect={onSelect}
      />
    </>
  )
}

function UnitView({
  unit,
  units,
  settings,
  grants,
  groups,
  groupsLoading,
  budget,
  onPick,
}: {
  unit: DomainUnit
  units: readonly DomainUnit[]
  settings: DomainSettings
  grants: DomainGrant[]
  groups: Group[]
  groupsLoading: boolean
  budget?: BudgetTarget
  onPick: (id: string | null) => void
}) {
  const words = useOrgWords()
  const readBy = units.filter(u => u.dependsOn.includes(unit.id)).map(u => u.id)
  const kind = unit.kind === 'domain' ? 'App domain' : 'Plugin'
  return (
    <SectionPanel flush title={unit.id} description={settings.enabled ? kind : `${kind} · Off`}>
      <section aria-label={`${unit.id} access`}>
        <UnitControls unit={settings} readBy={readBy} />

        <div className="border-t border-[var(--border-subtle)] px-5 py-4">
          <h3 className="text-sm font-medium">Data flows</h3>
          {unit.dependsOn.length === 0 && readBy.length === 0 ? (
            <p className="mt-1 text-sm text-secondary">
              {unit.id} reads from no other unit, and none reads from it.
            </p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm" aria-label={`${unit.id} data flows`}>
              {unit.dependsOn.length > 0 && (
                <li className="flex items-start gap-2">
                  <ArrowLongRightIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <span>
                    {unit.id} reads from <UnitLinks ids={unit.dependsOn} onPick={onPick} />.
                    Granting {unit.id} also exposes what it shows of {joinNames(unit.dependsOn)}.
                  </span>
                </li>
              )}
              {readBy.length > 0 && (
                <li className="flex items-start gap-2">
                  <ArrowLongRightIcon className="mt-0.5 h-4 w-4 shrink-0 rotate-180 text-muted" />
                  <span>
                    <UnitLinks ids={readBy} onPick={onPick} />{' '}
                    {readBy.length === 1 ? 'reads' : 'read'} from {unit.id}.
                  </span>
                </li>
              )}
            </ul>
          )}
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <h3 className="px-5 pb-2 text-sm font-medium">Groups with a role</h3>
          {grants.length === 0 ? (
            <div className="px-5">
              <EmptyState
                size="sm"
                message="No groups granted"
                description={`Everyone keeps their ${words.organisation} role in ${unit.id}.`}
              />
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Role</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {grants.map(grant => (
                  <GrantRow key={grant.groupId} grant={grant} />
                ))}
              </tbody>
            </table>
          )}

          <AddGrantForm
            unitId={unit.id}
            groups={groups.filter(g => !grants.some(grant => grant.groupId === g.id))}
            hasGroups={groups.length > 0}
            groupsLoading={groupsLoading}
          />
        </div>
        {budget && <BudgetForm key={budgetFormKey(budget)} unitId={unit.id} target={budget} />}
        <UnitInventorySection unitId={unit.id} />
      </section>
    </SectionPanel>
  )
}

/** Who may open the unit, and the kill switch. Saved at once; turning off with readers asks first. */
function UnitControls({ unit, readBy }: { unit: DomainSettings; readBy: string[] }) {
  const update = useUpdateDomainSettings()
  const [confirmOff, setConfirmOff] = useState(false)
  const words = useOrgWords()
  const ACCESS_LABELS: Record<DomainAccess, string> = {
    tenant: `Everyone in the ${words.organisation}`,
    groups: 'Only granted groups',
  }
  const turn = (enabled: boolean) =>
    update.mutate({ domain: unit.domain, enabled }, { onSuccess: () => setConfirmOff(false) })
  const accessId = `domain-access-${unit.domain}`
  return (
    <div className="px-5 pb-2">
      <SettingRow
        label="Who can open it"
        htmlFor={accessId}
        description={
          unit.access === 'groups'
            ? `Only people in a group granted a role in ${unit.domain}, and the ${words.organisation}’s admins.`
            : `Everyone in the ${words.organisation} can use ${unit.domain}.`
        }
      >
        <select
          id={accessId}
          className="select select-sm select-bordered"
          value={unit.access}
          disabled={update.isPending}
          onChange={e =>
            update.mutate({ domain: unit.domain, access: e.target.value as DomainAccess })
          }
        >
          {(Object.keys(ACCESS_LABELS) as DomainAccess[]).map(mode => (
            <option key={mode} value={mode}>
              {ACCESS_LABELS[mode]}
              {mode === unit.defaultAccess ? ' (default)' : ''}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingToggle
        id={`domain-enabled-${unit.domain}`}
        label={`On for this ${words.organisation}`}
        description={
          unit.enabled
            ? `Turning ${unit.domain} off stops its pages, tools, agents and background work for everyone, admins included.`
            : `${unit.domain} is off: its pages, tools, agents and background work are stopped for everyone.`
        }
        checked={unit.enabled}
        disabled={update.isPending}
        onChange={on => (on || readBy.length === 0 ? turn(on) : setConfirmOff(true))}
      />
      <ConfirmModal
        isOpen={confirmOff}
        title={`Turn off ${unit.domain}?`}
        message={`${joinNames(readBy)} ${readBy.length === 1 ? 'reads' : 'read'} from ${unit.domain}. While it is off, ${readBy.length === 1 ? 'that part' : 'those parts'} of ${joinNames(readBy)} stop working too.`}
        confirmText="Turn off"
        confirmButtonClass="btn-error"
        isLoading={update.isPending}
        onCancel={() => setConfirmOff(false)}
        onConfirm={() => turn(false)}
      />
    </div>
  )
}

function GrantRow({ grant }: { grant: DomainGrant }) {
  const set = useSetDomainGrant()
  const remove = useRemoveDomainGrant()
  const busy = set.isPending || remove.isPending
  return (
    <tr>
      <td>
        <span className="font-medium">{grant.groupName}</span>
        <span className="ml-2 text-xs text-muted">{grant.groupTypeName}</span>
      </td>
      <td>
        <select
          className="select select-sm select-bordered"
          aria-label={`Role for ${grant.groupName} in ${grant.domain}`}
          value={grant.role}
          disabled={busy}
          onChange={e =>
            set.mutate({
              domain: grant.domain,
              groupId: grant.groupId,
              role: e.target.value as DomainGrantRole,
            })
          }
        >
          {DOMAIN_GRANT_ROLES.map(role => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </select>
      </td>
      <td className="whitespace-nowrap text-right">
        <button
          type="button"
          className="btn btn-ghost btn-xs text-error"
          aria-label={`Remove ${grant.groupName} from ${grant.domain}`}
          disabled={busy}
          onClick={() => remove.mutate({ domain: grant.domain, groupId: grant.groupId })}
        >
          <TrashIcon className="h-4 w-4" />
        </button>
      </td>
    </tr>
  )
}

function AddGrantForm({
  unitId,
  groups,
  hasGroups,
  groupsLoading,
}: {
  unitId: string
  groups: Group[]
  hasGroups: boolean
  groupsLoading: boolean
}) {
  const set = useSetDomainGrant()
  const [groupId, setGroupId] = useState('')
  const [role, setRole] = useState<DomainGrantRole>('admin')

  if (groupsLoading) return null
  if (!hasGroups) {
    return (
      <p className="px-5 pt-2 pb-5 text-sm text-secondary">
        To grant a role here, first{' '}
        <Link className="link" to={settingsTabPath('groups')}>
          create a group
        </Link>{' '}
        and put people in it.
      </p>
    )
  }
  if (groups.length === 0) {
    return (
      <p className="px-5 pt-2 pb-5 text-sm text-secondary">Every group has a role here already.</p>
    )
  }

  const selected = groups.some(g => g.id === groupId) ? groupId : ''
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selected) return
    set.mutate({ domain: unitId, groupId: selected, role }, { onSuccess: () => setGroupId('') })
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2 p-5 pt-4">
      <select
        className="select select-sm select-bordered min-w-48 flex-1"
        aria-label={`Group to grant in ${unitId}`}
        value={selected}
        onChange={e => setGroupId(e.target.value)}
      >
        <option value="">Choose a group</option>
        {groups.map(g => (
          <option key={g.id} value={g.id}>
            {g.name} ({g.typeName})
          </option>
        ))}
      </select>
      <select
        className="select select-sm select-bordered"
        aria-label={`Role to grant in ${unitId}`}
        value={role}
        onChange={e => setRole(e.target.value as DomainGrantRole)}
      >
        {DOMAIN_GRANT_ROLES.map(r => (
          <option key={r} value={r}>
            {ROLE_LABELS[r]}
          </option>
        ))}
      </select>
      <button
        type="submit"
        className="btn btn-sm btn-primary"
        disabled={!selected || set.isPending}
      >
        Grant
      </button>
    </form>
  )
}

const usdText = (usd: number) => `$${usd.toFixed(2)}`

/** "$5.00 a day · 3 runs at once", or "no cap". */
function capsText(caps: BudgetCaps): string {
  const parts = [
    caps.dailyCostUsd !== null && `${usdText(caps.dailyCostUsd)} a day`,
    caps.maxActiveRuns !== null && `${caps.maxActiveRuns} runs at once`,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'no cap'
}

/** Re-seeds the inputs whenever the saved override changes. */
const budgetFormKey = (t: BudgetTarget) =>
  `${t.key}:${t.override?.dailyCostUsd ?? ''}:${t.override?.maxActiveRuns ?? ''}`

function parseCap(text: string, integer: boolean): number | null | 'invalid' {
  if (text.trim() === '') return null
  const n = Number(text)
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) return 'invalid'
  return n
}

const above = (value: number | null | 'invalid', ceiling: number | null) =>
  typeof value === 'number' && ceiling !== null && value > ceiling

function BudgetForm({ unitId, target }: { unitId: string; target: BudgetTarget }) {
  const save = useSetBudgetOverride()
  const clear = useRemoveBudgetOverride()
  const [daily, setDaily] = useState(target.override?.dailyCostUsd?.toString() ?? '')
  const [active, setActive] = useState(target.override?.maxActiveRuns?.toString() ?? '')
  const busy = save.isPending || clear.isPending
  const dailyValue = parseCap(daily, false)
  const activeValue = parseCap(active, true)
  const invalid = dailyValue === 'invalid' || activeValue === 'invalid'
  const overLimit =
    above(dailyValue, target.ceiling.dailyCostUsd) ||
    above(activeValue, target.ceiling.maxActiveRuns)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (dailyValue === 'invalid' || activeValue === 'invalid' || overLimit) return
    if (dailyValue === null && activeValue === null) {
      if (target.override) clear.mutate({ scope: 'domain', key: unitId })
      return
    }
    save.mutate({
      scope: 'domain',
      key: unitId,
      values: { dailyCostUsd: dailyValue, maxActiveRuns: activeValue },
    })
  }

  return (
    <form
      onSubmit={submit}
      aria-label={`${unitId} budget`}
      className="space-y-3 border-t border-base-300 p-5"
    >
      <div className="text-sm">
        <p className="font-medium">Budget</p>
        <p className="text-secondary">
          In force: {capsText(target.effective)}. Today: {usdText(target.spentTodayUsd)} spent,{' '}
          {target.activeRuns} {target.activeRuns === 1 ? 'run' : 'runs'} active.
        </p>
        <p className="text-muted">
          The limit set in code and by the deployment is {capsText(target.ceiling)}. You can lower
          it here, never raise it.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span>Per day (USD)</span>
          <input
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            className="input input-sm input-bordered w-32"
            placeholder="No override"
            value={daily}
            onChange={e => setDaily(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>Runs at once</span>
          <input
            type="number"
            min={0}
            step="1"
            inputMode="numeric"
            className="input input-sm input-bordered w-32"
            placeholder="No override"
            value={active}
            onChange={e => setActive(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className="btn btn-sm btn-primary"
          disabled={busy || invalid || overLimit}
        >
          Save budget
        </button>
        {target.override && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => clear.mutate({ scope: 'domain', key: unitId })}
          >
            Remove override
          </button>
        )}
      </div>
      {overLimit && (
        <p className="text-sm text-error" role="alert">
          That is above the limit of {capsText(target.ceiling)}. An override can only lower it.
        </p>
      )}
    </form>
  )
}
