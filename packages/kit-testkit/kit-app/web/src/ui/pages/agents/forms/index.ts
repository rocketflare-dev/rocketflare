// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/pages/agents/forms/index.ts`. Do not edit: it is written from the kit's own file.
/**
 * Form registry keyed by `agentKey`: the run form `Run <agent>` opens. **An agent's form is its
 * unit's**: a domain or a plugin supplies one per agent through its UI half's `agentForms` (the
 * kit's `example-agents` domain shows how: `pnpm examples add example-agents`), merged in below.
 * `CORE_AGENT_FORMS` is for an agent the app registers in `CORE_AGENTS`
 * (`api/services/agents/registry.ts`) rather than in a domain: one entry here, as `outputs/` has
 * one — two registries keyed the same way, because one combined map would make the run MODAL's
 * chunk and the run PAGE's chunk pull each other's components.
 *
 * `formFor` is three rungs (`createFormFor`, `components/agents/forms/registry.ts`): a form
 * registered here, then one built from the agent's own JSON Schema, then the JSON textarea. Every
 * page that opens `RunAgentModal` passes it this `formFor`.
 */

import { createFormFor } from '@rocketflare/kit-ui/components/agents/forms/registry'
import type { AgentForm } from '@rocketflare/kit-ui/components/agents/forms/types'
import type { AgentKey } from '../../../../../../shared/ai/agents'
import { kitUi } from '../../../kit'

const CORE_AGENT_FORMS: Partial<Record<AgentKey, AgentForm>> = {}

/**
 * Core forms plus every unit's (the app's assembly, `ui/kit.ts`). A plugin's agent needs no entry — `formFor`
 * falls through to a form generated from its own JSON Schema — so this merge is the first rung
 * only, and a plugin that registers one keeps it in its own lazy chunk.
 */
const AGENT_FORMS: Partial<Record<AgentKey, AgentForm>> = {
  ...CORE_AGENT_FORMS,
  ...(Object.assign({}, ...kitUi.units.map(p => p.agentForms ?? {})) as Partial<
    Record<AgentKey, AgentForm>
  >),
}

export const formFor = createFormFor(AGENT_FORMS)

export { jsonForm } from '@rocketflare/kit-ui/components/agents/forms/registry'
export { schemaForm } from '@rocketflare/kit-ui/components/agents/forms/SchemaForm'
export type { AgentForm, AgentFormProps } from '@rocketflare/kit-ui/components/agents/forms/types'
