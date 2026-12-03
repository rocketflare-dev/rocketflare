/**
 * A role key in words: the label the app's role contracts give it (`useContracts().roles`), its
 * added roles included; a role the app no longer declares reads as its key.
 */
import { roleLabelIn } from '@rocketflare/kit-contracts/registry/roles'
import { useCallback } from 'react'
import { useContracts } from '../kit-ui'

export function useRoleLabel(): (role: string) => string {
  const { roles } = useContracts()
  return useCallback((role: string) => roleLabelIn(roles, role), [roles])
}
