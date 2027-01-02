/**
 * A test that writes to the console fails: a warning nobody reads is a fault nobody sees. Every
 * test project of the kit has this as its first setup file (`vitest.config.ts` here, the packages'
 * in `packages/kit-testkit/src/setup/pkg-vitest.config.ts`), so its hooks run last.
 *
 * A test that means to cause output catches it (`vi.spyOn(console, 'error').mockImplementation(…)`)
 * and asserts it where the output is the behaviour. Server code writes through its logger, which
 * `LOG_LEVEL=silent` holds.
 *
 * A plugin's own tests, run in this checkout with the plugin added, are its repository's to hold.
 *
 * It sees `console.*` in the test's own process: not a child process, nor pino under Node, which
 * writes to the file descriptor.
 */
import { format } from 'node:util'
import { afterAll, afterEach, beforeEach, expect } from 'vitest'

const METHODS = ['debug', 'error', 'info', 'log', 'trace', 'warn'] as const
/** An added plugin's folder: every one but the kit's own example. */
const PLUGIN_TEST = /\/(?:packages\/plugin-|src\/plugins\/)(?!example-feature\/)[^/]+\//
const GUARDED = Symbol.for('rocketflare.kit-only.console-guard')

type Guarded = Console & { [GUARDED]?: string[] }

/** What was written and not caught. On the console, as a shared registry runs this once per file. */
function writesOf(target: Guarded): string[] {
  const known = target[GUARDED]
  if (known) return known
  const writes: string[] = []
  target[GUARDED] = writes
  for (const method of METHODS) {
    const write = target[method].bind(target)
    target[method] = (...args: unknown[]) => {
      writes.push(`console.${method}: ${format(...args).split('\n')[0]}`)
      write(...args)
    }
  }
  return writes
}

const writes = writesOf(console)

function refuseWrites(): void {
  const found = writes.splice(0)
  if (found.length === 0 || PLUGIN_TEST.test(expect.getState().testPath ?? '')) return
  throw new Error(
    `Nothing may write to the console during a test. Fix what it says, or catch it where the test means it (tests/kit-only/console-guard.ts):\n${found.join('\n')}`
  )
}

/**
 * Testing Library asks React for its `act` warnings in a `beforeAll` it registers on import, and a
 * shared registry imports it once: without this, only a worker's first file would have them.
 */
beforeEach(() => {
  if (typeof document !== 'undefined') {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  }
})

afterEach(refuseWrites)
/** What was written outside a test: in a `beforeAll`, or after the last one. */
afterAll(refuseWrites)
