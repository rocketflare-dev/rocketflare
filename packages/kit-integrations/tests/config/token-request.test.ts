/**
 * The token and revocation requests on the real runtime: workerd's fetch throws on
 * `redirect: 'error'` (it needs the fetch_redirect_error flag), so every OAuth exchange asks for
 * 'manual' and refuses a 3xx itself. Node's fetch accepts 'error', which is why only a test that
 * reads the mode catches it.
 */
import { describe, expect, it } from 'vitest'
import { IntegrationError, OAuthGrantError } from '../../src/client/errors'
import { requestRevocation, requestToken } from '../../src/client/oauth'

const TOKEN_URL = 'https://login.vendor.example/oauth/token'

function recording(response: () => Response) {
  const seen: RequestInit[] = []
  const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
    seen.push(init ?? {})
    return response()
  }) as typeof fetch
  return { seen, fetchImpl }
}

describe('OAuth requests on workerd', () => {
  it('asks for manual redirects, never error, which workerd refuses', async () => {
    const { seen, fetchImpl } = recording(() =>
      Response.json({ access_token: 'a', expires_in: 60 })
    )
    await requestToken(fetchImpl, TOKEN_URL, ['login.vendor.example'], { grant_type: 'x' })
    expect(seen.map(init => init.redirect)).toEqual(['manual'])
  })

  it('refuses a redirect from the token endpoint instead of following it with the grant', async () => {
    const { fetchImpl } = recording(
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })
    )
    await expect(
      requestToken(fetchImpl, TOKEN_URL, ['login.vendor.example'], { grant_type: 'x' })
    ).rejects.toBeInstanceOf(IntegrationError)
  })

  it('revocation asks for manual redirects too, and a 3xx is a refusal', async () => {
    const { seen, fetchImpl } = recording(
      () => new Response(null, { status: 307, headers: { location: 'https://evil.example/' } })
    )
    await expect(
      requestRevocation(
        fetchImpl,
        'https://login.vendor.example/oauth/revoke',
        ['login.vendor.example'],
        {
          token: 't',
        }
      )
    ).rejects.toBeInstanceOf(IntegrationError)
    expect(seen.map(init => init.redirect)).toEqual(['manual'])
  })
})

describe('a refused grant', () => {
  const ask = (response: () => Response) =>
    requestToken(recording(response).fetchImpl, TOKEN_URL, ['login.vendor.example'], {
      grant_type: 'refresh_token',
    }).catch(e => e)

  it.each([
    ['invalid_grant', 400, true],
    ['bad_refresh_token', 200, true],
    ['incorrect_client_credentials', 200, false],
  ])('%s with status %i is a refusal; dead credential: %s', async (error, status, invalid) => {
    const failure = await ask(() => Response.json({ error }, { status }))
    expect(failure).toBeInstanceOf(OAuthGrantError)
    expect(failure).toMatchObject({ oauthError: error, status, invalid })
  })

  it('keeps nothing of the body that is not a code', async () => {
    const failure = await ask(() => Response.json({ error: 'token abc-secret was refused' }))
    expect(failure).toBeInstanceOf(OAuthGrantError)
    expect(JSON.stringify([failure.message, failure.oauthError])).not.toContain('abc-secret')
  })

  it('an answer with neither a token nor an error is the vendor failing, not a refusal', async () => {
    const failure = await ask(() => Response.json({ ok: true }))
    expect(failure).toBeInstanceOf(IntegrationError)
    expect(failure.code).toBe('token_unavailable')
  })
})
