/**
 * `@rocketflare/kit-testkit/fixtures/cli`, the test context a domain's or a plugin's CLI test is
 * written with: logged in from its own environment (no file read or written), its fetch answering
 * by pathname and recording each call, output and log in memory; logged out, `requireClient`
 * refuses as the CLI does; the app's contracts handed on when given, the kit's own when not.
 */
import { existsSync } from 'node:fs'
import { EXIT_NOT_LOGGED_IN, exitCodeFor } from '@rocketflare/kit-cli/errors'
import { requireClient } from '@rocketflare/kit-cli/plugins/api'
import { buildKitContracts, type KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { describe, expect, it } from 'vitest'
import { commandTestContext, jsonResponse, TEST_CLI_NAMES } from '../../src/fixtures/cli'

// The kit's own contracts (the app's type is registry-shaped): the fixture only hands them on.
const contracts = buildKitContracts([]) as unknown as KitContracts

async function captureError(promise: Promise<unknown>): Promise<any> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected promise to reject')
}

describe('commandTestContext', () => {
  it('is logged in, answers from its routes, records the call and keeps the output', async () => {
    const t = await commandTestContext({
      contracts,
      routes: { '/api/thing': url => jsonResponse({ page: url.searchParams.get('page') }) },
    })
    const { data } = await requireClient(t.ctx).request('GET', '/api/thing', { query: { page: 2 } })
    expect(data).toEqual({ page: '2' })
    expect(t.calls).toHaveLength(1)
    expect(t.calls[0].url.origin).toBe('http://server.test')
    const headers = t.calls[0].init.headers as Record<string, string>
    expect(headers.Authorization).toMatch(new RegExp(`^Bearer ${TEST_CLI_NAMES.apiKeyPrefix}`))
    t.ctx.out.text('done')
    expect(t.out.content()).toContain('done')
    expect(existsSync(t.ctx.store.dir)).toBe(false)
  })

  it('answers 404 in the error envelope for a path no route names', async () => {
    const t = await commandTestContext({ contracts })
    const error = await captureError(requireClient(t.ctx).request('GET', '/api/missing'))
    expect(error.status ?? error.statusCode).toBe(404)
  })

  it('hands on the contracts it is given, and the kit’s own (no unit’s) without them', async () => {
    expect((await commandTestContext({ contracts })).ctx.contracts).toBe(contracts)
    const bare = (await commandTestContext({})).ctx.contracts
    expect(bare.units).toEqual([])
    expect(bare.features.FEATURE_KEYS).toEqual(contracts.features.FEATURE_KEYS)
  })

  it('logged out, requireClient refuses with the not-logged-in exit', async () => {
    const t = await commandTestContext({ contracts, loggedIn: false })
    const error = await captureError(Promise.resolve().then(() => requireClient(t.ctx)))
    expect(exitCodeFor(error)).toBe(EXIT_NOT_LOGGED_IN)
  })
})
