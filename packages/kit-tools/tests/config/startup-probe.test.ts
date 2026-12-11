/**
 * `pnpm startup` (`src/deploy/startup-probe.mjs`) with wrangler stubbed: the throwaway Worker's
 * config (code and compatibility only, no routes, bindings, workers.dev or preview URLs), the
 * figures read from each upload, the Worker deleted whatever happened (a failed upload, an error,
 * Ctrl-C), nothing that identifies the account printed, and the local profiles read back by unit.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  chunkOfUrl,
  decodeMappings,
  describeLocal,
  median,
  parseStartupArgs,
  parseStartupTime,
  probeConfig,
  probeName,
  type Runner,
  readProfile,
  redactedErrors,
  runCloudProbe,
  runLocalProbe,
  sourceAt,
} from '../../src/deploy/startup-probe.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const BUILT = {
  configPath: '/home/me/app/apps/web/wrangler.toml',
  topLevelName: 'acme-app',
  name: 'acme-app',
  main: 'worker.js',
  compatibility_date: '2026-06-01',
  compatibility_flags: ['nodejs_compat'],
  no_bundle: true,
  rules: [{ type: 'ESModule', globs: ['**/*.js'] }],
  routes: [{ pattern: 'app.example.com', custom_domain: true }],
  vars: { APP_URL: 'https://app.example.com' },
  kv_namespaces: [{ binding: 'KV', id: 'abc' }],
  durable_objects: { bindings: [{ name: 'DO', class_name: 'Room' }] },
  assets: { directory: '../ui', binding: 'ASSETS' },
  triggers: { crons: ['0 4 * * *'] },
}

function dist(): { api: string; web: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'startup-probe-'))
  made.push(root)
  const web = path.join(root, 'apps/web')
  const api = path.join(web, 'dist/api')
  mkdirSync(path.join(api, 'assets'), { recursive: true })
  writeFileSync(path.join(api, 'worker.js'), 'import "./assets/a.js"')
  writeFileSync(path.join(api, 'assets/a.js'), 'export {}')
  writeFileSync(path.join(api, 'assets/a.js.map'), '{}')
  writeFileSync(path.join(api, 'wrangler.json'), JSON.stringify(BUILT))
  return { api, web }
}

