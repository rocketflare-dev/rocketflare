import type { ReactNode } from 'react'
import { Navigate } from 'react-router'
import { type NavGuard, useNavGuard } from '../../hooks/useNavGuard'

interface RequireGuardProps {
  guard: NavGuard
  children: ReactNode
  /** Where to send a reader who fails the guard (default: home) */
  redirectTo?: string
  /**
   * What to render for a reader who fails the guard, in place of the redirect: an explanation
   * (`<EmptyState message="Ask an admin for access" />`) where sending them home would lose their
   * place. Absent: the redirect to `redirectTo`.
   */
  fallback?: ReactNode
}

/**
 * Route-level twin of the SideNav `guard` flag — the same `useNavGuard()` decides both, so a
 * visible link always leads to an openable page. Cosmetic only: the server enforces.
 *
 * `ProtectedRoute` (session + tenant) wraps the whole shell; this wraps sections:
 *   <Route path="settings/*" element={<RequireGuard guard="admin"><SettingsLayout/></RequireGuard>} />
 */
export function RequireGuard({ guard, children, redirectTo = '/', fallback }: RequireGuardProps) {
  const canAccess = useNavGuard()
  if (!canAccess(guard)) {
    return fallback === undefined ? <Navigate to={redirectTo} replace /> : fallback
  }
  return <>{children}</>
}
