/**
 * Settings → Domains. One panel per installed unit (the app's own domains, then plugins as the API
 * lists them) with the groups granted a role inside it, and the data it reads from other units.
 *
 * A grant only RAISES a role inside one unit, and only for that unit's own permissions: core
 * screens (documents, people, settings) keep the organisation role. With no grants nobody's access
 * changes, which the page says rather than showing an empty table.
 *
 * `dependsOn` is shown, never edited: it is declared in code, and a call along it is not gated by
 * the other unit's grants. Granting a unit therefore also exposes what it chooses to show of the
 * units it reads from, and the panel says so in those words.
 *
 * `manage Group` (admin+), like the Groups tab; changes save at once with no success toast.
 */
import { ArrowLongRightIcon, PuzzlePieceIcon, TrashIcon } from '@heroicons/react/24/outline'
import type { DomainGrant, DomainGrantRole, DomainUnit } from '@rocketflare/shared/domain-grants'
import { DOMAIN_GRANT_ROLES } from '@rocketflare/shared/domain-grants'
import type { Group } from '@rocketflare/shared/groups'
import { useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, SectionPanel, SectionPanelSkeleton } from '@/ui/components/shared'
import {
  useDomainGrants,
  useRemoveDomainGrant,
  useSetDomainGrant,
} from '@/ui/hooks/useDomainGrants'
import { useGroups } from '@/ui/hooks/useGroups'
import { settingsTabPath } from './tabs'

const ROLE_LABELS: Record<DomainGrantRole, string> = { member: 'Member', admin: 'Admin' }

/** "a", "a and b", "a, b and c". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export default function DomainAccessSettings() {
  const grants = useDomainGrants()
  const groups = useGroups()

  if (grants.isLoading) {
    return (
      <div className="space-y-4">
        <SectionPanelSkeleton rows={3} />
        <SectionPanelSkeleton rows={3} />
      </div>
    )
  }

  const units = grants.data?.units ?? []
  const items = grants.data?.items ?? []
  const allGroups = groups.data?.items ?? []

  if (units.length === 0) {
    return (
      <SectionPanel>
        <EmptyState
          icon={PuzzlePieceIcon}
          message="No domains or plugins installed"
          description="Once the app has a domain or a plugin, you can give groups a role inside it here."
        />
      </SectionPanel>
    )
  }

  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-secondary">
        {items.length === 0
          ? 'No group has a role in any domain yet, so everyone keeps their organisation role everywhere. '
          : ''}
        Granting a group <span className="font-medium">Admin</span> of a domain makes its people
        administrators inside that domain only. Their role everywhere else, including documents,
        people and settings, stays the same.
      </p>
      {units.map(unit => (
        <UnitPanel
          key={unit.id}
          unit={unit}
          units={units}
          grants={items.filter(g => g.domain === unit.id)}
          groups={allGroups}
          groupsLoading={groups.isLoading}
        />
      ))}
    </div>
  )
}

function UnitPanel({
  unit,
  units,
  grants,
  groups,
  groupsLoading,
}: {
  unit: DomainUnit
  units: readonly DomainUnit[]
  grants: DomainGrant[]
  groups: Group[]
  groupsLoading: boolean
}) {
  const readBy = units.filter(u => u.dependsOn.includes(unit.id)).map(u => u.id)
  return (
    <SectionPanel
      flush
      title={unit.id}
      description={unit.kind === 'domain' ? 'App domain' : 'Plugin'}
    >
      <section aria-label={`${unit.id} access`}>
        {(unit.dependsOn.length > 0 || readBy.length > 0) && (
          <ul className="space-y-1 px-5 pb-3 text-sm" aria-label={`${unit.id} data flows`}>
            {unit.dependsOn.length > 0 && (
              <li className="flex items-start gap-2">
                <ArrowLongRightIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                <span>
                  {unit.id} reads from {joinNames(unit.dependsOn)}. Granting {unit.id} also exposes
                  what it shows of {joinNames(unit.dependsOn)}.
                </span>
              </li>
            )}
            {readBy.length > 0 && (
              <li className="flex items-start gap-2">
                <ArrowLongRightIcon className="mt-0.5 h-4 w-4 shrink-0 rotate-180 text-muted" />
                <span>
                  {joinNames(readBy)} {readBy.length === 1 ? 'reads' : 'read'} from {unit.id}.
                </span>
              </li>
            )}
          </ul>
        )}

        {grants.length === 0 ? (
          <div className="px-5">
            <EmptyState
              size="sm"
              message="No groups granted"
              description={`Everyone keeps their organisation role in ${unit.id}.`}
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
      </section>
    </SectionPanel>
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
