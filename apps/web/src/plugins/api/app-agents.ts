/**
 * The app's agents as the plugin API's zero-context members reach them — `listAgents()`,
 * `listBindableAgents(event)`, and the `startAgentRun` / `startBoundAgent` a background context
 * carries. Their signatures are declared (plugins in other repositories call them), and the core
 * contexts they are built from do not carry the directory yet, so this is the one door from
 * `@/plugins/api` to the app's list (`services/agents/registry.ts`). Every agent service below it
 * takes the directory as an argument.
 *
 * Loaded at CALL time: the registry reads the server barrel, which must stay off `@/plugins/api`'s
 * load path (`tests/config/plugin-api-load-order.test.ts`).
 */
import type { AgentDirectory } from '../../api/services/agents/definition'

export async function appAgents(): Promise<AgentDirectory> {
  return (await import('../../api/services/agents/registry')).agentDirectory
}
