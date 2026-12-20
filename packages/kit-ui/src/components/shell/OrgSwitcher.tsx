/**
 * Header organisation switcher. Hidden entirely in `single` mode; in `multi` mode it lists
 * every membership and offers "Create organisation" when the session's `canCreateTenant` says
 * the server would allow it (not under IdP-managed tenancy, not while access is pending). `<details>/<summary>` dropdown per ui.md.
 */
import {
  BuildingOffice2Icon,
  CheckIcon,
  ChevronUpDownIcon,
  PlusIcon,
} from '@heroicons/react/24/outline'
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAuth } from '../../hooks/useAuth'
import { useOrgWords } from '../../kit-ui'
import { RoleBadge } from '../permissions/RoleBadge'
import { showToast } from '../shared/Toast'

export function OrgSwitcher() {
  const { status, tenant, tenants, tenancyMode, canCreateTenant, selectTenant } = useAuth()
  const navigate = useNavigate()
  const ref = useRef<HTMLDetailsElement>(null)
  const [switching, setSwitching] = useState<string | null>(null)
  const words = useOrgWords()

  const canCreate = tenancyMode === 'multi' && canCreateTenant
  // Nothing until the session has said which mode the server runs: `tenancyMode` reads 'multi'
  // before then, and a single-tenant app would flash "No organisation" while loading or signing out.
  if (status !== 'authenticated' || tenancyMode === 'single') return null
  // A global admin on /admin with no membership: say so instead of rendering a switcher with nothing
  // to switch (the header slot would otherwise be blank).
  if (!tenant) {
    return (
      <span className="text-sm text-muted inline-flex items-center gap-1.5 px-2">
        <BuildingOffice2Icon className="w-4 h-4 shrink-0" />
        No {words.organisation}
      </span>
    )
  }
  if (tenants.length < 2 && !canCreate) return null

  const close = () => ref.current?.removeAttribute('open')

  const switchTo = async (id: string) => {
    if (id === tenant.id) return close()
    setSwitching(id)
    try {
      await selectTenant(id)
      close()
      navigate('/', { replace: true })
    } catch {
      showToast(`Could not switch ${words.organisation}`, 'error')
    } finally {
      setSwitching(null)
    }
  }

  return (
    // Shrinks before the top bar's fixed controls do: the name truncates, the panel keeps its width.
    <details ref={ref} className="dropdown min-w-0">
      <summary
        className="btn btn-ghost btn-sm gap-1.5 w-full min-w-0 max-w-[8.5rem] sm:max-w-[14rem] font-medium list-none pointer-coarse:min-h-11"
        aria-label={`${words.Organisation}: ${tenant.name}`}
      >
        <BuildingOffice2Icon className="w-4 h-4 text-muted shrink-0" />
        <span className="truncate">{tenant.name}</span>
        <ChevronUpDownIcon className="w-4 h-4 text-muted shrink-0" />
      </summary>
      <ul className="dropdown-content popover-surface z-50 mt-1 w-72 p-1.5 space-y-0.5">
        <li className="nav-group-label px-2.5 pt-1 pb-1.5">Your {words.organisations}</li>
        {tenants.map(t => (
          <li key={t.id}>
            <button
              type="button"
              className="nav-item flex w-full items-center gap-2 px-2.5 py-1.5 text-sm"
              onClick={() => switchTo(t.id)}
              disabled={switching !== null}
              aria-current={t.id === tenant.id ? 'true' : undefined}
            >
              <span className="flex-1 min-w-0 text-left">
                <span className="block truncate">{t.name}</span>
                <span className="block text-xs text-muted font-mono">@{t.slug}</span>
              </span>
              <RoleBadge role={t.role} />
              {switching === t.id ? (
                <span className="loading loading-spinner loading-xs" />
              ) : t.id === tenant.id ? (
                <CheckIcon className="w-4 h-4 text-primary" />
              ) : null}
            </button>
          </li>
        ))}
        {canCreate && (
          <>
            <li className="border-t border-[color:var(--border-subtle)] my-1" />
            <li>
              <Link
                to="/select-tenant?create=1"
                onClick={close}
                className="nav-item flex items-center gap-2 px-2.5 py-1.5 text-sm"
              >
                <PlusIcon className="w-4 h-4" />
                Create {words.organisation}
              </Link>
            </li>
          </>
        )}
      </ul>
    </details>
  )
}
