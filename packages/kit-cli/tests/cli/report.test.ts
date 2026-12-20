/** The error report (`.claude/rules/kit/cli.md`, "Commands"): stderr line, stdout envelope. */
import { stripVTControlCharacters } from 'node:util'
import { describe, expect, it } from 'vitest'
import { CliApiError } from '../../src/api'
import { CliError, NotLoggedInError } from '../../src/errors'
import { reportError } from '../../src/report'

function report(error: unknown, json: boolean, debug = false) {
  const stdout: string[] = []
  const stderr: string[] = []
  reportError(error, {
    json,
    debug,
    stdout: chunk => stdout.push(chunk),
    stderr: line => stderr.push(stripVTControlCharacters(line)),
  })
  return { stdout: stdout.join(''), stderr }
}

const SERVER_ENVELOPE = {
  error: 'No deployment of that app there.',
  statusCode: 404,
  code: 'deployment_not_found',
  details: { app: 'x' },
}
const notFound = () =>
  new CliApiError({
    status: 404,
    message: SERVER_ENVELOPE.error,
    code: SERVER_ENVELOPE.code,
    body: SERVER_ENVELOPE,
  })

describe('reportError under --json', () => {
  it('writes the server’s envelope to stdout as the server sent it', () => {
    const { stdout } = report(notFound(), true)
    expect(JSON.parse(stdout)).toEqual(SERVER_ENVELOPE)
    expect(stdout.endsWith('\n')).toBe(true)
  })

  it('keeps keys the schema does not name, as the server sent them', () => {
    const body = { error: 'Busy', statusCode: 503, requestId: 'req-1' }
    const error = new CliApiError({ status: 503, message: 'Busy', body })
    expect(JSON.parse(report(error, true).stdout)).toEqual(body)
  })

  it('keeps the human line, with its code, on stderr', () => {
    expect(report(notFound(), true).stderr).toEqual([
      'error: No deployment of that app there. (deployment_not_found)',
    ])
  })

  it('keeps the hint under the human line', () => {
    const error = new CliApiError({
      status: 403,
      message: 'Forbidden',
      code: 'forbidden',
      body: { error: 'Forbidden', statusCode: 403, code: 'forbidden' },
    })
    const { stdout, stderr } = report(error, true)
    expect(JSON.parse(stdout)).toEqual({ error: 'Forbidden', statusCode: 403, code: 'forbidden' })
    expect(stderr).toEqual(['error: Forbidden (forbidden)', `  ${error.hint}`])
  })

  it('builds { error, statusCode } when the server’s body is not an envelope', () => {
    const error = new CliApiError({
      status: 502,
      message: 'GET /api/x failed with HTTP 502',
      body: '<html>Bad gateway</html>',
    })
    expect(JSON.parse(report(error, true).stdout)).toEqual({
      error: 'GET /api/x failed with HTTP 502',
      statusCode: 502,
    })
  })

  it('carries the CLI’s own code when the answer was not an error envelope', () => {
    const error = new CliApiError({
      status: 200,
      code: 'invalid_response',
      message: 'Unexpected response from GET /api/features',
      body: { features: [1] },
    })
    expect(JSON.parse(report(error, true).stdout)).toEqual({
      error: 'Unexpected response from GET /api/features',
      statusCode: 200,
      code: 'invalid_response',
    })
  })

  it('leaves out statusCode when no server answered', () => {
    const error = new CliApiError({
      status: 0,
      code: 'network_error',
      message: 'Could not reach http://x (ECONNREFUSED)',
    })
    expect(JSON.parse(report(error, true).stdout)).toEqual({
      error: 'Could not reach http://x (ECONNREFUSED)',
      code: 'network_error',
    })
  })

  it('reports a local CliError as { error }', () => {
    const { stdout, stderr } = report(new NotLoggedInError('rocketflare'), true)
    expect(JSON.parse(stdout)).toEqual({ error: 'Not logged in' })
    expect(stderr[0]).toBe('error: Not logged in')
    expect(stderr[1]).toContain('rocketflare login')
  })

  it('reports an unexpected error as { error } too', () => {
    const { stdout, stderr } = report(new TypeError('boom'), true)
    expect(JSON.parse(stdout)).toEqual({ error: 'boom' })
    expect(stderr).toEqual(['error: boom'])
  })

  it('reports a thrown value that is not an Error by its text', () => {
    const { stdout, stderr } = report('plain text', true)
    expect(JSON.parse(stdout)).toEqual({ error: 'plain text' })
    expect(stderr).toEqual(['error: plain text'])
  })

  it('makes a server’s message inert on stderr, and leaves the JSON as sent', () => {
    const message = 'bad\u001b]0;title\u0007 thing'
    const error = new CliApiError({
      status: 400,
      message,
      body: { error: message, statusCode: 400 },
    })
    const { stdout, stderr } = report(error, true)
    expect(stderr[0]).toBe('error: bad]0;title thing')
    expect(JSON.parse(stdout).error).toBe(message)
  })
})

describe('reportError without --json', () => {
  it('writes nothing to stdout', () => {
    const { stdout, stderr } = report(notFound(), false)
    expect(stdout).toBe('')
    expect(stderr).toEqual(['error: No deployment of that app there. (deployment_not_found)'])
  })

  it('prints the stack of an unexpected error only when debugging', () => {
    const error = new Error('boom')
    expect(report(error, false).stderr).toEqual(['error: boom'])
    expect(report(error, false, true).stderr).toEqual(['error: boom', `  ${error.stack}`])
  })

  it('prints no code for a CliError that has none', () => {
    expect(report(new CliError('Nothing to do'), false).stderr).toEqual(['error: Nothing to do'])
  })
})
