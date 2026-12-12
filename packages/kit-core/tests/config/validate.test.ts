import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { createRouter } from '../../src/http/router'
import { fieldLabel, validate, validationMessage } from '../../src/http/validate'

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

  // A message saying only "Invalid json" taught a caller nothing, and a code path ("content: String
  // must …") read badly in a toast: the message counts what failed and names the first field in words.
  it('says what failed: how many, and the first by its field, in words', async () => {
    const one = await request('/things', { method: 'POST' }, { app: router, json: { name: 'x' } })
    expect((await json<{ error: string }>(one)).error).toMatch(
      /^1 field is not valid — Name: Too small/
    )
    expect(
      validationMessage('json', [
        { path: ['contacts', 0, 'email'], message: 'Invalid email' },
        { path: ['body', 'themes', 1, 'title'], message: 'Required' },
      ])
    ).toBe('2 fields are not valid — Email: Invalid email (and 1 more)')
    expect(validationMessage('query', [{ path: ['page'], message: 'Expected number' }])).toBe(
      '1 query parameter is not valid — Page: Expected number'
    )
    expect(validationMessage('json', [{ path: [], message: 'At least one field' }])).toBe(
      '1 field is not valid — At least one field'
    )
  })

  it('counts by field, and keeps every issue in details', async () => {
    const wide = createRouter()
    wide.onError(errorHandler)
    wide.post(
      '/wide',
      validate('json', z.object({ a: z.string(), b: z.string(), c: z.string(), d: z.string() })),
      c => c.json({})
    )
    const res = await request('/wide', { method: 'POST' }, { app: wide, json: { nested: true } })
    const body = await json<{ error: string; details: unknown[] }>(res)
    expect(body.error).toMatch(/^4 fields are not valid — A: .+ \(and 3 more\)$/)
    expect(body.details).toHaveLength(4)
  })
})

describe('fieldLabel', () => {
  it('names the last named segment of a path, camelCase and snake_case split, in sentence case', () => {
    expect(fieldLabel(['content'])).toBe('Content')
    expect(fieldLabel(['contacts', 0, 'email'])).toBe('Email')
    expect(fieldLabel(['deliveryWindowNotes'])).toBe('Delivery window notes')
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
