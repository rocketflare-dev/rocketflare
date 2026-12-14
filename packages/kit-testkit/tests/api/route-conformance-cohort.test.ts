// @vitest-fixture-agents
/**
 * The route conformance suites over an app whose early-access cohort holds its owners
 * (`aheadOfRollout: ['owner']` on its role contracts, F51): a choice an app makes, after which a
 * flag the organisation has not overridden is on for its owner whatever its rollout. The suites
 * ask what the app's cohort says (`runsAheadOfRolloutIn` over `RouteHost.contracts.roles`), so
 * every case still asserts the designed answer: the owner reaches a flag-gated route with no
 * override, and the organisation's override off still shuts it (it outranks the cohort).
 *
 * The cohort is the app's: put in force here over the kit's default cells (as the route host runs
 * under them) and handed to the suites through the host's contracts. The kit's own app has no
 * cohort, so `checks/api/route-conformance.test.ts` is the control.
 */

import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/roles'
import { appRouteHost } from '../../src/conformance/routes/app-host'
import { describeDocumentsRoutes } from '../../src/conformance/routes/documents'
import type { RouteHost } from '../../src/conformance/routes/host'
import { describeKnowledgeRoutes } from '../../src/conformance/routes/knowledge'
import { testHost } from '../../src/fixtures/entry-points'
import { withRoleMatrix } from '../../src/fixtures/roles'
import { loadTestApp } from '../../src/fixtures/test-app'

await loadTestApp()

const contracts = (): KitContracts => {
  const app = testHost.contracts as KitContracts
  return {
    ...app,
    roles: { ...app.roles, aheadOfRollout: ['owner'] } as KitContracts['roles'],
  }
}

const base = appRouteHost({})
// After the host's own matrix (registered first, so put in force first): the kit's cells with the
// app's roles, the owner in the cohort.
withRoleMatrix(() => withAppRoles(kitRoles, contracts().roles))

const host: RouteHost = {
  ...base,
  name: 'an app whose cohort holds its owners',
  get contracts() {
    return contracts()
  },
}

describeDocumentsRoutes(host)
describeKnowledgeRoutes(host)
