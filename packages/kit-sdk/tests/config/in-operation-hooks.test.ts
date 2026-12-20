import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import type * as KitCoreUnits from '@rocketflare/kit-core/units/units'
import { describe, expectTypeOf, it } from 'vitest'
import { defineDomain } from '../../src/domain'
import type {
  AfterCommitContext,
  MembershipEnded,
  ServerPlugin,
  TenantSuspendedContext,
} from '../../src/plugin-types'

type SdkHooks = NonNullable<ServerPlugin['hooks']>
type CoreHooks = KitCoreUnits.UnitHooks

const shared = { id: 'deployers', label: 'Deployers' } as const satisfies SharedPlugin

describe('the in-operation hooks on ServerPlugin.hooks', () => {
  it('declares onMembershipEnded and onTenantSuspended with kit-core’s signatures', () => {
    expectTypeOf<SdkHooks['onMembershipEnded']>().toEqualTypeOf<CoreHooks['onMembershipEnded']>()
    expectTypeOf<SdkHooks['onTenantSuspended']>().toEqualTypeOf<CoreHooks['onTenantSuspended']>()
  })

  it('declares the after-commit hooks with kit-core’s signatures', () => {
    expectTypeOf<SdkHooks['afterMembershipEnded']>().toEqualTypeOf<
      CoreHooks['afterMembershipEnded']
    >()
    expectTypeOf<SdkHooks['onTenantStatusChanged']>().toEqualTypeOf<
      CoreHooks['onTenantStatusChanged']
    >()
  })

  it('re-exports kit-core’s event types unchanged', () => {
    expectTypeOf<AfterCommitContext>().toEqualTypeOf<KitCoreUnits.AfterCommitContext>()
    expectTypeOf<MembershipEnded>().toEqualTypeOf<KitCoreUnits.MembershipEnded>()
    expectTypeOf<TenantSuspendedContext>().toEqualTypeOf<KitCoreUnits.TenantSuspendedContext>()
  })

  it('lets a domain declare both through defineDomain, typed as kit-core runs them', () => {
    const domain = defineDomain({
      id: 'deployers',
      shared,
      hooks: {
        onMembershipEnded: async (_tx, event) => {
          expectTypeOf(event).toEqualTypeOf<MembershipEnded>()
        },
        onTenantSuspended: async (_db, _tenantId, ctx) => {
          expectTypeOf(ctx).toEqualTypeOf<TenantSuspendedContext>()
        },
      },
    })
    expectTypeOf(domain.hooks).toExtend<CoreHooks | undefined>()
  })
})
