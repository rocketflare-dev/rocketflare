/**
 * The deploy reads the startup figure (`src/deploy/deploy-startup.mjs`, `bin/wrangler-deploy.mjs`)
 * with wrangler stubbed: the figure read from a successful upload, a 10021 refusal told apart from
 * other failures, the history appended per Worker and capped, the warning on the maximum of the
 * last few uploads, one sample in CI, wrangler's exit code passed through, and nothing that
 * identifies the account printed or stored.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  appendHistory,
  deployWithStartup,
  type Env,
  HISTORY_FILE,
  HISTORY_KEEP,
  readDeployOutput,
  readHistory,
  reportDeploy,
  startupVerdict,
  type TeeRunner,
  workerOf,
} from '../../src/deploy/deploy-startup.mjs'

const BIN = path.resolve(__dirname, '../../bin/wrangler-deploy.mjs')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deploy-startup-'))
  made.push(dir)
  return dir
}

// Built from parts so no scanner reads them as real credentials.
const ACCOUNT = ['0123456789abcdef', '0123456789abcdef'].join('')
const TOKEN = ['tok', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9'].join('_')
const EMAIL = ['owner', 'example.com'].join('@')

const success = (ms: number | null) =>
  [
    ' ⛅️ wrangler 4.171.0',
    '───────────────────',
    'Total Upload: 7034.12 KiB / gzip: 1290.55 KiB',
    ...(ms === null ? [] : [`Worker Startup Time: \u001b[1m${ms}\u001b[22m ms`]),
    `Uploaded acme-app (12.34 sec) to account ${ACCOUNT} as ${EMAIL}`,
    '  https://acme-app.example.workers.dev',
    `Current Version ID: ${TOKEN}`,
  ].join('\n')

const REFUSED = [
  `✘ [ERROR] A request to the Cloudflare API (/accounts/${ACCOUNT}/workers/scripts/acme-app) failed.`,
  '',
  '  Script startup exceeded CPU time limit. [code: 10021]',
].join('\n')

const OTHER_FAILURE = [
  `✘ [ERROR] A request to the Cloudflare API (/accounts/${ACCOUNT}/workers/scripts/acme-app) failed.`,
  '  Authentication error [code: 10000]',
].join('\n')

const LOCAL: Env = { PATH: process.env.PATH }

describe('readDeployOutput', () => {
  it('reads the figure of a successful upload, colours included', () => {
    expect(readDeployOutput(success(218), 0)).toEqual({ ms: 218, refused: false })
  })

  it('reads none when a successful upload printed none', () => {
    expect(readDeployOutput(success(null), 0)).toEqual({ ms: null, refused: false })
  })

  it('tells a 10021 refusal from another failure', () => {
    expect(readDeployOutput(REFUSED, 1)).toEqual({ ms: null, refused: true })
    expect(readDeployOutput(OTHER_FAILURE, 1)).toEqual({ ms: null, refused: false })
  })

  it('never reads a successful upload as refused, nor a failed one as a figure', () => {
    expect(readDeployOutput(`${success(300)}\n10021`, 0)).toEqual({ ms: 300, refused: false })
    expect(readDeployOutput(`${success(300)}\n${REFUSED}`, 1).ms).toBeNull()
  })
})

describe('workerOf', () => {
  it('takes --name, else the -c / --config JSON file’s name, else default', () => {
    const dir = scratch()
    writeFileSync(path.join(dir, 'wrangler.json'), JSON.stringify({ name: 'acme-app-staging' }))
    expect(workerOf(['--name', 'x', '-c', 'wrangler.json'], dir)).toBe('x')
    expect(workerOf(['-c', 'wrangler.json'], dir)).toBe('acme-app-staging')
    expect(workerOf(['--config=wrangler.json'], dir)).toBe('acme-app-staging')
    expect(workerOf(['-c', 'missing.json'], dir)).toBe('default')
    expect(workerOf([], dir)).toBe('default')
  })
})

describe('the history', () => {
  it('appends per Worker and keeps the newest', () => {
    let h = {}
    for (let i = 1; i <= HISTORY_KEEP + 3; i++) h = appendHistory(h, 'prod', { at: `t${i}`, ms: i })
    h = appendHistory(h, 'staging', { at: 's', ms: 9 })
    const prod = (h as Record<string, { ms: number }[]>).prod ?? []
    expect(prod).toHaveLength(HISTORY_KEEP)
    expect(prod[0]?.ms).toBe(4)
    expect(prod.at(-1)?.ms).toBe(HISTORY_KEEP + 3)
    expect((h as Record<string, unknown[]>).staging).toEqual([{ at: 's', ms: 9 }])
  })

  it('drops malformed entries and reads a missing or broken file as empty', () => {
    const h = appendHistory({ prod: [{ at: 'x' }, null] } as never, 'prod', { at: 'y', ms: 1 })
    expect(h.prod).toEqual([{ at: 'y', ms: 1 }])
    const dir = scratch()
    expect(readHistory(path.join(dir, 'nope.json'))).toEqual({})
    writeFileSync(path.join(dir, 'broken.json'), '{')
    expect(readHistory(path.join(dir, 'broken.json'))).toEqual({})
    writeFileSync(path.join(dir, 'array.json'), '[]')
    expect(readHistory(path.join(dir, 'array.json'))).toEqual({})
  })
})

describe('startupVerdict', () => {
  it('warns on the maximum of the last five, not on the latest', () => {
    const v = startupVerdict([100, 620, 110, 120, 130])
    expect(v.warn).toBe(true)
    expect(v.line).toContain('130 ms on this upload; max 620 ms over the last 5 uploads')
    expect(v.line).toContain('pnpm startup --cloud')
    expect(v.line).toContain('.claude/rules/kit/worker-startup.md')
  })

  it('forgets an upload older than the window', () => {
    expect(startupVerdict([900, 100, 110, 120, 130, 140]).warn).toBe(false)
  })

  it('warns above half the limit, not at it', () => {
    expect(startupVerdict([200, 500]).warn).toBe(false)
    expect(startupVerdict([200, 501]).warn).toBe(true)
  })

  it('labels a single figure as one sample', () => {
    const quiet = startupVerdict([174])
    expect(quiet).toMatchObject({ warn: false })
    expect(quiet.line).toContain('174 ms on this upload, one sample')
    const loud = startupVerdict([735])
    expect(loud.warn).toBe(true)
    expect(loud.line).toContain('735 ms on this upload, one sample')
  })
})

describe('reportDeploy', () => {
  const report = (cwd: string, output: string, code: number, env = LOCAL) =>
    reportDeploy({ output, code, args: ['--name', 'acme-app'], cwd, env, log: () => {} })

  it('records each successful upload under .wrangler and warns from the history', () => {
    const dir = scratch()
    report(dir, success(610), 0)
    report(dir, success(120), 0)
    const lines = report(dir, success(130), 0)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^⚠ Worker startup: 130 ms on this upload; max 610 ms over the last 3/)
    const stored = readHistory(path.join(dir, HISTORY_FILE))
    expect(stored['acme-app']?.map(e => e.ms)).toEqual([610, 120, 130])
  })

  it('caps the stored history', () => {
    const dir = scratch()
    for (let i = 0; i < HISTORY_KEEP + 2; i++) report(dir, success(100 + i), 0)
    expect(readHistory(path.join(dir, HISTORY_FILE))['acme-app']).toHaveLength(HISTORY_KEEP)
  })

  it('in CI keeps no file and reads the one figure as one sample', () => {
    const dir = scratch()
    const lines = report(dir, success(612), 0, { ...LOCAL, CI: 'true' })
    expect(existsSync(path.join(dir, HISTORY_FILE))).toBe(false)
    expect(lines[0]).toMatch(/^⚠ Worker startup: 612 ms on this upload, one sample/)
    const gh = report(dir, success(612), 0, { ...LOCAL, CI: 'true', GITHUB_ACTIONS: 'true' })
    expect(gh[0]).toMatch(/^::warning title=Worker startup::⚠/)
    const calm = report(dir, success(150), 0, { ...LOCAL, CI: 'true', GITHUB_ACTIONS: 'true' })
    expect(calm[0]).toMatch(/^✔ Worker startup: 150 ms on this upload, one sample/)
  })

  it('on 10021 says a retry may pass and the margin is the problem, and records nothing', () => {
    const dir = scratch()
    const lines = report(dir, REFUSED, 1)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('(10021)')
    expect(lines[0]).toContain('A retry may pass')
    expect(lines[0]).toContain('the margin is the real problem')
    expect(lines[0]).toContain('pnpm startup --cloud')
    expect(existsSync(path.join(dir, HISTORY_FILE))).toBe(false)
    const gh = report(dir, REFUSED, 1, { ...LOCAL, CI: 'true', GITHUB_ACTIONS: 'true' })
    expect(gh[0]).toMatch(/^::error title=Worker startup::✖/)
  })

  it('says nothing on another failure or on a success with no figure', () => {
    const dir = scratch()
    expect(report(dir, OTHER_FAILURE, 1)).toEqual([])
    expect(report(dir, success(null), 0)).toEqual([])
    expect(existsSync(path.join(dir, HISTORY_FILE))).toBe(false)
  })

  it('prints and stores nothing that identifies the account', () => {
    const dir = scratch()
    const lines = [...report(dir, success(700), 0), ...report(dir, REFUSED, 1)]
    const stored = readFileSync(path.join(dir, HISTORY_FILE), 'utf8')
    for (const text of [lines.join('\n'), stored]) {
      expect(text).not.toContain(ACCOUNT)
      expect(text).not.toContain(TOKEN)
      expect(text).not.toContain(EMAIL)
      expect(text).not.toContain('workers.dev')
    }
    expect(Object.keys(JSON.parse(stored)['acme-app'][0]).sort()).toEqual(['at', 'ms'])
  })

  it('never throws, even when printing fails', () => {
    const throwing = () => {
      throw new Error('stdout closed')
    }
    for (const [output, code] of [
      [success(800), 0],
      [REFUSED, 1],
    ] as const) {
      expect(() =>
        reportDeploy({ output, code, cwd: scratch(), env: LOCAL, log: throwing })
      ).not.toThrow()
    }
  })

  it('still reports when the history cannot be written', () => {
    const dir = scratch()
    writeFileSync(path.join(dir, '.wrangler'), 'a file, not a folder')
    expect(report(dir, success(620), 0)[0]).toMatch(/one sample/)
  })
})

describe('deployWithStartup', () => {
  const stub =
    (code: number, output: string, seen: string[][] = []): TeeRunner =>
    async (cmd, args) => {
      seen.push([cmd, ...args])
      return { code, signal: null, output }
    }

  it('runs wrangler deploy with the args and returns its exit code', async () => {
    const dir = scratch()
    const seen: string[][] = []
    for (const [code, output] of [
      [0, success(200)],
      [1, REFUSED],
      [7, OTHER_FAILURE],
    ] as const) {
      const r = await deployWithStartup({
        args: ['-c', 'x.json'],
        cwd: dir,
        env: LOCAL,
        run: stub(code, output, seen),
        log: () => {},
      })
      expect(r).toEqual({ code, signal: null })
    }
    expect(seen[0]).toEqual(['wrangler', 'deploy', '-c', 'x.json'])
  })

  it('keeps the exit code when the report itself throws', async () => {
    const r = await deployWithStartup({
      args: [],
      cwd: scratch(),
      env: LOCAL,
      run: stub(0, success(800)),
      log: () => {
        throw new Error('stdout closed')
      },
    })
    expect(r.code).toBe(0)
  })
})

describe('bin/wrangler-deploy.mjs', () => {
  /** A fake `wrangler` on PATH that prints `output` and exits with `code`. */
  const fake = (output: string, code: number) => {
    const dir = scratch()
    writeFileSync(path.join(dir, 'out.txt'), output)
    writeFileSync(
      path.join(dir, 'wrangler'),
      `#!/bin/sh\n[ "$1" = deploy ] || exit 99\ncat "$(dirname "$0")/out.txt"\nexit ${code}\n`,
      { mode: 0o755 }
    )
    return dir
  }
  // CI and GITHUB_ACTIONS emptied: the line reads the same on a laptop and on a runner.
  const run = (bin: string, cwd: string) =>
    spawnSync(process.execPath, [BIN, '-c', 'wrangler.json'], {
      cwd,
      env: {
        ...process.env,
        CI: '',
        GITHUB_ACTIONS: '',
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      },
      encoding: 'utf8',
    })

  it.skipIf(process.platform === 'win32')(
    'passes wrangler’s output and exit code through, then prints its line',
    () => {
      for (const [output, code] of [
        [success(230), 0],
        [REFUSED, 1],
        [OTHER_FAILURE, 3],
      ] as const) {
        const cwd = scratch()
        const r = run(fake(output, code), cwd)
        expect(r.status, output).toBe(code)
        expect(r.stdout).toContain(output.split('\n')[0])
        if (code === 0) expect(r.stderr).toContain('✔ Worker startup: 230 ms')
        if (code === 1) expect(r.stderr).toContain('(10021)')
        if (code === 3) expect(r.stderr).not.toContain('Worker startup')
      }
    }
  )
})
