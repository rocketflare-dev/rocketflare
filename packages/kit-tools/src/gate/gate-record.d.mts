/**
 * Hand-written types for `gate-record.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/gate-record.test.ts` typechecks against this.
 */
type Env = Record<string, string | undefined>

export const GATE_RECORD_FILE: string
export const GATE_RECORD_VERSION: 1

export interface GateConditions {
  node: string
  testKitPackages: string | null
  target: string | null
  suiteDriver: string | null
}

export interface GateRecord {
  version: 1
  passedAt: string
  tree: string
  conditions: GateConditions
}

export function isFullGate(
  args: { steps: string[]; changed: string | null; failed: boolean },
  env: Env
): boolean
export function gateConditions(env: Env, options?: { node?: string }): GateConditions
export function buildGateRecord(input: {
  tree: string
  conditions: GateConditions
  at?: string
}): GateRecord
export function matchGateRecord(
  record: unknown,
  now: { tree: string; conditions: GateConditions }
): { match: true; passedAt: string } | { match: false; reason: string }
export function workingTree(root: string): { tree: string } | { error: string }
export function installMatchesLockfile(root: string): boolean | null
export function readGateRecord(root: string): unknown
export function writeGateRecord(root: string, record: GateRecord): void
export function clearGateRecord(root: string): void
