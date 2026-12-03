/** Permission primitives for pages: provider, `IfCan`/`IfCannot`, `usePermissions`. */

export type { AppAbility } from '@rocketflare/kit-contracts/registry/permissions'
export { usePermissions } from '../../hooks/usePermissions'
export {
  AbilityProvider,
  abilityFromPackedRules,
  emptyAbility,
  useAbility,
} from './AbilityContext'
export { IfCan, IfCannot } from './IfCan'
