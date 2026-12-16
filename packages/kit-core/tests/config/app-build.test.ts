/**
 * `appBuildHeader` (`config` project, no database): every answer beneath its mount names the
 * build the Worker runs in `X-App-Build`, errors included; a route's own value and an immutable
 * response are left alone. Unbuilt (as here: no define), the build is `dev`.
 */
import { APP_BUILD_HEADER, DEV_BUILD_ID } from '@rocketflare/kit-contracts/app-build'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { appBuildHeader, workerBuildId } from '../../src/http/middleware/app-build'
import type { AppEnv } from '../../src/http/types'

function app() {
  const hono = new Hono<AppEnv>()
  hono.onError((_err, c) => c.json({ error: 'boom', statusCode: 500 }, 500))
  hono.use('/api/*', appBuildHeader)
  hono.get('/api/ok', c => c.json({ ok: true }))
  hono.get('/api/boom', () => {
    throw new Error('boom')
  })
  hono.get('/api/own', c => {
    c.header(APP_BUILD_HEADER, 'route')
    return c.json({ ok: true })
  })
  hono.get('/api/passthrough', () => Response.redirect('http://localhost/elsewhere', 302))
  hono.get('/page', c => c.text('page'))
  return hono
}

describe('appBuildHeader', () => {
  it('is dev where no build defined it', () => {
    expect(workerBuildId()).toBe(DEV_BUILD_ID)
  })

  it('names the build on an API answer and on an error', async () => {
    const hono = app()
    for (const path of ['/api/ok', '/api/boom']) {
      const res = await hono.request(path)
      expect(res.headers.get(APP_BUILD_HEADER), path).toBe(DEV_BUILD_ID)
    }
  })

  it('keeps a route’s own value, passes an immutable response through, and stays off other paths', async () => {
    const hono = app()
    expect((await hono.request('/api/own')).headers.get(APP_BUILD_HEADER)).toBe('route')
    const passthrough = await hono.request('/api/passthrough')
    expect(passthrough.status).toBe(302)
    expect((await hono.request('/page')).headers.get(APP_BUILD_HEADER)).toBeNull()
  })
})
