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
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EXIT_NOT_LOGGED_IN, EXIT_OK } from '../src/errors'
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
