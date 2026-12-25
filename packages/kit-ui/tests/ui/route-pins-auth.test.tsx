/**
 * Route pins, `/auth` (`route:auth`): the request each sign-in hook sends, byte for byte, and what
 * it does with each answer it branches on (`helpers/hook-pins.tsx`). Written before the hooks
 * were built from their contracts; they must pass unchanged after.
 */

import { errorResponse, IDS, jsonResponse, makeSession } from '@rocketflare/kit-testkit/integration'
import { act } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionQueryOptions, useAuth } from '../../src/hooks/useAuth'
import { authMethodsQueryOptions } from '../../src/hooks/useAuthMethods'
import { useCliSignIn } from '../../src/hooks/useCliSignIn'
import { linkedProvidersQueryOptions, useUnlinkProvider } from '../../src/hooks/useProfile'
import { useSignIn } from '../../src/hooks/useSignIn'
import { overrideHardNavigateForTests } from '../../src/navigation/navigation'
import { mutate, pinHook, recordRequests, sentPins } from './helpers/hook-pins'

const navigations: string[] = []
afterEach(() => {
  navigations.length = 0
  overrideHardNavigateForTests(null)
})
const recordNavigations = () => overrideHardNavigateForTests(url => navigations.push(url))

/** A query factory's `queryFn`, run on its own. */
const run = (options: { queryFn?: any; queryKey: readonly unknown[] }) =>
  options.queryFn({ queryKey: options.queryKey, signal: new AbortController().signal, meta: {} })

