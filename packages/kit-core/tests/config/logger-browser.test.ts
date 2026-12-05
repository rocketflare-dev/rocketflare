/**
 * `packages/kit-core/src/observability/logger.ts` under pino's BROWSER build — the one a Worker
 * bundle resolves (`pino`'s `browser` field), where every line goes through `console.*`. Without
 * `browser.serialize` the err serializers never run there, and an Error reaches the console as a
 * raw object, which the Workers log pipeline writes as `{}`. Node tests resolve pino's Node build,
 * so this file swaps the browser one in.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('pino', async () => {
  // @ts-expect-error pino ships no types for its browser build
  const browser = (await import('pino/browser.js')) as { default: unknown }
  return { default: browser.default }
})

const { createLogger } = await import('../../src/observability/logger')

afterEach(() => {
  vi.restoreAllMocks()
})

function captureError() {
  const lines: unknown[][] = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    lines.push(args)
  })
  return lines
}

describe('createLogger in a Worker (pino browser mode)', () => {
  it('logs an Error under `err` with its message and stack', () => {
    const lines = captureError()
    createLogger({ level: 'info' }).error({ err: new Error('boom') }, 'job failed')
    const written = JSON.parse(JSON.stringify(lines[0]?.[0]))
    expect(written.msg).toBe('job failed')
    expect(written.err.msg).toBe('boom')
    expect(written.err.stack).toContain('boom')
  })

  it('logs an Error passed as the only argument with its message and stack', () => {
    const lines = captureError()
    createLogger({ level: 'info' }).error(new Error('kaput'))
    const written = JSON.parse(JSON.stringify(lines[0]?.[0]))
    expect(written.msg).toBe('kaput')
    expect(written.stack).toContain('kaput')
  })
})
