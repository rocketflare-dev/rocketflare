/**
 * The app as kit-tools' tool reports read it (`ToolEgressApp`, `@rocketflare/kit-tools/dev/tool-egress`):
 * its units, contracts and config loader from `testApp().kit`, and its agents from the agents unit
 * it composes (`agentDirectoryOf`), none when it composes no agents unit. What the tool checks
 * (`checks/config/tool-egress.test.ts`, `tool-governance.test.ts`) hand `toolProblems`.
 */
import { createAgentDirectory } from '@rocketflare/kit-agents/definition'
import { agentDirectoryOf } from '@rocketflare/kit-agents/unit'
import type { ToolEgressApp } from '@rocketflare/kit-tools/dev/tool-egress'
import { composes } from './composition'
import { loadTestApp } from './test-app'

/** The app under test, as the tool reports read it. Loads the app. */
export async function toolEgressApp(): Promise<ToolEgressApp> {
  const { kit } = await loadTestApp()
  return {
    units: kit.units,
    contracts: kit.contracts,
    config: kit.config,
    agents: (await composes('kit:agents')) ? agentDirectoryOf(kit.units) : createAgentDirectory({}),
  } as ToolEgressApp
}
