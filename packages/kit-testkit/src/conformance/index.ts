/**
 * The conformance marker: a suite written once and run against any implementation a factory hands
 * in (the database driver today; the platform's capabilities and the routes sealed callers call
 * next).
 *
 * `conformance(contract, title, body)` returns the suite. Calling it with an implementation
 * registers one `describe`, titled `title(implementation)`, whose tests run `body(implementation)`
 * and carry the contract id in their meta, so a reporter can name the contract a failure breaks
 * (`contractOf(task)`). The title is the implementation's to give, so the same suite reads
 * `database driver: postgres` under one driver and `database driver: neon` under the other.
 *
 * The contract id is a string literal at the call: a static scan finds the suites of a contract by
 * it, without running them.
 *
 * **A suite that belongs to a unit says so here, once** (`{ unit: 'kit:chat' }`): run over an app
 * that does not compose that unit, its `describe` holds one skipped test naming the unit instead of
 * the suite's, so a copy that removed chat runs every other suite and none of chat's. The app's test file calls every suite the
 * same way whatever it composes; it keeps no list of which to run. A test inside a suite that needs
 * a unit the rest of the suite does not wraps itself in {@link whenComposed}. Whether a unit is
 * composed is read from the app's own unit list (`../fixtures/composition.ts`), never assumed.
 *
 * **An app may waive one case of a suite** it changed on purpose, when the implementation it hands
 * in carries `waive` (`./waivers.ts`; the route host does): the case is skipped with its reason,
 * a waiver that names no case, gives no real reason or names a case that guards authentication,
 * tenant isolation or (without a replacement test) a permission is refused before anything runs,
 * and a waiver no test matched fails the suite once its tests have run. One mechanism, here, for
 * every suite whose catalogue lists its cases (`CASE_CATALOGUES`).
 */
import { afterAll, beforeEach, describe, it } from 'vitest'
import { composes } from '../fixtures/composition'
import { generatedRouteCase, ROUTE_CASE_ALIASES, ROUTE_CASES } from './routes/cases'
import { type CaseCatalogue, caseIdOf, planWaivers, staleWaivers, type Waivable } from './waivers'

declare module 'vitest' {
  interface TaskMeta {
    /** The contract a conformance suite's test proves (`conformance(id, …)`). */
    conformance?: string
    /** The case a generated test is (`<route id>:sign-in`); a written one leads its name with it. */
    conformanceCase?: string
  }
}

/**
 * The suites whose cases an app may waive, by contract prefix: each lists every case and what it
 * guards. The route suites only: a scaffold route is the app's to change, while the platform, the
 * database driver, the role matrix and the units' hooks are what the kit's own code relies on, so
 * a suite of theirs that fails is a defect to fix, never a choice to record.
 */
const CASE_CATALOGUES: Readonly<Record<string, CaseCatalogue>> = {
  'route:': { cases: ROUTE_CASES, aliases: ROUTE_CASE_ALIASES, generated: generatedRouteCase },
}

function catalogueOf(contract: string): CaseCatalogue | null {
  const prefix = Object.keys(CASE_CATALOGUES).find(p => contract.startsWith(p))
  return prefix ? (CASE_CATALOGUES[prefix] ?? null) : null
}

/**
 * Register the waivers of `contract` that the implementation carries: checked now (a refusal fails
 * the file before any test runs), each matched case skipped with its reason, and a waiver nothing
 * matched failing the suite after its tests.
 */
function registerWaivers(contract: string, implementation: unknown): void {
  const waive = (implementation as Waivable | null)?.waive
  if (!waive || Object.keys(waive).length === 0) return
  const catalogue = catalogueOf(contract)
  if (!catalogue) {
    throw new Error(`${contract}: its cases cannot be waived (only the route suites' can)`)
  }
  const planned = planWaivers(contract, waive, catalogue)
  if (planned.size === 0) return
  const matched = new Set<string>()
  beforeEach(context => {
    const id = context.task.meta.conformanceCase ?? caseIdOf(context.task.name)
    const reason = id ? planned.get(id) : undefined
    if (id && reason) {
      matched.add(id)
      context.skip(`waived: ${reason}`)
    }
  })
  afterAll(() => {
    const stale = staleWaivers(contract, planned, matched)
    if (stale) throw stale
  })
}

/** A suite that can be run against any implementation of its contract. */
export interface ConformanceSuite<Implementation> {
  (implementation: Implementation): void
  /** The contract the suite proves. */
  readonly contract: string
  /** The unit the suite belongs to: it runs only over an app that composes it. Null: always. */
  readonly unit: string | null
}

/** What a suite declares beside its contract. */
export interface ConformanceOptions {
  /** The unit whose behaviour the suite proves (`kit:chat`): run only when the app composes it. */
  readonly unit?: string
}

export function conformance<Implementation>(
  contract: string,
  title: (implementation: Implementation) => string,
  body: (implementation: Implementation) => void,
  options: ConformanceOptions = {}
): ConformanceSuite<Implementation> {
  const unit = options.unit ?? null
  const run = (implementation: Implementation) => {
    const meta = { meta: { conformance: contract } }
    if (!unit) {
      describe(title(implementation), meta, () => {
        registerWaivers(contract, implementation)
        body(implementation)
      })
      return
    }
    describe(title(implementation), meta, async () => {
      if (await composes(unit)) {
        registerWaivers(contract, implementation)
        body(implementation)
      } else {
        notComposed(unit)
        staleIfWaived(contract, implementation, unit)
      }
    })
  }
  return Object.assign(run, { contract, unit })
}

/**
 * What an app that does not compose `unit` sees in place of the tests that need it: one skipped
 * test naming the unit (an empty `describe` would fail the file). The only skip in a conformance
 * suite, and the same under every driver
 * (`packages/kit-testkit/tests/config/conformance-suites-skip-nothing.test.ts` allows it here and
 * nowhere else).
 */
function notComposed(unit: string): void {
  it.skip(`not run: the app does not compose ${unit}`, () => {})
}

/** A waiver of a suite that did not run (its unit is not composed) is stale: fail the file. */
function staleIfWaived(contract: string, implementation: unknown, unit: string): void {
  const waive = (implementation as Waivable | null)?.waive ?? {}
  const keys = Object.keys(waive).filter(k => k.startsWith(`${contract} `))
  if (keys.length > 0) {
    throw new Error(
      `Waivers of a suite that did not run (the app does not compose ${unit}): ` +
        `${keys.join(', ')}. Remove them.`
    )
  }
}

/**
 * Register `body`'s tests only when the app composes `unit`: the part of a suite that needs a unit
 * the rest does not (the database suite's retrieval case needs `kit:knowledge`). Call it where an
 * `it` would go; it adds one `describe` named for the unit.
 */
export function whenComposed(unit: string, body: () => void): void {
  describe(`with ${unit}`, async () => {
    if (await composes(unit)) body()
    else notComposed(unit)
  })
}

/** The contract a test proves, or null when it is not in a conformance suite. */
export function contractOf(task: { meta: { conformance?: string } }): string | null {
  return task.meta.conformance ?? null
}
