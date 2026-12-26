/**
 * `packages/kit-core/src/observability/logger.ts` under pino's BROWSER build — the one a Worker
 * bundle resolves (`pino`'s `browser` field), where every line goes through `console.*`. Without
 * `browser.serialize` the err serializers never run there, and an Error reaches the console as a
 * raw object, which the Workers log pipeline writes as `{}`. Node tests resolve pino's Node build,
 * so this file swaps the browser one in.
 */
import { DrizzleQueryError } from 'drizzle-orm'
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
    // kit-core's `serializeError` (log-error.ts) names it `message`, as its Node twin does.
    expect(written.err.message).toBe('boom')
    expect(written.err.stack).toContain('boom')
  })

  it('writes the fields every line carries, on a child too, and holds the level', () => {
    const lines: Record<string, unknown>[] = []
    const write = (line: Record<string, unknown>) => lines.push(JSON.parse(JSON.stringify(line)))
    vi.spyOn(console, 'info').mockImplementation(write)
    vi.spyOn(console, 'debug').mockImplementation(write)
    const logger = createLogger({ level: 'info', base: { env: 'staging', release: '1.2.3' } })
    logger.info({ a: 1 }, 'root')
    logger.child({ requestId: 'r1' }).info('child')
    logger.debug('below the level')
    expect(lines).toEqual([
      expect.objectContaining({ level: 30, env: 'staging', release: '1.2.3', a: 1, msg: 'root' }),
      expect.objectContaining({ env: 'staging', release: '1.2.3', requestId: 'r1', msg: 'child' }),
    ])
  })

  it('hands a log transmit each line at its level, its fields and errors scrubbed', () => {
    captureError()
    const sent: { level: string; line: string }[] = []
    const logger = createLogger({
      level: 'info',
      base: { release: '1.2.3' },
      transmit: { send: (level, event) => sent.push({ level, line: JSON.stringify(event) }) },
    })
    logger.debug('below the level')
    logger.error({ err: failedQuery(), e: failedQuery() }, 'save failed')
    logger.error(failedQuery())
    expect(sent.map(s => s.level)).toEqual(['error', 'error'])
    for (const { line } of sent) {
      expect(line).toContain('Failed query')
      expect(line).toContain('"release":"1.2.3"')
      expect(line).not.toContain('alice@example.com')
    }
  })

  it('logs an Error passed as the only argument with its message and stack', () => {
    const lines = captureError()
    createLogger({ level: 'info' }).error(new Error('kaput'))
    const written = JSON.parse(JSON.stringify(lines[0]?.[0]))
    // Logged as `{ err }` under its message, so it goes through `serializeError` like any other.
    expect(written.msg).toBe('kaput')
    expect(written.err.message).toBe('kaput')
    expect(written.err.stack).toContain('kaput')
  })

  it("never writes a failed query's values: a drizzle error's params are people's data", () => {
    const lines = captureError()
    createLogger({ level: 'info' }).error({ err: failedQuery() }, 'Unhandled error')
    const written = JSON.stringify(lines[0]?.[0])
    expect(written).toContain('Failed query')
    expect(written).toContain('23505')
    expect(written).not.toContain('alice@example.com')
  })

  it("never writes a failed query's values when the error is the only argument, on a child too", () => {
    const lines = captureError()
    const logger = createLogger({ level: 'info' })
    logger.error(failedQuery())
    logger.child({ requestId: 'r1' }).error(failedQuery())
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      const written = JSON.stringify(line[0])
      expect(written).toContain('Failed query')
      expect(written).toContain('23505')
      expect(written).not.toContain('alice@example.com')
    }
  })

  it('serialises an Error under any key, and reduces a query-shaped object to its type', () => {
    const lines = captureError()
    const logger = createLogger({ level: 'info' })
    logger.error({ e: failedQuery() }, 'under e')
    logger.error(
      { failed: { query: 'select * from "users"', params: ['alice@example.com'] } },
      'a query'
    )
    expect(lines).toHaveLength(2)
    const [underE, query] = lines.map(line => JSON.parse(JSON.stringify(line[0])))
    expect(underE.e).toMatchObject({ type: 'Error', cause: { code: '23505' } })
    expect(underE.e.message).toContain('Failed query')
    expect(query.failed).toEqual({ type: 'Object' })
    expect(JSON.stringify(lines)).not.toContain('alice@example.com')
  })
})

function failedQuery() {
  const cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    detail: 'Key (email)=(alice@example.com) already exists.',
  })
  return new DrizzleQueryError(
    'insert into "users" ("email") values ($1)',
    ['alice@example.com'],
    cause
  )
}
