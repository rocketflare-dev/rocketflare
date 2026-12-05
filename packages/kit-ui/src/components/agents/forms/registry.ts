/**
 * The generic half of the run form's lookup: `createFormFor(registered)` and `jsonForm`. The app
 * owns the registry (its hand-written forms and every unit's `agentForms`, merged in
 * `pages/agents/forms`) and hands the result to `RunAgentModal` as its `formFor` prop.
 *
 * `formFor` is three rungs, in order:
 *
 * 1. a **registered** form — hand-written, with the agent's own copy, counters and affordances;
 * 2. **`schemaForm(inputJsonSchema)`** — built from the agent's own schema, which the server
 *    already converts for the tool loop, so an app's agent gets real fields for free;
 * 3. **`jsonForm`** — a JSON textarea whose only client-side check is "parses". The route validates
 *    with the agent's `inputSchema` and answers 400 with field issues either way.
 */
import type { AgentInfo, AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import { z } from 'zod'
import { JsonForm } from './JsonForm'
import { schemaForm } from './SchemaForm'
import type { AgentForm } from './types'

/** Draft for the fallback: the raw JSON text; the schema turns it into the posted `input`. */
export const jsonForm: AgentForm<string> = {
  initial: '{\n  \n}',
  schema: z.string().transform((raw, ctx) => {
    try {
      return JSON.parse(raw) as unknown
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Input must be valid JSON' })
      return z.NEVER
    }
  }),
  Component: JsonForm,
}

/** Hand-written forms by agent key: the first rung. */
export type AgentFormRegistry = Readonly<Partial<Record<AgentKey, AgentForm>>>

/**
 * The form for an agent. Given only a key (no schema to build from), an unregistered agent gets
 * the JSON fallback.
 */
export type FormFor = (agent: Pick<AgentInfo, 'key' | 'inputJsonSchema'> | AgentKey) => AgentForm

export function createFormFor(registered: AgentFormRegistry): FormFor {
  return agent => {
    if (typeof agent === 'string') return registered[agent] ?? (jsonForm as AgentForm)
    const form = registered[agent.key]
    if (form) return form
    return (schemaForm(agent.inputJsonSchema) as AgentForm | null) ?? (jsonForm as AgentForm)
  }
}
