/**
 * The app's UI assembly with the fixture agents in its contracts: what a page reads through
 * `useContracts()`. Handed to a render (`renderWithProviders(ui, { kitUi: kitUiWithFixtureAgents })`),
 * so a test of a run or an agents page mocks no barrel and shares its worker's module registry.
 */
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { fixtureShared } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import type { KitUi, UiContracts } from '@rocketflare/kit-ui/kit-ui'
import { APP_ROLES, CONTRACT_UNITS } from '@rocketflare/shared/units'
import { kitUi } from '@/ui/kit'

export const kitUiWithFixtureAgents: KitUi = {
  ...kitUi,
  // Typed as the app's slice: the registry knows the app's units, not a fixture beside them.
  contracts: buildKitContracts(
    [...CONTRACT_UNITS, fixtureShared],
    APP_ROLES
  ) as unknown as UiContracts,
}
