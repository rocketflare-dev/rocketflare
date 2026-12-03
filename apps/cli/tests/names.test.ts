/**
 * The names the CLI runs under, pinned through the entry (`src/cli.ts`) run as a process: its
 * binary name, the env variables it reads, where it keeps its config, the User-Agent it sends and
 * how much of a key it shows. Each is state on someone's machine or in their CI — an exported
 * variable, a config file, a script calling the binary — so it must not move under them.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { runStatus } from '@rocketflare/kit-cli/commands/status'
import { resolveConfigDir } from '@rocketflare/kit-cli/config'
import {
  type CommandContext,
  createContext,
  publicClient,
  requireClient,
} from '@rocketflare/kit-cli/context'
import { EXIT_NOT_LOGGED_IN, EXIT_OK, NotLoggedInError } from '@rocketflare/kit-cli/errors'
import { createMemoryOutput } from '@rocketflare/kit-cli/output'
import { contracts } from '@rocketflare/shared/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FetchLike } from '../../../packages/kit-cli/src/api'
import { TEST_KEY, TEST_NAMES, tempStore } from './helpers'

const CLI_DIR = join(import.meta.dirname, '..')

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

/** Run the entry under tsx with exactly `env` (plus PATH); resolves on the process's exit. */
function cli(env: Record<string, string>, ...args: string[]) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
      cwd: CLI_DIR,
      env: { PATH: process.env.PATH, NO_COLOR: '1', ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
  })
}

describe('the CLI names', () => {
  it('help names the binary and the four env variables', async () => {
    const { code, stdout } = await cli({ HOME: home }, '--help')
    expect(code).toBe(EXIT_OK)
    expect(stdout).toMatch(/^Usage: rocketflare /m)
    expect(stdout).toContain(
      'Env:        ROCKETFLARE_API_KEY · ROCKETFLARE_URL · ROCKETFLARE_CONFIG_DIR · ROCKETFLARE_DEBUG'
    )
    expect(stdout).toContain('(default: $ROCKETFLARE_URL or config, else')
  })

  it('keeps its config in ~/.rocketflare/config.json, or under ROCKETFLARE_CONFIG_DIR', async () => {
    const plain = await cli({ HOME: home }, 'config', 'path')
    expect(plain.stdout.trim()).toBe(join(home, '.rocketflare', 'config.json'))
    const moved = await cli(
      { HOME: home, ROCKETFLARE_CONFIG_DIR: join(home, 'x') },
      'config',
      'path'
    )
    expect(moved.stdout.trim()).toBe(join(home, 'x', 'config.json'))
  })

  it('reads ROCKETFLARE_API_KEY and ROCKETFLARE_URL, sends its User-Agent, shows prefix + 4', async () => {
    seen.length = 0
    const { code, stdout } = await cli(
      { HOME: home, ROCKETFLARE_API_KEY: TEST_KEY, ROCKETFLARE_URL: url },
      'status',
      '--json'
    )
    expect(code).toBe(EXIT_OK)
    expect(JSON.parse(stdout)).toMatchObject({ serverUrl: url, apiKey: 'rocketflare_test…' })
    expect(seen[0]?.['user-agent']).toMatch(/^rocketflare-cli\/\d+\.\d+\.\d+$/)
  })

  it('names itself and the URL variable in its hints', async () => {
    const out = await cli({ HOME: home }, 'whoami')
    expect(out.code).toBe(EXIT_NOT_LOGGED_IN)
    expect(out.stderr).toContain('Run `rocketflare login` first.')
    const down = await cli(
      { HOME: home, ROCKETFLARE_API_KEY: TEST_KEY, ROCKETFLARE_URL: 'http://127.0.0.1:9' },
      'whoami'
    )
    expect(down.stderr).toContain('`--server` or `ROCKETFLARE_URL`')
    expect(down.stderr).toMatch(/^rocketflare /m)
  })

  it('runs as the command package.json installs, and the tests run under the same names', async () => {
    const pkg = JSON.parse(readFileSync(join(CLI_DIR, 'package.json'), 'utf8')) as {
      bin: Record<string, string>
    }
    const [bin] = Object.keys(pkg.bin)
    expect(bin).toBe(TEST_NAMES.bin)
    const { stdout } = await cli({ HOME: home }, '--help')
    expect(stdout).toContain(`Usage: ${bin} `)
  })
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
