/**
 * The names the kit's CLI runs under, pinned through its entry (`apps/cli/src/cli.ts`) run as a process: its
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
import { envNames } from '../../../../../packages/kit-cli/src/cli-names'
import { EXIT_NOT_LOGGED_IN, EXIT_OK } from '../../../../../packages/kit-cli/src/errors'
import { APP_KEY, APP_NAMES, tempHome } from './app-names'

const CLI_DIR = join(import.meta.dirname, '../../../../cli')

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
  const t = await tempHome()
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
      env: { PATH: process.env.PATH, NO_COLOR: '1', ...env } as unknown as NodeJS.ProcessEnv,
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
  const { bin } = APP_NAMES
  const env = envNames(APP_NAMES)

  it('help names the binary and the four env variables', async () => {
    const { code, stdout } = await cli({ HOME: home }, '--help')
    expect(code).toBe(EXIT_OK)
    expect(stdout).toMatch(new RegExp(`^Usage: ${bin} `, 'm'))
    expect(stdout).toContain(
      `Env:        ${env.apiKey} · ${env.url} · ${env.configDir} · ${env.debug}`
    )
    expect(stdout).toContain(`(default: $${env.url} or config, else`)
  })

  it('keeps its config in ~/.<bin>/config.json, or under <PREFIX>_CONFIG_DIR', async () => {
    const plain = await cli({ HOME: home }, 'config', 'path')
    expect(plain.stdout.trim()).toBe(join(home, APP_NAMES.configDir, 'config.json'))
    const moved = await cli({ HOME: home, [env.configDir]: join(home, 'x') }, 'config', 'path')
    expect(moved.stdout.trim()).toBe(join(home, 'x', 'config.json'))
  })

  it('reads <PREFIX>_API_KEY and <PREFIX>_URL, sends its User-Agent, shows prefix + 4', async () => {
    seen.length = 0
    const { code, stdout } = await cli(
      { HOME: home, [env.apiKey]: APP_KEY, [env.url]: url },
      'status',
      '--json'
    )
    expect(code).toBe(EXIT_OK)
    expect(JSON.parse(stdout)).toMatchObject({
      serverUrl: url,
      apiKey: `${APP_NAMES.apiKeyPrefix}test…`,
    })
    expect(seen[0]?.['user-agent']).toMatch(new RegExp(`^${bin}-cli/\\d+\\.\\d+\\.\\d+$`))
  })

  it('names itself and the URL variable in its hints', async () => {
    const out = await cli({ HOME: home }, 'whoami')
    expect(out.code).toBe(EXIT_NOT_LOGGED_IN)
    expect(out.stderr).toContain(`Run \`${bin} login\` first.`)
    const down = await cli(
      { HOME: home, [env.apiKey]: APP_KEY, [env.url]: 'http://127.0.0.1:9' },
      'whoami'
    )
    expect(down.stderr).toContain(`\`--server\` or \`${env.url}\``)
  })

  it('runs as the command package.json installs, under the app’s names', async () => {
    const pkg = JSON.parse(readFileSync(join(CLI_DIR, 'package.json'), 'utf8')) as {
      bin: Record<string, string>
    }
    expect(Object.keys(pkg.bin)).toEqual([bin])
    const { stdout } = await cli({ HOME: home }, '--help')
    expect(stdout).toContain(`Usage: ${bin} `)
  })
})