describe('route pins: /auth', () => {
  it('session: GET /auth/session, parsed', async () => {
    const sent = recordRequests(() => jsonResponse(makeSession()), null)
    // `recordRequests` answers `/auth/session` itself; take the raw stub for this one.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        sent.push({ method: init.method ?? 'GET', url, body: undefined, init })
        return jsonResponse(makeSession())
      })
    )
    const session = await run(sessionQueryOptions())
    expect(await sentPins(sent)).toEqual(['GET /auth/session'])
    expect(session.user.id).toBe(IDS.user)
  })

  it('session: a 401 is "signed out" (null)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errorResponse(401, 'Not signed in', 'unauthorized'))
    )
    await expect(run(sessionQueryOptions())).resolves.toBeNull()
  })

  it('session: any other failure propagates (the retry panel)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errorResponse(500, 'Boom'))
    )
    await expect(run(sessionQueryOptions())).rejects.toMatchObject({ status: 500 })
  })

  it('selectTenant: POST /auth/select-tenant with the id; the answer replaces the session', async () => {
    const next = makeSession({ user: { ...makeSession().user, name: 'Switched' } })
    const sent = recordRequests(() => jsonResponse(next))
    const { result, queryClient } = pinHook(() => useAuth())
    await act(() => result.current.selectTenant(IDS.otherTenant))
    expect(await sentPins(sent)).toEqual([
      `POST /auth/select-tenant {"tenantId":"${IDS.otherTenant}"}`,
    ])
    expect(
      queryClient.getQueryData<{ user: { name: string } }>(['auth', 'session'])?.user.name
    ).toBe('Switched')
  })

  it('logout: POST /auth/logout with no body', async () => {
    const sent = recordRequests(() => new Response(null, { status: 204 }))
    const { result } = pinHook(() => useAuth())
    await act(() => result.current.logout())
    expect(await sentPins(sent)).toEqual(['POST /auth/logout'])
  })

  it('logout everywhere: POST /auth/logout/everywhere with no body', async () => {
    const sent = recordRequests(() => new Response(null, { status: 204 }))
    const { result } = pinHook(() => useAuth())
    await act(() => result.current.logoutEverywhere())
    expect(await sentPins(sent)).toEqual(['POST /auth/logout/everywhere'])
  })

  it('methods: GET /auth/methods', async () => {
    const sent = recordRequests(() =>
      jsonResponse({ magicLink: true, providers: [], devLogin: true })
    )
    await run(authMethodsQueryOptions())
    expect(await sentPins(sent)).toEqual(['GET /auth/methods'])
  })

  it('CLI confirm: POST /auth/cli/confirm, then the browser goes to the answer', async () => {
    recordNavigations()
    const sent = recordRequests(() =>
      jsonResponse({ redirectTo: 'http://127.0.0.1:8765/callback?key=k' })
    )
    const { result } = pinHook(() =>
      useCliSignIn({
        redirectUri: 'http://127.0.0.1:8765/callback',
        hostname: 'laptop',
        state: 'state-0123456789abcdef',
      })
    )
    await act(() => result.current.approve())
    expect(await sentPins(sent)).toEqual([
      'POST /auth/cli/confirm {"redirectUri":"http://127.0.0.1:8765/callback","hostname":"laptop","state":"state-0123456789abcdef"}',
    ])
    expect(navigations).toEqual(['http://127.0.0.1:8765/callback?key=k'])
  })

  it('CLI confirm: a refusal is "failed" and navigates nowhere', async () => {
    recordNavigations()
    recordRequests(() => errorResponse(400, 'Bad', 'invalid_redirect_uri'))
    const { result } = pinHook(() =>
      useCliSignIn({ redirectUri: 'http://x/callback', hostname: undefined, state: undefined })
    )
    await act(() => result.current.approve())
    expect(result.current.phase).toBe('failed')
    expect(navigations).toEqual([])
  })

  it('dev login: POST /auth/dev-login with the email and return path, then a full-page load', async () => {
    recordNavigations()
    const sent = recordRequests(() => jsonResponse(makeSession()))
    const { result } = pinHook(() =>
      useSignIn({
        returnUrl: '/agents',
        setSearchParams: vi.fn(),
        autoLoginEmail: null,
        authenticated: false,
      })
    )
    await act(() => result.current.devLogin('olive@example.test'))
    expect(await sentPins(sent)).toEqual([
      'POST /auth/dev-login {"email":"olive@example.test","redirectTo":"/agents"}',
    ])
    expect(navigations).toEqual(['/agents'])
  })

  it('dev login: 403 sso_required lands back on the page with the code and the method', async () => {
    recordNavigations()
    recordRequests(() =>
      jsonResponse(
        { error: 'SSO', statusCode: 403, code: 'sso_required', details: { method: 'acme.sso' } },
        403
      )
    )
    const setSearchParams = vi.fn()
    const { result } = pinHook(() =>
      useSignIn({ returnUrl: '/', setSearchParams, autoLoginEmail: null, authenticated: false })
    )
    await act(() => result.current.devLogin('a@acme.test'))
    expect(navigations).toEqual([])
    expect(String(setSearchParams.mock.calls[0]?.[0])).toBe('error=sso_required&method=acme.sso')
  })

  it('OAuth: a full-page load of /auth/:provider carrying the return path', () => {
    recordNavigations()
    recordRequests()
    const { result } = pinHook(() =>
      useSignIn({
        returnUrl: '/documents?q=a b',
        setSearchParams: vi.fn(),
        autoLoginEmail: null,
        authenticated: false,
      })
    )
    act(() => result.current.signInWith('google'))
    expect(navigations).toEqual(['/auth/google?returnUrl=%2Fdocuments%3Fq%3Da%20b'])
  })

  it('magic link: POST /auth/magic-link/request with the parsed address', async () => {
    const sent = recordRequests(() => jsonResponse({ ok: true }, 202))
    const { result } = pinHook(() =>
      useSignIn({
        returnUrl: '/agents',
        setSearchParams: vi.fn(),
        autoLoginEmail: null,
        authenticated: false,
      })
    )
    act(() => result.current.setEmail(' Olive@Example.test '))
    await act(() => result.current.requestMagicLink({ preventDefault() {} } as never))
    expect(await sentPins(sent)).toEqual([
      'POST /auth/magic-link/request {"email":"olive@example.test","redirectTo":"/agents"}',
    ])
    expect(result.current.sentTo).toBe('olive@example.test')
  })

  it('linked providers: GET /auth/providers', async () => {
    const sent = recordRequests(() =>
      jsonResponse({ providers: [{ provider: 'google', createdAt: null }] })
    )
    const got = await run(linkedProvidersQueryOptions())
    expect(await sentPins(sent)).toEqual(['GET /auth/providers'])
    expect(got).toEqual({ providers: [{ provider: 'google', createdAt: null }] })
  })

  it('unlink: DELETE /auth/providers/:provider, encoded', async () => {
    const sent = recordRequests(() => new Response(null, { status: 204 }))
    const { result } = pinHook(() => useUnlinkProvider())
    await mutate(result.current, 'acme.sso')
    expect(await sentPins(sent)).toEqual(['DELETE /auth/providers/acme.sso'])
  })
})
