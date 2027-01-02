/**
 * Hand-written types for `gate-lib.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/gate.test.ts` is what typechecks against this.
 */

export const GATE_LIST_SCHEMA_VERSION: 1

export interface GateStepDefinition {
  readonly id: string
  readonly command: readonly string[]
  /** A second command the step runs after `command` (the typecheck step's fixture app program). */
  readonly after?: readonly string[]
  readonly display: string
  readonly database: boolean
}
export const GATE_STEPS: readonly GateStepDefinition[]
export const GATE_USAGE: string
/** The kit's fixture app program, `apps/web/tsconfig.kit-app.json`. */
export const KIT_APP_PROGRAM: string
/** Whether the gate typechecks the fixture app program, and why. */
export function kitAppTypecheckPlan(input: {
  hasProgram: boolean
  kitRepository: boolean
  edited: string[] | null
}): { run: boolean; why: string; edited: string[] }
/** The lines under a failed fixture app program in an app. */
export function kitAppFailureLines(output: string, edited: string[]): string[]
/** `pnpm kit:verify --strict`: the verify step in the kit repository. */
export const KIT_VERIFY_COMMAND: readonly string[]
/** `GATE_STEPS`, with verify `--strict` in the kit repository. */
export function gateSteps(options?: { kitRepository?: boolean }): readonly GateStepDefinition[]

export function gateList(
  tiers?: import('./test-tiers.mjs').TestTiers,
  options?: {
    kitRepository?: boolean
    kitChecks?: import('./test-tiers.mjs').KitChecksSummary
  }
): {
  schema: 1
  steps: Array<{ id: string; command: string; database: boolean }>
  packageTests?: { collected: string[]; notCollected: string[]; override: string; line: string }
  kitChecks?: import('./test-tiers.mjs').KitChecksSummary
}

/** The two steps a whole gate runs at the same time, or null for every step in turn. */
export function stepsSideBySide(input: {
  steps: readonly string[]
  /** Neither `--changed` nor `--failed`. */
  whole: boolean
  cores: number
  terminal: boolean
  env?: Record<string, string | undefined>
}): [string, string] | null

export function parseGateArgs(
  argv: string[]
):
  | {
      list: boolean
      json: boolean
      keepGoing: boolean
      /** null: the full gate; '': `--changed` against the default base; else the named ref. */
      changed: string | null
      /** CI's run: fewer tests for a pull request of documents or a version alone. */
      pullRequest: boolean
      /** The test step runs `pnpm test --failed`. */
      failed: boolean
      steps: string[]
    }
  | { error: string }
  | { help: true }
