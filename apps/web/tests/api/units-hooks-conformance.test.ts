/**
 * The `units:hooks` contract over THIS app's units (`@testkit/conformance/units-hooks`): the kit's
 * dispatchers call every unit's hooks at the point, in the order and with the failure behaviour
 * the contract states, with recording fixture units listed after the app's own.
 */

import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describeUnitHooks } from '@testkit/conformance/units-hooks'
import { createTestEnv, createTestUser, setupTestDatabase } from '@testkit/integration'

const db = setupTestDatabase()
const env = createTestEnv()

describeUnitHooks({
  name: 'this app',
  units: () => testHost.units,
  db,
  env: () => env as never,
  platform: () => testHost.platform(env as never, testHost.config(env as never)),
  person: async () => (await createTestUser(db)).id,
})
