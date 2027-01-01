/**
 * A logged error has to say what went wrong. The Worker runs pino's BROWSER build, which drops an
 * Error's fields unless told to serialise (`err: {}` in every Workers log), so these tests drive
 * that build with the logger's own settings. What is written must also stay safe: a database error
 * carries the query's values, which are people's data.
 */
// @ts-expect-error pino ships no types for its browser build, which is what the Worker runs
import pino from 'pino/browser.js'
import { describe, expect, it } from 'vitest'
import { serializeError } from '../../src/observability/log-error'
import { loggerSettings } from '../../src/observability/logger'

function workerLog(fields: Record<string, unknown>) {
  const written: any[] = []
  const settings = loggerSettings({ level: 'info' })
  const logger = (pino as any)({
    ...settings,
    browser: { ...settings.browser, write: (line: unknown) => written.push(line) },
  })
  logger.warn(fields, 'failed')
  return JSON.parse(JSON.stringify(written[0]))
}

describe('a logged error in the Worker', () => {
  it('carries what went wrong, under err and under error', () => {
    expect(workerLog({ err: new Error('GRAPH_403') }).err).toMatchObject({
      type: 'Error',
      message: 'GRAPH_403',
    })
    expect(workerLog({ error: new TypeError('no folder') }).error).toMatchObject({
      type: 'TypeError',
      message: 'no folder',
    })
    expect(workerLog({ err: new Error('GRAPH_403') }).err.stack).toContain('at ')
  })

  it('keeps a plain string error as text', () => {
    expect(workerLog({ error: 'Resend 422' }).error).toBe('Resend 422')
  })
})

describe('serializeError', () => {
  it('never writes a database query’s values', () => {
    const failed = Object.assign(
      new Error('Failed query: select * from cases where phone = $1\nparams: 0871234567,Mary'),
      { query: 'select', params: ['0871234567', 'Mary'] }
    )
    const written = JSON.stringify(serializeError(failed))
    expect(written).toContain('Failed query')
    expect(written).not.toContain('0871234567')
    expect(written).not.toContain('Mary')
  })

  it('removes credentials, addresses and query strings', () => {
    const written = JSON.stringify(
      serializeError(
        new Error(
          'postgres://app:hunter2@db.example/x refused for sam@example.ie at https://x.test/cb?code=abc123 Bearer tok.en'
        )
      )
    )
    for (const secret of ['hunter2', 'sam@example.ie', 'abc123', 'tok.en']) {
      expect(written).not.toContain(secret)
    }
    expect(written).toContain('refused for')
  })

  it('keeps a code, a status and the cause, and no other property', () => {
    const error = Object.assign(
      new Error('outer', { cause: Object.assign(new Error('inner'), { code: '23505' }) }),
      { status: 409, detail: 'Key (email)=(sam) already exists', headers: { cookie: 'c' } }
    )
    expect(serializeError(error)).toMatchObject({
      message: 'outer',
      status: 409,
      cause: { message: 'inner', code: '23505' },
    })
    const written = JSON.stringify(serializeError(error))
    expect(written).not.toContain('already exists')
    expect(written).not.toContain('cookie')
  })

  it('keeps the ids a person reads the log for, and removes a token', () => {
    const id = '0b6f7f6e-3c1a-4d2b-9e8f-7a6b5c4d3e2f'
    const token = 'fakeR2vLk9WmX4pN7bYc1HdJ6sFgA3eUoT5iVx0K'
    expect(token).toHaveLength(40)
    const written = JSON.stringify(
      serializeError(
        new Error(
          `run ${id} (run_${id}) for tenant acme-holdings-group-international-ltd failed with ${token}`
        )
      )
    )
    expect(written).toContain(`run ${id}`)
    expect(written).toContain(`run_${id}`)
    expect(written).toContain('acme-holdings-group-international-ltd')
    expect(written).not.toContain(token)
  })

  it('writes a cause that is not an error as its type only', () => {
    const error = new Error('outer', {
      cause: { query: 'select', params: ['alice@example.com'] },
    })
    expect(serializeError(error)).toMatchObject({ message: 'outer', cause: { type: 'Object' } })
    expect(JSON.stringify(serializeError(error))).not.toContain('alice@example.com')
  })

  it('never throws: an error whose properties throw is written as its type', () => {
    const throwing = new TypeError('fine')
    Object.defineProperty(throwing, 'message', {
      get() {
        throw new Error('getter exploded')
      },
    })
    expect(serializeError(throwing)).toEqual({ type: 'TypeError', message: '[unserialisable]' })
    const deep = new Error('outer', { cause: throwing })
    expect(serializeError(deep)).toMatchObject({
      message: 'outer',
      cause: { type: 'TypeError', message: '[unserialisable]' },
    })
    // Under the logger too: the line is written, not thrown.
    expect(workerLog({ err: throwing }).err).toEqual({
      type: 'TypeError',
      message: '[unserialisable]',
    })
  })

  it('keeps a long message short', () => {
    const out = serializeError(new Error('word '.repeat(500))) as { message: string }
    expect(out.message.length).toBeLessThanOrEqual(500)
  })

  it('scrubs a 50k-character message in linear time', () => {
    for (const text of [
      'a'.repeat(50_000),
      `x${'?a'.repeat(25_000)}`,
      '/'.repeat(50_000),
      `${'a.'.repeat(25_000)}@`,
      `${'a@'.repeat(25_000)}`,
    ]) {
      const started = performance.now()
      serializeError(new Error(text))
      // Far above the few ms it takes, for a busy machine; a quadratic pattern takes seconds.
      expect(performance.now() - started, text.slice(0, 12)).toBeLessThan(500)
    }
  })

  it('never leaves part of an address the length cap cut through', () => {
    const text = `${'word '.repeat(199)}alice.longname@example.com ${'tail '.repeat(300)}`
    const error = new Error(text)
    // The stack's frames name the checkout's path, which may itself contain "example".
    error.stack = `Error: ${text}`
    expect(JSON.stringify(serializeError(error))).not.toMatch(/alice|example/)
  })

  it('leaves a package path in a stack alone, and still removes an address', () => {
    const error = new Error('failed for sam@example.ie')
    error.stack = [
      'Error: failed',
      '    at run (/app/node_modules/.pnpm/pkg@1.2.3/node_modules/pkg/index.js:1:1)',
      '    at go (/app/node_modules/@scope/pkg/dist/x.js:2:2)',
    ].join('\n')
    const out = serializeError(error) as { message: string; stack: string }
    expect(out.stack).toContain('pkg@1.2.3/node_modules/pkg/index.js')
    expect(out.stack).toContain('@scope/pkg/dist/x.js')
    expect(out.message).toBe('failed for [email]')
  })
})
