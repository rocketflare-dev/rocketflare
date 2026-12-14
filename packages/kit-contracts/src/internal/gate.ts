/**
 * `pnpm gate --list --json` — the contract for anything that runs an app's gate step by step
 * (it reads this to decide what to run; docs/CONCEPTS.md §4). `packages/kit-tools/bin/gate.mjs`
 * prints it and `packages/kit-tools/tests/config/gate.test.ts` parses that output with this schema.
 *
 * `schema` rises only when an existing field changes meaning. A new step or a new field is not a
 * schema change, so a reader must tolerate both. `steps` is in RUN order.
 */
import { z } from 'zod'

export const GATE_LIST_SCHEMA_VERSION = 1

export const gateStepSchema = z.object({
  /** What `pnpm gate <id>` runs: `lint`, `typecheck`, `test`, `build`. */
  id: z.string().regex(/^[a-z][a-z-]*$/),
  /** The command the step runs, for a human reading the list. */
  command: z.string().min(1),
  /** The step needs a test database: the local compose one, or the gate-branch variables. */
  database: z.boolean(),
})
export type GateStep = z.infer<typeof gateStepSchema>

/**
 * Which kit packages' tests the `test` step collects: every one in the kit repository; in an app,
 * the ones `kit:verify` lists an edit to (`edited`) and the ones the variable adds. `override`
 * names that variable; `line` is what `pnpm test` prints about it.
 */
export const gatePackageTestsSchema = z.object({
  collected: z.array(z.string()),
  edited: z.array(z.string()).optional(),
  notCollected: z.array(z.string()),
  override: z.string().min(1),
  line: z.string().min(1),
})
export type GatePackageTests = z.infer<typeof gatePackageTestsSchema>

/**
 * The kit checks the `test` step runs in every app (the always tier): their folders and test
 * files, the app's inputs read from `apps/web/src/kit-checks.ts` (entries per key; null with no
 * file), the files of a check's code the app edited (each a warning), the drivers the app runs and
 * so whether the driver seam fails or warns. `lines` is what `pnpm test` prints about them.
 */
export const gateKitChecksSchema = z.object({
  dirs: z.array(z.string()),
  files: z.number().int().nonnegative(),
  inputs: z.union([z.record(z.string(), z.number()), z.object({ error: z.string() })]).nullable(),
  edited: z.array(z.string()),
  drivers: z.array(z.string()),
  driverSeam: z.enum(['fail', 'warn']),
  lines: z.array(z.string().min(1)).min(1),
})
export type GateKitChecks = z.infer<typeof gateKitChecksSchema>

export const gateListSchema = z.object({
  schema: z.literal(GATE_LIST_SCHEMA_VERSION),
  steps: z.array(gateStepSchema).min(1),
  packageTests: gatePackageTestsSchema.optional(),
  kitChecks: gateKitChecksSchema.optional(),
})
export type GateList = z.infer<typeof gateListSchema>
