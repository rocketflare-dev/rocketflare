/**
 * A unit's own auth flow cookie through `@rocketflare/kit-sdk/http` alone: `setFlowCookie`
 * on the start, `readFlowCookie` + `clearFlowCookie` on the callback, over `cookieJar(c)`. A
 * plugin's OAuth connect holds its state, verifier and return path this way, and before
 * these were published it reached kit-core's cookies module for them.
 *
 *   - deployed: written under its `__Host-` name, HttpOnly, Secure, SameSite=Lax, Path=/, 10 minutes;
 *     read back from the request and cleared on the response;
 *   - a local http app: written under the port's dev name without Secure, and read back by it.
 */

import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { describe, expect, it } from 'vitest'
import {
  clearFlowCookie,
  cookieJar,
  createRouter,
  readFlowCookie,
  setFlowCookie,
} from '../../src/http'

const NAME = '__Host-fixture_oauth'

function flowApp(config: Partial<CoreConfig>) {
  const app = createRouter()
  app.use('*', async (c, next) => {
    c.set('config', config as AppEnv['Variables']['config'])
    await next()
  })
  app.get('/start', c => {
    setFlowCookie(cookieJar(c), NAME, 'state-1')
    return c.text('started')
  })
  app.get('/callback', c => {
    const jar = cookieJar(c)
    const value = readFlowCookie(jar, NAME) ?? 'none'
    clearFlowCookie(jar, NAME)
    return c.text(value)
  })
  return app
}

const cookiePair = (setCookie: string) => setCookie.split(';')[0] ?? ''

describe('a unit’s flow cookie, through kit-sdk/http', () => {
  it('round-trips under its __Host- name when deployed, and is cleared on the callback', async () => {
    const app = flowApp({ APP_ENV: 'production', APP_URL: 'https://app.example.com' })
    const started = await app.request('https://app.example.com/start')
    const set = started.headers.get('set-cookie') ?? ''
    expect(set).toMatch(/^__Host-fixture_oauth=state-1;/)
    expect(set).toMatch(/Max-Age=600/)
    expect(set).toMatch(/HttpOnly/)
    expect(set).toMatch(/Secure/)
    expect(set).toMatch(/SameSite=Lax/)
    expect(set).toMatch(/Path=\//)

    const back = await app.request('https://app.example.com/callback', {
      headers: { cookie: cookiePair(set) },
    })
    expect(await back.text()).toBe('state-1')
    expect(back.headers.get('set-cookie')).toMatch(/^__Host-fixture_oauth=;.*Max-Age=0/)
  })

  it('is written under the port’s dev name, without Secure, on a local http app', async () => {
    const app = flowApp({ APP_ENV: 'development', APP_URL: 'http://localhost:3000' })
    const started = await app.request('http://localhost:3000/start')
    const set = started.headers.get('set-cookie') ?? ''
    expect(set).toMatch(/^dev-fixture_oauth-3000=state-1;/)
    expect(set).not.toMatch(/Secure/)

    const back = await app.request('http://localhost:3000/callback', {
      headers: { cookie: cookiePair(set) },
    })
    expect(await back.text()).toBe('state-1')
  })

  it('reads nothing when the request carries no flow cookie', async () => {
    const app = flowApp({ APP_ENV: 'production', APP_URL: 'https://app.example.com' })
    const back = await app.request('https://app.example.com/callback')
    expect(await back.text()).toBe('none')
  })
})
