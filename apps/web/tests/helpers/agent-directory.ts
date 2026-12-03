/**
 * A hand-built `AgentDirectory` for a test that is about the kit's rules, not the app's agents:
 * each key gets a stand-in definition carrying only what the rules read (`approvers`, `title`), and
 * an optional unit (default `core`). A test that STARTS or RUNS one of them passes `definitions`
 * for those keys — a real definition the run can validate against.
 */

import {
  type AgentDirectory,
  type AnyAgentEntry,
  createAgentDirectory,
} from '@rocketflare/kit-agents/definition'
import type { AgentApprovers } from '@rocketflare/kit-contracts/ai/interrupts'

export interface StubAgent {
  approvers?: AgentApprovers
  unit?: string
  /** The definition itself, when the test needs one that runs. Read at call time. */
  definition?: () => AnyAgentEntry
}

export function stubAgentDirectory(agents: Record<string, StubAgent>): AgentDirectory {
  const table: Record<string, AnyAgentEntry> = {}
  for (const [key, spec] of Object.entries(agents)) {
    const stand = {
      meta: { key, title: key, approvers: spec.approvers },
      run: async () => undefined,
    } as unknown as AnyAgentEntry
    Object.defineProperty(table, key, {
      enumerable: true,
      get: () => spec.definition?.() ?? stand,
    })
  }
  return createAgentDirectory(table, key => agents[key]?.unit ?? 'core')
}
