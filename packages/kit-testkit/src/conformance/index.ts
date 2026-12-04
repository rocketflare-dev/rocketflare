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
 */
import { describe, it } from 'vitest'
import { composes } from '../fixtures/composition'

declare module 'vitest' {
  interface TaskMeta {
    /** The contract a conformance suite's test proves (`conformance(id, …)`). */
    conformance?: string
  }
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
      describe(title(implementation), meta, () => body(implementation))
      return
    }
    describe(title(implementation), meta, async () => {
      if (await composes(unit)) body(implementation)
      else notComposed(unit)
    })
  }
  return Object.assign(run, { contract, unit })
}

/**
 * What an app that does not compose `unit` sees in place of the tests that need it: one skipped
 * test naming the unit (an empty `describe` would fail the file). The only skip in a conformance
 * suite, and the same under every driver (`apps/web/tests/config/driver-conformance.test.ts`
 * allows it here and nowhere else).
 */
function notComposed(unit: string): void {
  it.skip(`not run: the app does not compose ${unit}`, () => {})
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
