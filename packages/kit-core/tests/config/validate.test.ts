import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { fieldLabel, validationMessage } from '../../src/http/internal/validation-message'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { createRouter } from '../../src/http/router'
import { validate } from '../../src/http/validate'

const router = createRouter()
router.onError(errorHandler)
router.post('/things', validate('json', z.object({ name: z.string().min(2) })), c => {
  const body = c.req.valid('json')
  return c.json({ name: body.name.toUpperCase() })
})

describe('validate()', () => {
  it('passes typed data through on success', async () => {
    const res = await request('/things', { method: 'POST' }, { app: router, json: { name: 'ok' } })
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ name: 'OK' })
  })

  it('returns the shared 400 envelope with zod issues on failure', async () => {
    const res = await request('/things', { method: 'POST' }, { app: router, json: { name: 'x' } })
    expect(res.status).toBe(400)
    const body = await json<{ code: string; details: Array<{ path: string[] }> }>(res)
    expect(body).toMatchObject({ statusCode: 400, code: ERROR_CODES.validationFailed })
    expect(body.details[0]?.path).toEqual(['name'])
  })

  // Found in the field: the message said only "Invalid json", so a caller showing it learned
  // nothing about which field to fix.
  it('names the failing fields in the message', async () => {
    const res = await request('/things', { method: 'POST' }, { app: router, json: { name: 'x' } })
    const body = await json<{ error: string }>(res)
    expect(body.error).toMatch(/^Invalid json: name: /)
  })

  it('names at most three issues, then counts the rest', async () => {
    const wide = createRouter()
    wide.onError(errorHandler)
    wide.post(
      '/wide',
      validate('json', z.object({ a: z.string(), b: z.string(), c: z.string(), d: z.string() })),
      c => c.json({})
    )
    const res = await request('/wide', { method: 'POST' }, { app: wide, json: { nested: true } })
    const body = await json<{ error: string; details: unknown[] }>(res)
    expect(body.error).toMatch(/^Invalid json: a: .+; b: .+; c: .+ \(\+1 more\)$/)
    expect(body.details).toHaveLength(4)
  })
})

// The opt-in wording (`VALIDATION_MESSAGES=fields`): found in an app's replant, where a message
// naming a code path ("content: String must …") read badly in a toast. Opt-in because the default
// is matched by API clients and published plugins' tests.
describe('validate() with VALIDATION_MESSAGES=fields', () => {
  const fieldsRouter = (style: 'paths' | 'fields' | undefined) => {
    const app = createRouter()
    app.onError(errorHandler)
    app.use('*', async (c, next) => {
      c.set('config', { VALIDATION_MESSAGES: style } as never)
      await next()
    })
    app.post(
      '/things',
      validate('json', z.object({ name: z.string().min(2), a: z.string(), b: z.string() })),
      c => c.json({})
    )
    return app
  }

  it('says how many failed, and the first by its field in words', async () => {
    const res = await request(
      '/things',
      { method: 'POST' },
      { app: fieldsRouter('fields'), json: { name: 'x', a: 'a', b: 'b' } }
    )
    expect((await json<{ error: string }>(res)).error).toMatch(
      /^1 field is not valid — Name: Too small/
    )
    expect(
      validationMessage(
        'json',
        [
          { path: ['contacts', 0, 'email'], message: 'Invalid email' },
          { path: ['body', 'themes', 1, 'title'], message: 'Required' },
        ],
        'fields'
      )
    ).toBe('2 fields are not valid — Email: Invalid email (and 1 more)')
    expect(
      validationMessage('query', [{ path: ['page'], message: 'Expected number' }], 'fields')
    ).toBe('1 query parameter is not valid — Page: Expected number')
    expect(validationMessage('json', [{ path: [], message: 'At least one field' }], 'fields')).toBe(
      '1 field is not valid — At least one field'
    )
  })

  it('counts by field, and keeps every issue in details', async () => {
    const res = await request(
      '/things',
      { method: 'POST' },
      { app: fieldsRouter('fields'), json: { nested: true } }
    )
    const body = await json<{ error: string; details: unknown[] }>(res)
    expect(body.error).toMatch(/^3 fields are not valid — Name: .+ \(and 2 more\)$/)
    expect(body.details).toHaveLength(3)
  })

  it('paths, or no choice at all, keeps the default wording', async () => {
    for (const style of ['paths', undefined] as const) {
      const res = await request(
        '/things',
        { method: 'POST' },
        { app: fieldsRouter(style), json: { name: 'x', a: 'a', b: 'b' } }
      )
      expect((await json<{ error: string }>(res)).error).toMatch(/^Invalid json: name: /)
    }
  })
})

describe('fieldLabel', () => {
  it('names the last named segment of a path, camelCase and snake_case split, in sentence case', () => {
    expect(fieldLabel(['content'])).toBe('Content')
    expect(fieldLabel(['contacts', 0, 'email'])).toBe('Email')
    expect(fieldLabel(['unitSellAmount'])).toBe('Unit sell amount')
    expect(fieldLabel(['expected_close_date'])).toBe('Expected close date')
    expect(fieldLabel(['items', '3'])).toBe('Items')
  })

  it('a path with no name in it names nothing', () => {
    expect(fieldLabel([])).toBeNull()
    expect(fieldLabel([0])).toBeNull()
    expect(fieldLabel([Symbol('x')])).toBeNull()
  })
})
