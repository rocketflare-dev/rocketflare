/**
 * Header avatar dropdown: who you are, where to manage yourself, sign out (which links
 * show comes from the same `useNavGuard()` the SideNav uses). Theme lives in `ThemeToggle` beside it.
 * The app's and the units' own links (`useKitUi().userMenu`) sit after Profile and Notifications,
 * before Settings and Admin, inside an organisation only.
 */
import {
  ArrowRightStartOnRectangleIcon,
  BellIcon,
  Cog6ToothIcon,
  ShieldCheckIcon,
  UserCircleIcon,
} from '@heroicons/react/24/outline'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { initials } from '../../display/format'
import { useAuth } from '../../hooks/useAuth'
import { useNavGuard } from '../../hooks/useNavGuard'
import { useRoleLabel } from '../../hooks/useRoleLabel'
import { useKitUi } from '../../kit-ui'

export function UserMenu() {
  const { user, tenant, logout } = useAuth()
  const canAccess = useNavGuard()
  const roleLabel = useRoleLabel()
  const extra = useKitUi().userMenu.filter(link => canAccess(link.guard))
  const ref = useRef<HTMLDetailsElement>(null)
  // What a link's badge reads is fetched once the menu has been opened, never on every page load.
  const [opened, setOpened] = useState(false)
  const [brokenAvatarUrl, setBrokenAvatarUrl] = useState<string | null>(null)
  if (!user) return null

  const close = () => ref.current?.removeAttribute('open')

  return (
    <details
      ref={ref}
      className="dropdown dropdown-end"
      onToggle={event => event.currentTarget.open && setOpened(true)}
    >
      <summary
        className="btn btn-ghost btn-sm btn-circle avatar list-none pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        aria-label="Your account"
      >
        {user.avatarUrl && user.avatarUrl !== brokenAvatarUrl ? (
          <img
            src={user.avatarUrl}
            alt=""
            className="w-7 h-7 rounded-full object-cover"
            referrerPolicy="no-referrer"
            onError={() => setBrokenAvatarUrl(user.avatarUrl)}
          />
        ) : (
          <span className="avatar-initials w-7 h-7 grid place-items-center text-xs font-semibold">
            {initials(user.name, user.email)}
          </span>
        )}
      </summary>
      <ul className="dropdown-content popover-surface z-50 mt-1 w-64 p-1.5 space-y-0.5">
        <li className="px-2.5 py-2">
          <div>
            <div className="text-sm font-medium truncate">{user.name}</div>
            <div className="text-xs text-muted truncate">{user.email}</div>
            {tenant && (
              <div className="text-xs text-muted mt-0.5">
                {roleLabel(tenant.role)} · {tenant.name}
              </div>
            )}
          </div>
        </li>
        <li className="border-t border-[color:var(--border-subtle)] my-1" />
        {/* Both pages live under the tenant shell — a global admin with no membership gets /admin only */}
        {tenant && (
          <>
            <li>
              <Link
                to="/profile"
                onClick={close}
                className="nav-item flex items-center gap-2 px-2.5 py-1.5 text-sm pointer-coarse:min-h-11"
              >
                <UserCircleIcon className="w-4 h-4" /> Profile
              </Link>
            </li>
            <li>
              <Link
                to="/notifications"
                onClick={close}
                className="nav-item flex items-center gap-2 px-2.5 py-1.5 text-sm pointer-coarse:min-h-11"
              >
                <BellIcon className="w-4 h-4" /> Notifications
              </Link>
            </li>
            {extra.map(link => (
              <li key={link.to}>
                <Link
                  to={link.to}
                  onClick={close}
                  className="nav-item flex items-center gap-2 px-2.5 py-1.5 text-sm pointer-coarse:min-h-11"
                >
                  <link.icon className="w-4 h-4" /> {link.label}
                  {link.badge && opened && <link.badge />}
                </Link>
              </li>
            ))}
          </>
        )}
        {canAccess('admin') && (
          <li>
            <Link
              to="/settings"
              onClick={close}
              className="nav-item flex items-center gap-2 px-2.5 py-1.5 text-sm pointer-coarse:min-h-11"
            >
              <Cog6ToothIcon className="w-4 h-4" /> Settings
            </Link>
          </li>
        )}
        {canAccess('globalAdmin') && (
          <li>
            <Link
              to="/admin"
              onClick={close}
              className="nav-item flex items-center gap-2 px-2.5 py-1.5 text-sm pointer-coarse:min-h-11"
            >
              <ShieldCheckIcon className="w-4 h-4" /> Admin
            </Link>
          </li>
        )}
        <li className="border-t border-[color:var(--border-subtle)] my-1" />
        <li>
          <button
            type="button"
            className="nav-item flex w-full items-center gap-2 px-2.5 py-1.5 text-sm pointer-coarse:min-h-11"
            onClick={() => logout()}
          >
            <ArrowRightStartOnRectangleIcon className="w-4 h-4" /> Sign out
          </button>
        </li>
      </ul>
    </details>
  )
}
