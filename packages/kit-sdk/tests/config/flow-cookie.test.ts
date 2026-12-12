/**
 * A unit's own auth flow cookie through `@rocketflare/kit-sdk/http` alone: `setFlowCookie`
 * on the start, `readFlowCookie` + `clearFlowCookie` on the callback, over `cookieJar(c)`. A
 * plugin's OAuth connect holds its state, verifier and return path this way, and before
 * these were published it reached kit-core's cookies module for them.
 *
 *   - deployed: written under its `__Host-` name, HttpOnly, Secure, SameSite=Lax, Path=/, 10 minutes;
 *     read back from the request and cleared on the response;
 *   - a local http app: written under the port's dev name without Secure, and read back by it;
 *   - scoped to the unit: the kit's session and OAuth-state cookies, another unit's prefix, a bare
 *     name and a dev-scoped name are refused, by the helpers and by the jar itself, and a core
 *     route (no unit stamped) gets no jar.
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

/** `unitId: null` is a core route: no unit stamped. */
function flowApp(config: Partial<CoreConfig>, unitId: string | null = 'fixture') {
  const app = createRouter()
  app.use('*', async (c, next) => {
    c.set('config', config as AppEnv['Variables']['config'])
    if (unitId !== null) c.set('unitId', unitId)
    await next()
  })
  // Runs one cookie operation named by the query, answering `ok` or `refused`.
  app.get('/try', c => {
    const name = c.req.query('name') ?? ''
    const op = c.req.query('op')
    try {
      const jar = cookieJar(c)
      if (op === 'set') setFlowCookie(jar, name, 'v')
      else if (op === 'read') readFlowCookie(jar, name)
      else if (op === 'clear') clearFlowCookie(jar, name)
      else if (op === 'jar-get') jar.get(name)
      else if (op === 'jar-set') jar.set(name, 'v', { path: '/', secure: true })
      else if (op === 'jar-delete') jar.delete(name, { path: '/', secure: true })
      else if (op !== 'jar') throw new Error(`unknown op ${op}`)
      return c.text('ok')
    } catch {
      return c.text('refused')
    }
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

describe('a unit’s flow cookie is the unit’s own', () => {
  const deployed = { APP_ENV: 'production', APP_URL: 'https://app.example.com' } as const
  const local = { APP_ENV: 'development', APP_URL: 'http://localhost:3000' } as const
  const OPS = ['set', 'read', 'clear', 'jar-get', 'jar-set', 'jar-delete'] as const

  async function attempt(
    app: ReturnType<typeof flowApp>,
    op: string,
    name: string,
    origin = 'https://app.example.com'
  ) {
    const q = new URLSearchParams({ op, name })
    return (await app.request(`${origin}/try?${q}`)).text()
  }

  it('refuses the kit’s session and OAuth-state cookies, on every helper and the jar', async () => {
    // A unit named `oauth` would otherwise own `__Host-oauth_state` by prefix alone.
    for (const [unit, name] of [
      ['fixture', '__Host-session'],
      ['fixture', '__Host-oauth_state'],
      ['oauth', '__Host-oauth_state'],
      ['session', '__Host-session'],
    ] as const) {
      const app = flowApp(deployed, unit)
      for (const op of OPS)
        expect(await attempt(app, op, name), `${unit} ${op} ${name}`).toBe('refused')
    }
  })

  it('refuses another unit’s prefix, a bare name and a dev-scoped name', async () => {
    const app = flowApp(deployed)
    for (const name of [
      '__Host-other_oauth',
      '__Host-fixture-two_oauth',
      '__Host-fixture',
      '__Host-fixture_',
      'fixture_oauth',
      'oauth_state',
      'dev-session-3000',
    ]) {
      for (const op of OPS) expect(await attempt(app, op, name), `${op} ${name}`).toBe('refused')
    }
    const onLocal = flowApp(local)
    expect(await attempt(onLocal, 'jar-get', 'dev-session-3000', 'http://localhost:3000')).toBe(
      'refused'
    )
  })

  it('lets the unit’s own prefix through, deployed and on a local http app', async () => {
    for (const op of OPS) {
      expect(await attempt(flowApp(deployed), op, NAME), op).toBe('ok')
      expect(await attempt(flowApp(local), op, NAME, 'http://localhost:3000'), op).toBe('ok')
    }
  })

  it('gives a core route (no unit stamped) no jar', async () => {
    expect(await attempt(flowApp(deployed, null), 'jar', NAME)).toBe('refused')
  })
})
