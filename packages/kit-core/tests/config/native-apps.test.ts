/**
 * Which native apps units may declare for sign-in (`identity/sign-in/native-apps.ts`): a redirect
 * that could run code, travel in the clear or match more than was meant is refused when the app is
 * built, and a development-only app counts only where `APP_ENV` was given the value `development`.
 */
import { createApp } from '@kit-app/api/index'
import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { isGiven } from '../../src/config/build'
import {
  assertNativeSignInApps,
  type NativeSignInApp,
  nativeSignInApps,
  redirectMatches,
} from '../../src/identity/sign-in/native-apps'
import type { CoreUnit } from '../../src/units/units'

const unit = (id: string, ...apps: Partial<NativeSignInApp>[]) =>
  ({ id, kind: 'plugin', nativeSignIn: apps }) as unknown as CoreUnit
const declare = (redirectUri: string, name = 'Acme') =>
  assertNativeSignInApps([unit('acme', { name, redirectUri })])

describe('assertNativeSignInApps', () => {
  it.each([
    'https://app.acme.test/auth/done',
    'https://app.acme.test:8443/auth',
    'acme://auth',
    'com.acme.app://auth/done',
    'http://127.0.0.1/callback',
    'http://[::1]/callback',
  ])('takes %s', uri => {
    expect(() => declare(uri)).not.toThrow()
  })

  it.each([
    ['code', 'javascript://auth/%0aalert(1)'],
    ['code', 'javascript:alert(1)'],
    ['a document', 'data:text/html,hi'],
    ['a document', 'blob:https://app.acme.test/x'],
    ['a script', 'vbscript://auth'],
    ['a file', 'file:///etc/hosts'],
    ['an Android intent', 'intent://auth'],
    ['another program', 'mailto://auth'],
    ['a socket', 'wss://app.acme.test/auth'],
    ['the clear', 'http://app.acme.test/auth'],
    ['localhost, which another program may answer for', 'http://localhost/callback'],
    ['a loopback with a port', 'http://127.0.0.1:8000/callback'],
    ['a loopback in another form', 'http://127.1/callback'],
    ['a loopback look-alike', 'http://127.0.0.1.evil.test/callback'],
    ['a wildcard', 'https://*.acme.test/auth'],
    ['a user', 'https://app.acme.test@evil.test/auth'],
    ['a query', 'https://app.acme.test/auth?next=1'],
    ['a fragment', 'https://app.acme.test/auth#x'],
    ['another case', 'https://App.acme.test/auth'],
    ['the default port', 'https://app.acme.test:443/auth'],
    ['a dot segment', 'https://app.acme.test/x/../auth'],
    ['no path', 'https://app.acme.test'],
    ['a scheme with no name after it', 'acme:auth'],
    ['a scheme alone', 'acme://'],
    ['a scheme in another case', 'Acme://auth'],
    ['a scheme name in another case', 'acme://Auth'],
    ['no URL', 'auth'],
    ['nothing', ''],
  ])('refuses %s: %s', (_what, uri) => {
    expect(() => declare(uri)).toThrow(/the unit 'acme'/)
  })

  it('refuses a name the page could not show', () => {
    for (const name of ['', ' ', 'x'.repeat(61), 'Acme\u202egnp', 'Ac\nme']) {
      expect(() => declare('acme://auth', name)).toThrow(/name/)
    }
  })

  it('refuses one redirect declared twice, naming both units', () => {
    const app = { name: 'Acme', redirectUri: 'acme://auth' }
    expect(() => assertNativeSignInApps([unit('one', app), unit('two', app)])).toThrow(
      /'two'.*'one'/
    )
  })

  it('stops the app when it is built', () => {
    const bad = unit('acme', { name: 'Acme', redirectUri: 'http://app.acme.test/auth' })
    expect(() => createApp([...kit.units, bad] as never)).toThrow(/nativeSignIn/)
  })
})

describe('nativeSignInApps', () => {
  const units = [
    unit(
      'acme',
      { name: 'Acme', redirectUri: 'acme://auth' },
      { name: 'Preview', redirectUri: 'acme-preview://auth', developmentOnly: true }
    ),
  ]
  const names = (cfg: { APP_ENV: string }) =>
    nativeSignInApps(units, cfg as never).map(app => app.name)
  const envWithout = (key: string) => {
    const env = { ...createTestEnv() } as Record<string, unknown>
    delete env[key]
    return env as never
  }

  it('counts a development-only app where APP_ENV is given as development', () => {
    const cfg = loadConfig(createTestEnv({ APP_ENV: 'development' } as never))
    expect(isGiven(cfg, 'APP_ENV')).toBe(true)
    expect(names(cfg)).toEqual(['Acme', 'Preview'])
  })

  it('not where it is missing, another environment, or a config nothing vouches for', () => {
    const missing = loadConfig(envWithout('APP_ENV'))
    expect(missing.APP_ENV).toBe('development')
    expect(names(missing)).toEqual(['Acme'])
    expect(names(loadConfig(createTestEnv({ APP_ENV: 'production' } as never)))).toEqual(['Acme'])
    expect(names({ APP_ENV: 'development' })).toEqual(['Acme'])
  })
})

describe('redirectMatches', () => {
  const APP_LINK = 'https://app.acme.test/auth/done'
  const SCHEME = 'acme-fixture://auth'
  const LOOPBACK = 'http://127.0.0.1/callback'

  it.each([
    [APP_LINK, 'a trailing slash', `${APP_LINK}/`],
    [APP_LINK, 'a prefix', APP_LINK.slice(0, -1)],
    [APP_LINK, 'another case', APP_LINK.replace('acme', 'ACME')],
    [APP_LINK, 'a path in another case', APP_LINK.replace('done', 'Done')],
    [APP_LINK, 'a user before the host', APP_LINK.replace('https://', 'https://app.acme.test@')],
    [APP_LINK, 'a look-alike host', 'https://app.acme.test.evil.test/auth/done'],
    [APP_LINK, 'a port', APP_LINK.replace('.test/', '.test:8443/')],
    [APP_LINK, 'the default port', APP_LINK.replace('.test/', '.test:443/')],
    [APP_LINK, 'a query', `${APP_LINK}?next=1`],
    [APP_LINK, 'a fragment', `${APP_LINK}#x`],
    [APP_LINK, 'http', APP_LINK.replace('https', 'http')],
    [APP_LINK, 'a dot segment', APP_LINK.replace('/auth', '/x/../auth')],
    [SCHEME, 'a longer scheme name', `${SCHEME}x`],
    [SCHEME, 'a scheme with a slash', `${SCHEME}/`],
    [LOOPBACK, 'a loopback on localhost', 'http://localhost:9000/callback'],
    [LOOPBACK, 'a loopback path', 'http://127.0.0.1:9000/callback/x'],
    [LOOPBACK, 'a loopback port out of range', 'http://127.0.0.1:70000/callback'],
  ])('%s does not match %s: %s', (declared, _what, requested) => {
    expect(redirectMatches(declared, requested)).toBe(false)
  })

  it('varies the port of a loopback redirect and nothing else', () => {
    const loopback = 'http://[::1]/callback'
    expect(redirectMatches(loopback, 'http://[::1]:4000/callback')).toBe(true)
    for (const other of [
      loopback,
      'http://[::1]:0/callback',
      'http://[::1]:04000/callback',
      'http://[::1]:99999/callback',
      'http://127.0.0.1:4000/callback',
      'http://[::1]:4000/callback?x=1',
    ]) {
      expect(redirectMatches(loopback, other)).toBe(false)
    }
  })
})
