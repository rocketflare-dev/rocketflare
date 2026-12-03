/**
 * The request's host: its units (`unitsMiddleware`) and its contracts (`contractsMiddleware`) as
 * one value, for a kit function that reads both (`HostSlice<K>`, `platform/host.ts`). A route
 * hands `hostOf(c)` on, never `unitsOf(c)` beside `contractsOf(c)`: one value cannot pair one
 * composition's units with another's contracts. A function needing only one of them still takes
 * `unitsOf(c)` or `contractsOf(c)`.
 */
import type { CoreHost } from '../../platform/host'
import type { AppContext } from '../types'
import { contractsOf } from './contracts'
import { unitsOf } from './units'

/**
 * Both lists from this request. Throws as `unitsOf` and `contractsOf` do on a router mounted
 * without either middleware.
 */
export function hostOf(c: AppContext): CoreHost {
  return { units: unitsOf(c), contracts: contractsOf(c) }
}