const ACCOUNT = ['0123456789abcdef', '0123456789abcdef'].join('')
const TOKEN = ['tok', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd'].join('_')
const uploaded = (ms: number) =>
  `Total Upload: 5120 KiB\nWorker Startup Time: ${ms} ms\nUploaded acme-app-startup-probe for account ${ACCOUNT}\n`

/** A stub runner answering each wrangler call from `answers` in turn, recording the calls. */
function stub(answers: ({ code: number; output: string } | Error)[]) {
  const calls: { args: string[]; config?: Record<string, unknown>; files?: string[] }[] = []
  const run: Runner = async (_cmd, args) => {
    const c = args.indexOf('-c')
    const call: (typeof calls)[number] = { args }
    if (c >= 0) {
      const file = args[c + 1] as string
      call.config = JSON.parse(readFileSync(file, 'utf8'))
      const dir = path.dirname(file)
      call.files = ['worker.js', 'assets/a.js', 'assets/a.js.map'].filter(f =>
        existsSync(path.join(dir, f))
      )
    }
    calls.push(call)
    if (args.includes('delete')) return { code: 0, output: 'Deleted' }
    const a = answers.shift() ?? { code: 0, output: uploaded(100) }
    if (a instanceof Error) throw a
    return a
  }
  return { run, calls }
}

const quiet = () => {
  const lines: string[] = []
  return { log: (l: string) => lines.push(l), lines }
}
const noSignals = () => () => {}

describe('the throwaway Worker', () => {
  it('keeps only the code and how it compiles, with nothing reachable', () => {
    const c = probeConfig(BUILT)
    expect(c).toEqual({
      name: 'acme-app-startup-probe',
      main: 'worker.js',
      compatibility_date: '2026-06-01',
      compatibility_flags: ['nodejs_compat'],
      no_bundle: true,
      rules: [{ type: 'ESModule', globs: ['**/*.js'] }],
      workers_dev: false,
      preview_urls: false,
      upload_source_maps: false,
    })
  })

  it('sets the module registry asked for', () => {
    expect(probeConfig(BUILT, { registry: 'new' }).compatibility_flags).toEqual([
      'nodejs_compat',
      'new_module_registry',
    ])
    // The date already gives the legacy registry: nothing to add.
    expect(probeConfig(BUILT, { registry: 'legacy' }).compatibility_flags).toEqual([
      'nodejs_compat',
    ])
    const late = {
      ...BUILT,
      compatibility_date: '2026-12-01',
      compatibility_flags: ['new_module_registry'],
    }
    expect(probeConfig(late, { registry: 'legacy' }).compatibility_flags).toEqual([
      'legacy_module_registry',
    ])
    expect(probeConfig(late, { registry: 'new' }).compatibility_flags).toEqual([])
  })

  it('is named after the app, within a Worker name’s length', () => {
    expect(probeName('Acme_App')).toBe('acme-app-startup-probe')
    expect(probeName('a'.repeat(80))).toHaveLength(63)
  })
})

describe('pnpm startup --cloud', () => {
  it('uploads N times, reads each figure, prints the median and the max, then deletes the Worker', async () => {
    const { api, web } = dist()
    const { run, calls } = stub([
      { code: 0, output: uploaded(174) },
      { code: 0, output: uploaded(307) },
      { code: 0, output: uploaded(114) },
    ])
    const { log, lines } = quiet()
    const r = await runCloudProbe({
      apiDir: api,
      webDir: web,
      runs: 3,
      run,
      log,
      onInterrupt: noSignals,
    })
    expect(r).toMatchObject({
      samples: [174, 307, 114],
      median: 174,
      max: 307,
      deleted: true,
      aborted: null,
    })
    expect(calls.map(c => c.args.slice(2, 3)[0])).toEqual(['deploy', 'deploy', 'deploy', 'delete'])
    expect(calls[3]?.args).toEqual([
      'exec',
      'wrangler',
      'delete',
      '--name',
      'acme-app-startup-probe',
      '--force',
    ])
    // The code only: no source maps uploaded.
    expect(calls[0]?.files).toEqual(['worker.js', 'assets/a.js'])
    expect(calls[0]?.config).not.toHaveProperty('routes')
    expect(calls[0]?.config).not.toHaveProperty('kv_namespaces')
    expect(lines.join('\n')).not.toContain(ACCOUNT)
  })

  it('counts an upload that fails the startup limit and goes on', async () => {
    const { api, web } = dist()
    const { run } = stub([
      { code: 0, output: uploaded(200) },
      { code: 1, output: '✘ [ERROR] Script startup exceeded CPU time limit. [code: 10021]' },
      { code: 0, output: uploaded(400) },
    ])
    const r = await runCloudProbe({
      apiDir: api,
      webDir: web,
      runs: 3,
      run,
      log: quiet().log,
      onInterrupt: noSignals,
    })
    expect(r).toMatchObject({ samples: [200, 400], failures: 1, max: 400, deleted: true })
  })

  it('stops on any other failure, prints it redacted, and still deletes the Worker', async () => {
    const { api, web } = dist()
    const { run, calls } = stub([
      {
        code: 1,
        output: `✘ [ERROR] Authentication error for account ${ACCOUNT} with token ${TOKEN} (me@example.com) https://dash.cloudflare.com/${ACCOUNT}`,
      },
    ])
    const { log, lines } = quiet()
    const r = await runCloudProbe({
      apiDir: api,
      webDir: web,
      runs: 5,
      run,
      log,
      onInterrupt: noSignals,
    })
    expect(r.samples).toEqual([])
    expect(r.aborted?.[0]).toMatch(/Authentication error/)
    expect(calls.at(-1)?.args).toContain('delete')
    const printed = lines.join('\n')
    for (const secret of [ACCOUNT, TOKEN, 'me@example.com', 'dash.cloudflare.com']) {
      expect(printed).not.toContain(secret)
    }
  })

  it('deletes the Worker when the runner throws', async () => {
    const { api, web } = dist()
    const { run, calls } = stub([new Error(`spawn failed for ${ACCOUNT}`)])
    const { log, lines } = quiet()
    const r = await runCloudProbe({
      apiDir: api,
      webDir: web,
      runs: 2,
      run,
      log,
      onInterrupt: noSignals,
    })
    expect(r.aborted).toEqual(['✘ spawn failed for <id>'])
    expect(calls.at(-1)?.args).toContain('delete')
    expect(lines.join('\n')).not.toContain(ACCOUNT)
  })

  it('on Ctrl-C stops uploading and deletes the Worker', async () => {
    const { api, web } = dist()
    let interrupt = () => {}
    let released = false
    const onInterrupt = (fn: () => void) => {
      interrupt = fn
      return () => {
        released = true
      }
    }
    const { run: inner, calls } = stub([])
    const run: Runner = async (cmd, args, o) => {
      const r = await inner(cmd, args, o)
      if (args.includes('deploy')) interrupt()
      return r
    }
    const r = await runCloudProbe({
      apiDir: api,
      webDir: web,
      runs: 8,
      run,
      log: quiet().log,
      onInterrupt,
    })
    expect(r).toMatchObject({ samples: [100], interrupted: true, deleted: true })
    expect(calls.map(c => c.args[2])).toEqual(['deploy', 'delete'])
    expect(released).toBe(true)
  })

  it('says so when the Worker could not be deleted', async () => {
    const { api, web } = dist()
    const run: Runner = async (_c, args) =>
      args.includes('delete')
        ? { code: 1, output: `✘ [ERROR] not allowed on ${ACCOUNT}` }
        : { code: 0, output: uploaded(90) }
    const { log, lines } = quiet()
    const r = await runCloudProbe({
      apiDir: api,
      webDir: web,
      runs: 1,
      run,
      log,
      onInterrupt: noSignals,
    })
    expect(r.deleted).toBe(false)
    expect(lines.at(-1)).toMatch(
      /could not delete acme-app-startup-probe: delete it in the dashboard/
    )
    expect(lines.join('\n')).not.toContain(ACCOUNT)
  })
})

describe('reading wrangler', () => {
  it('reads the startup figure, and redacts what identifies the account', () => {
    expect(parseStartupTime(uploaded(427))).toBe(427)
    expect(parseStartupTime('Uploaded')).toBeNull()
    expect(redactedErrors(`ok\n✘ [ERROR] bad ${ACCOUNT}\nfine`)).toEqual(['✘ [ERROR] bad <id>'])
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(median([])).toBeNull()
  })

  it('parses the command line', () => {
    expect(parseStartupArgs([])).toEqual({ cloud: false, runs: 5, registry: 'current' })
    expect(parseStartupArgs(['--cloud'])).toEqual({ cloud: true, runs: 8, registry: 'current' })
    expect(parseStartupArgs(['--cloud', '-n', '3', '--registry', 'new'])).toEqual({
      cloud: true,
      runs: 3,
      registry: 'new',
    })
    expect(parseStartupArgs(['-n', '0'])).toHaveProperty('error')
    expect(parseStartupArgs(['--registry', 'old'])).toHaveProperty('error')
    expect(parseStartupArgs(['--deploy'])).toHaveProperty('error')
  })
})

describe('pnpm startup (local)', () => {
  // Two generated lines: line 0 maps to source 0 from column 0, then source 1 from column 10;
  // line 1 has no mapping of its own.
  const map = {
    sources: ['../../src/a.ts', '../../node_modules/hono/dist/index.js'],
    mappings: 'AAAA,UCAA;',
  }

  it('decodes a source map enough to name the source of a position', () => {
    const decoded = decodeMappings(map.mappings)
    expect(decoded[0]).toEqual([
      [0, 0],
      [10, 1],
    ])
    expect(sourceAt(map, decoded, 0, 3)).toBe('../../src/a.ts')
    expect(sourceAt(map, decoded, 0, 12)).toBe('../../node_modules/hono/dist/index.js')
    expect(sourceAt(map, decoded, 1, 0)).toBe('../../node_modules/hono/dist/index.js')
  })

  it('reads a profile: totals with idle, and the active time by unit', () => {
    expect(chunkOfUrl('Users/me/app/apps/web/assets/x-1.js')).toBe('assets/x-1.js')
    expect(chunkOfUrl('Users/me/app/apps/web/worker.js')).toBe('worker.js')
    expect(chunkOfUrl('node:os')).toBeNull()
    const frame = (functionName: string, url = '', lineNumber = -1) => ({
      functionName,
      url,
      lineNumber,
      columnNumber: 0,
    })
    const profile = {
      nodes: [
        { id: 1, callFrame: frame('(idle)') },
        { id: 2, callFrame: frame('(garbage collector)') },
        { id: 3, callFrame: frame('f', 'x/apps/web/assets/a.js', 4) },
        { id: 4, callFrame: frame('', 'x/apps/web/worker.js') },
      ],
      samples: [1, 2, 3, 3, 4],
      timeDeltas: [10_000, 2_000, 3_000, 4_000, 1_000],
    }
    const p = readProfile(profile, chunk => `kit\tunit of ${chunk}`)
    expect(p).toEqual({
      total: 20,
      active: 10,
      idle: 10,
      gc: 2,
      byUnit: {
        'runtime\tgarbage collector': 2,
        'kit\tunit of assets/a.js': 7,
        'top level\tworker.js': 1,
      },
    })
    expect(describeLocal([p]).join('\n')).toMatch(/total 20\.0 ms \(active 10\.0, idle 10\.0/)
  })

  it('profiles the deployed artefact N times through wrangler check startup', async () => {
    const { api, web } = dist()
    const profile = {
      nodes: [
        { id: 1, callFrame: { functionName: '(idle)', url: '', lineNumber: -1, columnNumber: -1 } },
      ],
      samples: [1],
      timeDeltas: [5_000],
    }
    const seen: string[][] = []
    const run: Runner = async (_c, args) => {
      seen.push(args)
      if (args.some(a => a.startsWith('--args=')) && args.includes('--outfile')) {
        const cfg = args.find(a => a.startsWith('--args='))?.slice('--args=--config='.length) ?? ''
        expect(existsSync(cfg)).toBe(true)
      }
      return { code: 0, output: '' }
    }
    const r = await runLocalProbe({
      apiDir: api,
      webDir: web,
      runs: 2,
      registry: 'new',
      run,
      log: quiet().log,
      readFile: () => JSON.stringify(profile),
    })
    expect(r.failed).toBeNull()
    expect(r.profiles.map(p => p.total)).toEqual([5, 5])
    expect(seen[0]?.slice(0, 4)).toEqual(['exec', 'wrangler', 'check', 'startup'])
    expect(seen[0]?.[4]).toBe(`--args=--config=${path.join(api, 'wrangler.startup-new.json')}`)
    // The registry variant is removed afterwards; the built config is untouched.
    expect(existsSync(path.join(api, 'wrangler.startup-new.json'))).toBe(false)
    expect(JSON.parse(readFileSync(path.join(api, 'wrangler.json'), 'utf8'))).toEqual(BUILT)
  })

  it('reports a failed run redacted', async () => {
    const { api, web } = dist()
    const run: Runner = async () => ({ code: 1, output: `✘ [ERROR] no such account ${ACCOUNT}` })
    const r = await runLocalProbe({ apiDir: api, webDir: web, runs: 3, run, log: quiet().log })
    expect(r).toEqual({ profiles: [], failed: ['✘ [ERROR] no such account <id>'] })
  })
})
