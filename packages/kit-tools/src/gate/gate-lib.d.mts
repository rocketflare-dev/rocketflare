/**
 * Hand-written types for `gate-lib.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/gate.test.ts` is what typechecks against this.
 */

export const GATE_LIST_SCHEMA_VERSION: 1

export interface GateStepDefinition {
  readonly id: string
  readonly command: readonly string[]
  readonly display: string
  readonly database: boolean
}
export const GATE_STEPS: readonly GateStepDefinition[]
export const GATE_USAGE: string

export function gateList(tiers?: import('./test-tiers.mjs').TestTiers): {
  schema: 1
  steps: Array<{ id: string; command: string; database: boolean }>
  packageTests?: { collected: string[]; notCollected: string[]; override: string; line: string }
}

export function parseGateArgs(
  argv: string[]
):
  | {
      list: boolean
      json: boolean
      keepGoing: boolean
      /** null: the full gate; '': `--changed` against the default base; else the named ref. */
      changed: string | null
      steps: string[]
    }
  | { error: string }
  | { help: true }
