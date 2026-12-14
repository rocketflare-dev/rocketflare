/**
 * The kit's CLI entry (`apps/cli/src/cli.ts`) run as a process, as a person runs it (kit-only: it
 * proves the kit's own CLI assembly, which kit-cli's package tests no longer run): the commands it wires parse the
 * server's answer with the APP's closed sets — every key a unit of this app declares, not only the
 * kit's own — and refuse a key no unit declares with exit 1.
 *
 * The keys are read from the app's contracts at run time (those the kit alone would not have), so
 * the test names no plugin's, domain's or example's key. An app with no unit beyond the kit has
 * nothing to tell apart, and the cases that need one say so and skip.
 */
import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { contracts } from '@rocketflare/shared/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { envNames } from '../../../../../packages/kit-cli/src/cli-names'
import { EXIT_ERROR, EXIT_OK } from '../../../../../packages/kit-cli/src/errors'
import { APP_KEY, APP_NAMES, tempHome } from './app-names'

const CLI_DIR = join(import.meta.dirname, '../../../../cli')
const kitOnly = buildKitContracts([])

/** The flags and agents this app's units add to the kit's. */
const appFeatures = contracts.features.FEATURE_KEYS.filter(
  k => !(kitOnly.features.FEATURE_KEYS as readonly string[]).includes(k)
)
const appAgents = contracts.agents.AGENT_KEYS.filter(
  k => !(kitOnly.agents.AGENT_KEYS as readonly string[]).includes(k)
)

let answers: Record<string, unknown> = {}
let server: Server
let url = ''
let configDir = ''
let cleanup: () => Promise<void> = async () => {}

beforeAll(async () => {
  server = createServer((req, res) => {
    const body = answers[new URL(req.url ?? '/', 'http://x').pathname]
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body ?? { error: 'Not found', statusCode: 404 }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const t = await tempHome()
  configDir = join(t.dir, APP_NAMES.configDir)
  cleanup = t.cleanup
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
  await cleanup()
})

/** Run the entry under tsx; resolves on the process's own exit. */
function cli(...args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
      cwd: CLI_DIR,
      env: {
        PATH: process.env.PATH,
        [envNames(APP_NAMES).apiKey]: APP_KEY,
        [envNames(APP_NAMES).url]: url,
        [envNames(APP_NAMES).configDir]: configDir,
        // The web program's ProcessEnv names the app's vars; the CLI process reads none of them.
      } as unknown as NodeJS.ProcessEnv,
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

const features = (keys: readonly string[]) => ({
  features: keys,
  items: keys.map(key => ({ key, label: key, enabled: true })),
})
const agents = (keys: readonly string[]) => ({
  items: keys.map(key => ({
    key,
    title: key,
    description: '',
    promptKey: 'a-prompt',
    exclusive: false,
  })),
})

describe('the entry parses with the app’s contracts', () => {
  it.skipIf(appFeatures.length === 0 || appAgents.length === 0)(
    'features list and agents list accept every flag and agent the app’s units add',
    async () => {
      answers = { '/api/features': features(appFeatures), '/api/agents': agents(appAgents) }
      const f = await cli('features', 'list', '--json')
      expect(f.stderr).toBe('')
      expect(f.code).toBe(EXIT_OK)
      expect(JSON.parse(f.stdout)).toEqual(features(appFeatures))
      const a = await cli('agents', 'list', '--json')
      expect(a.stderr).toBe('')
      expect(a.code).toBe(EXIT_OK)
      expect(JSON.parse(a.stdout)).toEqual(agents(appAgents))
    }
  )

  it('refuses a flag no unit declares: exit 1, the invalid response named', async () => {
    answers = { '/api/features': features(['nobody-declared']) }
    const { code, stdout, stderr } = await cli('features', 'list')
    expect(code).toBe(EXIT_ERROR)
    expect(stdout).toBe('')
    expect(stderr).toMatch(/Unexpected response from GET \/api\/features at features\.0/)
  })
})

describe('the entry reports a failure', () => {
  it('under --json: the envelope on stdout, the human line on stderr', async () => {
    answers = {}
    const { code, stdout, stderr } = await cli('--json', 'features', 'list')
    expect(code).toBe(EXIT_ERROR)
    expect(JSON.parse(stdout)).toEqual({ error: 'Not found', statusCode: 404 })
    expect(stripVTControlCharacters(stderr)).toBe('error: Not found\n')
  })
})
