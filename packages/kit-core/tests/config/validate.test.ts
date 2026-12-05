import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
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
