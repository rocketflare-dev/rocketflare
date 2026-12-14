/**
 * The names the CLI runs under, as an entry passes them: the directory, the env variables, the
 * User-Agent, the redaction and the hints. The app's own entry run as a process under the app's
 * names is the app's test (`apps/cli/tests/names.test.ts`). Each is state on someone's machine or in their CI — an exported
 * variable, a config file, a script calling the binary — so it must not move under them.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { contracts } from '@kit-app/shared/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FetchLike } from '../../src/api'
import { runStatus } from '../../src/commands/status'
import { resolveConfigDir } from '../../src/config'
import { type CommandContext, createContext, publicClient, requireClient } from '../../src/context'
import { NotLoggedInError } from '../../src/errors'
import { createMemoryOutput } from '../../src/output'
import { TEST_KEY, TEST_NAMES, tempStore } from './helpers'

let server: Server
let url = ''
let home = ''
let cleanup: () => Promise<void> = async () => {}
const seen: IncomingHttpHeaders[] = []

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(req.headers)
    const path = new URL(req.url ?? '/', 'http://x').pathname
    const body = path === '/api/health' ? { status: 'ok' } : null
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body ?? { error: 'Not found', statusCode: 404 }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const t = await tempStore()
  home = t.dir
  cleanup = t.cleanup
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
  await cleanup()
})

describe('another app’s names, passed by its entry', () => {
  const acme = {
    bin: 'acme',
    envPrefix: 'ACME',
    configDir: '.acme',
    apiKeyPrefix: 'acme_',
    version: '1.2.3',
  }

  it('are the directory, the env variables, the User-Agent, the redaction and the hints', async () => {
    const headers: Record<string, string>[] = []
    const fetch: FetchLike = async (_url, init) => {
      headers.push((init?.headers ?? {}) as Record<string, string>)
      return new Response(JSON.stringify({ status: 'ok' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }
    expect(resolveConfigDir(acme, { HOME: '/home/a' })).toBe('/home/a/.acme')
    expect(resolveConfigDir(acme, { HOME: '/home/a', ACME_CONFIG_DIR: '/x' })).toBe('/x')
    const out = createMemoryOutput(true)
    const ctx = await createContext({
      names: acme,
      env: { HOME: home, ACME_API_KEY: 'acme_0123456789', ACME_URL: url },
      out,
      fetch,
      json: true,
      contracts,
    })
    expect(ctx.store.dir).toBe(join(home, '.acme'))
    expect(ctx.config).toMatchObject({ apiKey: 'acme_0123456789', serverUrl: url })
    await runStatus(ctx)
    expect(JSON.parse(out.content())).toMatchObject({ apiKey: 'acme_0123…' })
    expect(headers[0]?.['User-Agent']).toBe('acme-cli/1.2.3')
    const anonymous = await createContext({ names: acme, env: { HOME: home }, contracts })
    expect(() => requireClient(anonymous)).toThrow(NotLoggedInError)
    try {
      requireClient(anonymous)
    } catch (error) {
      expect((error as NotLoggedInError).hint).toBe('Run `acme login` first.')
    }
  })
})

describe('a context built by hand, without names', () => {
  // A plugin's own tests may build a CommandContext literal, as they could before `names` existed:
  // every context has `binName`, so the client still names the command and never throws.
  it('still gets a client, naming the command and only the --server flag', async () => {
    const headers: Record<string, string>[] = []
    const fetch: FetchLike = async (_url, init) => {
      headers.push((init?.headers ?? {}) as Record<string, string>)
      throw new TypeError('fetch failed')
    }
    const built = await createContext({
      names: TEST_NAMES,
      env: { HOME: home, ROCKETFLARE_API_KEY: TEST_KEY, ROCKETFLARE_URL: url },
      fetch,
      contracts,
    })
    const { names: _names, ...rest } = built
    const handBuilt = { ...rest, binName: 'acme' } as unknown as CommandContext
    const error = await requireClient(handBuilt)
      .get('/api/me')
      .catch((e: unknown) => e)
    expect(headers[0]?.['User-Agent']).toBe('acme-cli')
    expect((error as { hint?: string }).hint).toBe(
      'Is the server running? Check the URL with `--server`.'
    )
    await expect(publicClient(handBuilt).get('/api/health')).rejects.toMatchObject({
      hint: 'Is the server running? Check the URL with `--server`.',
    })
  })
})
