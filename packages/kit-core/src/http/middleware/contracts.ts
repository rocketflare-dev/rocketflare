/**
 * `c.set('contracts', contracts)`: the app's contracts object (`kit.contracts` in `src/kit.ts`,
 * built once by the app from its unit list), mounted in `api/index.ts` beside `unitsMiddleware`.
 * Kit code on a request reads it as `contractsOf(c)` — the feature registry the auth path
 * evaluates, the flag admin lists, the agent keys and the job variants — never by importing the
 * app's composers.
 */
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { createMiddleware } from 'hono/factory'
import { assertExternalGrants } from '../../permissions/unit-grants'
import type { AppContext, AppEnv } from '../types'

export function contractsMiddleware(contracts: KitContracts) {
  // On the first request with a unit list, as `unitsMiddleware` checks its own.
  let checked = false
  return createMiddleware<AppEnv>(async (c, next) => {
    const units = c.get('units')
    if (units && !checked) {
      assertExternalGrants(units, contracts.features.FEATURE_KEYS)
      checked = true
    }
    c.set('contracts', contracts)
    await next()
  })
}

/** Thrown by {@link contractsOf} on a router mounted without {@link contractsMiddleware}. */
export class ContractsNotMountedError extends Error {
  constructor() {
    super(
      'contractsOf(c): no contracts on this request. Mount contractsMiddleware(kit.contracts) ' +
        'before any route that authenticates or reads a feature, an agent key or a job variant.'
    )
    this.name = 'ContractsNotMountedError'
  }
}

/**
 * The request's contracts. A router mounted without the middleware throws rather than falling
 * back to anything: a missing registry would silently switch every flag off.
 */
export function contractsOf(c: AppContext): KitContracts {
  const contracts = c.get('contracts')
  if (!contracts) throw new ContractsNotMountedError()
  return contracts
}
