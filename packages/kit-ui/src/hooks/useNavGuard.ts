/**
 * The ONE place nav visibility and route access are decided. SideNav items and
 * `RequireGuard` share the type and the hook, so a link never points at a page its reader may
 * not open. Cosmetic — the server enforces on every request.
 */
import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import { useCallback } from 'react'
import { useAbility } from '../components/permissions/AbilityContext'
import { useAuth } from './useAuth'

/**
 * Coarse role flags for routing (`AdminRoute` / `GlobalAdminRoute` semantics), a CASL
 * `{ action, subject }` pair for per-page checks, a feature flag, a list meaning AND, or `{ any }`
 * meaning OR. Strings,
 * not the typed unions, so apps can add subjects without touching the shell; the pair is cast when
 * it reaches the ability.
 */
export type NavGuard =
  | 'admin'
  | 'globalAdmin'
  | { action: string; subject: string }
  /**
   * A feature flag: satisfied by `session.features`, NEVER by the ability. A global admin
   * holds `manage all`, which in CASL covers `access` on every `Feature:` subject, so an ability
   * check would show them a surface the deployment does not ship — and the server, which reads the
   * same array, would 404 the routes underneath it. See
   * `@rocketflare/kit-core/features/internal/resolve`.
   */
  | { feature: string }
  /**
   * A feature the platform has on here, even where the organisation's own admins turned it off
   * (`session.featuresOptedOut`): the guard of the settings page that turns it on again.
   */
  | { featureOffered: string }
  /**
   * A unit (app domain or plugin) the reader may open here: satisfied by `session.domains`, never
   * by the ability — so a global admin's `manage all` does not open a unit restricted to groups or
   * turned off. The UI assembly ANDs it into every door a unit's UI offers (`createKitUi`,
   * `kit-ui.tsx`); a unit page need not write it. An older server's session without `domains` opens
   * every unit.
   */
  | { domain: string }
  /**
   * At least one guard must pass (OR): `{ any: [{ feature: 'billing' }, 'admin'] }`. Guards
   * otherwise AND together (a list); `any` is the one way to say "either of these". An empty
   * `any` passes nothing.
   */
  | { any: readonly NavGuard[] }
  /**
   * Every guard must pass (AND). This is how a surface behind a feature flag is expressed —
   * `[{ feature: 'reports' }, { action: 'read', subject: 'Report' }]` — so the flag and the
   * permission stay two separate, readable facts instead of one conflated subject. An empty list is
   * allowed, matching `undefined`.
   */
  | readonly NavGuard[]

/** `Array.isArray` widens a `readonly T[]` to `any[]` rather than narrowing the union, so this. */
export const isGuardList = (guard: NavGuard): guard is readonly NavGuard[] => Array.isArray(guard)

export function useNavGuard(): (guard: NavGuard | undefined) => boolean {
  const { tenant, isGlobalAdmin, session } = useAuth()
  const ability = useAbility()

  const hasTenant = tenant !== null
  const features = session?.features ?? []
  const optedOut = session?.featuresOptedOut
  const domains = session?.domains

  return useCallback(
    function check(guard: NavGuard | undefined): boolean {
      if (guard === undefined) return true
      if (isGuardList(guard)) return guard.every(check)
      if (typeof guard === 'object' && 'any' in guard) return guard.any.some(check)
      // Before the tenant check: a feature that is off is off for everyone, membership or not.
      if (typeof guard === 'object' && 'feature' in guard) return features.includes(guard.feature)
      if (typeof guard === 'object' && 'featureOffered' in guard) {
        const key = guard.featureOffered
        return features.includes(key) || !!optedOut?.includes(key)
      }
      if (typeof guard === 'object' && 'domain' in guard) {
        return hasTenant && (domains === undefined || domains.includes(guard.domain))
      }
      if (guard === 'globalAdmin') return isGlobalAdmin
      // Without an organisation only the cross-tenant admin area is openable — a global admin's
      // `manage all` would otherwise light up every tenant page, each bouncing to `noTenantRoute`
      if (!hasTenant) return false
      // Whoever administers the organisation's people: owner, admin and support in the kit's
      // matrix, and a global admin (`manage all`) — asked of the ability, never of a role name.
      if (guard === 'admin') return ability.can('manage', 'TenantMember')
      return ability.can(guard.action as Actions, guard.subject as Subjects)
    },
    [ability, domains, features, hasTenant, isGlobalAdmin, optedOut]
  )
}
