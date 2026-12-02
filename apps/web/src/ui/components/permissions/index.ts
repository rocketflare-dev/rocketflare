/** Permission primitives for pages: provider, `IfCan`/`IfCannot`, `usePermissions`. */

export type { AppAbility } from '@rocketflare/shared/kit/permissions'
export { usePermissions } from '@/ui/hooks/usePermissions'
export {
  AbilityProvider,
  abilityFromPackedRules,
  emptyAbility,
  useAbility,
} from './AbilityContext'
export { IfCan, IfCannot } from './IfCan'
