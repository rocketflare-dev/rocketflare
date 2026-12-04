/**
 * The tool egress report `pnpm web tool:egress` prints, over the app its entry hands it
 * (`scripts/tool-egress.ts`): each unit's `tools(ctx)` called with the stub context, each tool's
 * `egress` / `readsContent`, every unit that could not be read (`packages/kit-ai/src/tool-loop/internal/egress.ts`)
 * and the governance findings — the trifecta and each agent's `maxAutonomy`
 * (`packages/kit-agents/src/governance/inventory.ts`). Nothing here imports the app.
 */

import type { AgentDirectory } from '@rocketflare/kit-agents/definition'
import {
  buildInventory,
  governanceFindings,
  type InventorySourceUnit,
} from '@rocketflare/kit-agents/governance/inventory'
import { installedToolUnits } from '@rocketflare/kit-ai/knowledge/tools/internal/tool-units'
import type { ToolSourceUnit } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { readToolEgress, stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { ConfigLoader } from '@rocketflare/kit-core/platform/host'

/** What the report reads from the app: its units, its contracts, its config loader and its agents. */
export interface ToolEgressApp {
  readonly units: readonly (ToolSourceUnit & InventorySourceUnit)[]
  readonly contracts: KitContracts
  /** The app's config loader (`kit.config`): it validates the stub context's env. */
  readonly config: ConfigLoader
  readonly agents: AgentDirectory
}

/** The one JSON document the script prints: the egress report and the governance findings. */
export async function toolEgressReport(app: ToolEgressApp) {
  const report = await readToolEgress(
    installedToolUnits(app.units),
    stubToolContext(app, app.config)
  )
  // The trifecta and each agent's `maxAutonomy`, over the same values (`inventory.ts`).
  const governance = governanceFindings(
    await buildInventory({
      agents: app.agents,
      units: app.units,
      contracts: app.contracts,
      loadConfig: app.config,
    })
  )
  return { ...report, governance }
}
