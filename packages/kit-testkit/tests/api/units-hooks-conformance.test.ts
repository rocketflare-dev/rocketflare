/**
 * The `units:hooks` contract over the host app's units (`../../src/conformance/units-hooks.ts`): the
 * kit's dispatchers call every unit's hooks at the point, in the order and with the failure
 * behaviour the contract states, with recording fixture units listed after the app's own. Its
 * subject is the kit's dispatchers, not an app's choice, so it is the test kit's own test.
 */

import { describeUnitHooks } from '../../src/conformance/units-hooks'
import { createTestUser } from '../../src/fixtures/auth'
import { createTestEnv } from '../../src/fixtures/bindings'
import { setupTestDatabase } from '../../src/fixtures/db'
import { testHost } from '../../src/fixtures/entry-points'

const db = setupTestDatabase()
const env = createTestEnv()

describeUnitHooks({
  name: 'this app',
  units: () => testHost.units,
  db,
  env: () => env as never,
  platform: () => testHost.platform(env as never, testHost.config(env as never)),
  config: () => testHost.config(env as never),
  person: async () => (await createTestUser(db)).id,
})
