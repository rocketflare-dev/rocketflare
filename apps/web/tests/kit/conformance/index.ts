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
 */
import { describe } from 'vitest'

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
}

export function conformance<Implementation>(
  contract: string,
  title: (implementation: Implementation) => string,
  body: (implementation: Implementation) => void
): ConformanceSuite<Implementation> {
  if (!contract.trim()) throw new Error('conformance(): the contract id is empty')
  const run = (implementation: Implementation) => {
    describe(title(implementation), { meta: { conformance: contract } }, () => body(implementation))
  }
  return Object.assign(run, { contract })
}

/** The contract a test proves, or null when it is not in a conformance suite. */
export function contractOf(task: { meta: { conformance?: string } }): string | null {
  return task.meta.conformance ?? null
}
