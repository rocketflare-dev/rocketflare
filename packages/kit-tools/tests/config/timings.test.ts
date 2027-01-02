// @covers packages/kit-tools/src/gate/** packages/kit-tools/bin/gate.mjs packages/kit-tools/bin/test.mjs
/**
 * The timings a gate and a test run write (`src/gate/timings.mjs`): the format a separate reader
 * parses, no secret in a line, and that nothing about writing them can touch the run.
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PARALLEL_CORES } from '../../src/gate/internal/test-plan.mjs'
import { RUN_REPORTS_ENV, readRunReports, runReport } from '../../src/gate/run-report.mjs'
import {
  openTimings,
  packageWatcher,
  SLOWEST_TESTS,
  slowestTests,
  suiteParts,
  TEXT_LIMIT,
  TIMINGS_FILE,
  type TimingLine,
  textCleaner,
} from '../../src/gate/timings.mjs'

const KIT_TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'rf-timings-')))
  writeFileSync(path.join(root, '.rocketflare.json'), '{"kit":{"version":"9.8.7"},"app":{}}')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const linesOf = (file: string): TimingLine[] =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
const local = () => path.join(root, TIMINGS_FILE)

/** Every parent is there, and no part starts before it or ends after it. */
function expectSoundTree(lines: TimingLine[]) {
  const byKey = new Map(lines.map(l => [l.key, l]))
  expect(byKey.size, 'a key is used once').toBe(lines.length)
  for (const l of lines) {
    if (l.parent === null) continue
    const parent = byKey.get(l.parent)
    expect(parent, `${l.kind} ${l.name}: its parent`).toBeDefined()
    if (!parent) continue
    expect(l.start, `${l.kind} ${l.name}: start`).toBeGreaterThanOrEqual(parent.start)
    expect(l.start + l.seconds * 1000, `${l.kind} ${l.name}: end`).toBeLessThanOrEqual(
      parent.start + parent.seconds * 1000 + 1
    )
  }
}

describe('a line', () => {
  it('holds the format version 1, the kit’s version on the outermost part only', () => {
    const timings = openTimings(root, {})
    timings.startFresh()
    const gate = timings.begin({ kind: 'gate', name: 'gate', started: 1000 })
    timings.write([
      {
        key: timings.key(),
        parent: gate.key,
        kind: 'step',
        name: 'lint',
        started: 1000,
        ended: 2234.4,
        result: 'failed',
        message: '',
      },
    ])
    gate.end('failed')
    gate.end('passed')
    const [step, outer, ...rest] = linesOf(local())
    expect(rest).toEqual([])
    expect(step).toEqual({
      v: 1,
      key: expect.stringMatching(/^[\w.-]{1,64}$/),
      parent: gate.key,
      kind: 'step',
      name: 'lint',
      start: 1000,
      seconds: 1.234,
      result: 'failed',
    })
    expect(outer).toMatchObject({ key: gate.key, parent: null, kit: '9.8.7', result: 'failed' })
  })

  it('never repeats a key, whichever process writes it', () => {
    const keys = [1, 2, 3].flatMap(() => {
      const t = openTimings(root, {})
      return [t.key(), t.key()]
    })
    expect(new Set(keys).size).toBe(6)
  })
})

describe('the files', () => {
  it('starts the local file afresh for an outermost run, and only appends to the shared one', () => {
    const shared = path.join(root, 'shared.ndjson')
    const run = (env: Record<string, string>) => {
      const t = openTimings(root, env)
      t.startFresh()
      t.begin({ kind: 'gate', name: 'gate' }).end('passed')
      return t
    }
    run({ RF_TIMINGS_FILE: shared })
    const second = run({ RF_TIMINGS_FILE: 'shared.ndjson' })
    expect(linesOf(local())).toHaveLength(1)
    expect(linesOf(shared)).toHaveLength(2)
    // A run inside that one adds to both, below the part it was given.
    run(second.envFor('abc.1'))
    expect(linesOf(local())).toHaveLength(2)
    expect(linesOf(shared)[2]).toMatchObject({ parent: 'abc.1' })
    expect(linesOf(shared)[2]).not.toHaveProperty('kit')
  })

  it('appends once when the shared file is the local one, and keeps what it holds', () => {
    for (let i = 0; i < 2; i++) {
      const t = openTimings(root, { RF_TIMINGS_FILE: TIMINGS_FILE })
      t.startFresh()
      t.begin({ kind: 'gate', name: 'gate' }).end('passed')
    }
    expect(linesOf(local())).toHaveLength(2)
  })

  it('takes both variables out of the environment a test would inherit', () => {
    const env = { RF_TIMINGS_FILE: 'x', RF_TIMINGS_PARENT: 'a.1', OTHER: 'y' }
    openTimings(root, env)
    expect(env).toEqual({ OTHER: 'y' })
  })

  it('ignores a file it cannot write, and still writes the other', () => {
    const readOnly = path.join(root, 'read-only')
    writeFileSync(readOnly, '')
    chmodSync(readOnly, 0o400)
    const fifo = path.join(root, 'fifo')
    spawnSync('mkfifo', [fifo])
    for (const file of [root, path.join(root, 'no/such/folder/t.ndjson'), readOnly, fifo, '\0']) {
      const t = openTimings(root, { RF_TIMINGS_FILE: file })
      t.startFresh()
      t.begin({ kind: 'gate', name: 'gate' }).end('passed')
      expect(linesOf(local()), file).toHaveLength(1)
    }
    expect(existsSync(path.join(root, 'no'))).toBe(false)
  })

  it('writes nothing and says nothing where there is no folder to write to', () => {
    const gone = path.join(root, 'file/inside')
    writeFileSync(path.join(root, 'file'), '')
    const t = openTimings(gone, {})
    t.startFresh()
    t.begin({ kind: 'gate', name: 'gate' }).end('passed')
  })

  it('keeps the lines of processes that append at once whole', async () => {
    const shared = path.join(root, 'shared.ndjson')
    const script = `
      import { openTimings } from ${JSON.stringify(path.join(KIT_TOOLS, 'src/gate/timings.mjs'))}
      const t = openTimings(${JSON.stringify(root)})
      const part = () => ({ key: t.key(), parent: null, kind: 'test', name: 'n'.repeat(250),
        started: 0, ended: 1, result: 'passed' })
      for (let i = 0; i < 40; i++) t.write(Array.from({ length: 25 }, part))`
    await Promise.all(
      [1, 2, 3, 4].map(
        () =>
          new Promise(done =>
            spawn(process.execPath, ['--input-type=module', '-e', script], {
              env: { ...process.env, RF_TIMINGS_FILE: shared, RF_TIMINGS_PARENT: 'a.1' },
            }).on('close', done)
          )
      )
    )
    const lines = linesOf(shared)
    expect(lines).toHaveLength(4000)
    expect(new Set(lines.map(l => l.key)).size).toBe(4000)
  })
})

describe('free text', () => {
  const ESC = String.fromCharCode(27)

  it('is the first line that says something, without colour, at most the limit', () => {
    const clean = textCleaner({})
    expect(clean(`\n  ${ESC}[31mError:${ESC}[39m no\n    at x.ts`)).toBe('Error: no')
    expect(clean('x'.repeat(1000))).toHaveLength(TEXT_LIMIT)
    expect(clean(undefined)).toBe('')
    // No half of a character either.
    expect(clean(`${'x'.repeat(TEXT_LIMIT - 1)}😀`).at(-1)).toBe('\uFFFD')
  })

  it('carries no value of a secret-like variable', () => {
    const clean = textCleaner({
      STRIPE_KEY: 'a-long-made-up-key',
      GITHUB_TOKEN: 'a-made-up-token',
      SESSION_SECRET: 'a+b/c=d(e)*?',
      DB_PASSWORD_OLD: 'correcthorse',
      SIGNING_KEY: '-----BEGIN KEY-----\nMIIEvQIBADANBg\n-----END KEY-----',
      SOME_URL: 'postgres://app:p%40ssw0rd!x@db.example.com:5432/app',
      HOME: '/home/someone',
    })
    for (const secret of [
      'a-long-made-up-key',
      'a-made-up-token',
      'a+b/c=d(e)*?',
      encodeURIComponent('a+b/c=d(e)*?'),
      'correcthorse',
      'MIIEvQIBADANBg',
      'p%40ssw0rd!x',
      'p@ssw0rd!x',
      'postgres://app:p%40ssw0rd!x@db.example.com:5432/app',
    ]) {
      expect(clean(`got ${secret}.`)).toBe('got <redacted>.')
    }
    expect(clean('/home/someone')).toBe('/home/someone')
  })

  it('leaves ordinary words alone: a short value, a password that is the user’s name', () => {
    const clean = textCleaner({
      CACHE_KEY: 'test',
      DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/app',
    })
    expect(clean('the test of postgres')).toBe('the test of postgres')
    expect(clean('at postgres://postgres:postgres@localhost:5432/app')).toBe('at <redacted>')
  })

  it('is replaced before it is cut, and a value that holds another is replaced whole', () => {
    const clean = textCleaner({ A_KEY: 'abcdefghij', B_KEY: 'abcdefghij-klmnopqrst' })
    const cut = clean(`${'x'.repeat(TEXT_LIMIT - 5)}abcdefghij-klmnopqrst`)
    expect(cut).toBe(`${'x'.repeat(TEXT_LIMIT - 5)}<reda`)
    expect(clean('abcdefghij-klmnopqrst')).toBe('<redacted>')
  })

  it('is cleaned in a name and a file too', () => {
    const t = openTimings(root, { API_TOKEN: 'secret-value-1' })
    t.startFresh()
    t.begin({ kind: 'test', name: 'is secret-value-1', file: 'a/secret-value-1.ts' }).end(
      'failed',
      {
        message: 'not secret-value-1',
      }
    )
    expect(readFileSync(local(), 'utf8')).not.toContain('secret-value-1')
  })
})

describe('the packages of a recursive run', () => {
  it('come from the lines pnpm prints, in pieces or in colour', () => {
    const parts: unknown[] = []
    const watcher = packageWatcher('typecheck', p => parts.push(p))
    const say = (text: string, now: number) => watcher.data(new TextEncoder().encode(text), now)
    const ESC = String.fromCharCode(27)
    say('Scope: 4 of 5\npackages/a type', 1)
    say(`check$ tsc\n${ESC}[35mapps/b${ESC}[39m typecheck$ tsc\napps/c typecheck$ tsc\n`, 2)
    say('apps/b typecheck: > wrangler types\n', 3)
    say('apps/b typecheck: src/x.ts(1,2): error TS1: no\napps/b typecheck: src/y.ts: error\n', 4)
    say('packages/a typecheck: Done\napps/b typecheck: Failed\n', 5)
    watcher.end(6)
    expect(parts).toEqual([
      expect.objectContaining({ name: 'packages/a', started: 2, ended: 5, result: 'passed' }),
      expect.objectContaining({
        name: 'apps/b',
        result: 'failed',
        message: 'src/x.ts(1,2): error TS1: no',
      }),
      expect.objectContaining({ name: 'apps/c', started: 2, ended: 6, result: 'skipped' }),
    ])
  })
})

const assertion = (fullName: string, duration: number, status = 'passed', message?: string) => ({
  fullName,
  duration,
  status,
  failureMessages: message ? [message] : [],
})

describe('the parts of a suite', () => {
  const parts = (testResults: unknown, timing = { startup: 1000, setup: 2000, files: 7000 }) => {
    let n = 0
    return suiteParts({
      suite: 's',
      report: { testResults },
      root,
      key: () => `k${++n}`,
      timing,
      started: 0,
      ended: 10_000,
    })
  }

  it('are its phases, its files, and each failed test', () => {
    const { parts: got, counts } = parts([
      {
        name: path.join(root, 'tests/a.test.ts'),
        status: 'failed',
        startTime: 3000,
        endTime: 3900,
        assertionResults: [
          assertion('a one', 200),
          assertion('a two', 300, 'failed', 'Error: two\n  at a.test.ts'),
          assertion('a three', 0, 'skipped'),
        ],
      },
      {
        name: path.join(root, 'tests/b.test.ts'),
        status: 'failed',
        message: 'no module',
        startTime: 0,
      },
      {
        name: path.join(root, 'tests/c.test.ts'),
        status: 'passed',
        startTime: 0,
        assertionResults: [],
      },
    ])
    expect(counts).toEqual({ tests: 2, files: 3 })
    expect(got.map(p => [p.kind, p.name, p.started, p.ended, p.result, p.message])).toEqual([
      ['phase', 'startup', 0, 1000, 'passed', undefined],
      ['phase', 'setup', 1000, 3000, 'passed', undefined],
      ['phase', 'files', 3000, 10_000, 'failed', undefined],
      ['file', 'tests/a.test.ts', 3000, 3900, 'failed', 'Error: two\n  at a.test.ts'],
      ['file', 'tests/b.test.ts', 3000, 3000, 'failed', 'no module'],
      ['file', 'tests/c.test.ts', 3000, 3000, 'skipped', undefined],
      ['test', 'a two', 3200, 3500, 'failed', 'Error: two\n  at a.test.ts'],
    ])
    expect(got[3]?.parent).toBe(got[2]?.key)
    expect(got[6]?.parent).toBe(got[3]?.key)
  })

  it('stay inside the suite whatever clock the report was written by', () => {
    const { parts: got } = parts([
      {
        name: path.join(root, 'a.test.ts'),
        status: 'passed',
        startTime: 50_000,
        endTime: 60_000,
        assertionResults: [assertion('late', 9000)],
      },
    ])
    for (const p of got) {
      expect(p.started).toBeGreaterThanOrEqual(0)
      expect(p.ended).toBeLessThanOrEqual(10_000)
    }
  })

  it('name only the slowest tests, a failed one not twice', () => {
    const { tests } = parts([
      {
        name: path.join(root, 'a.test.ts'),
        status: 'failed',
        startTime: 3000,
        endTime: 9000,
        assertionResults: [
          assertion('the slowest', 900, 'failed', 'x'),
          ...Array.from({ length: 80 }, (_, i) => assertion(`t${i}`, i)),
        ],
      },
    ])
    const names = slowestTests(tests, () => 'k').map(t => t.name)
    expect(names).toHaveLength(SLOWEST_TESTS - 1)
    expect(names[0]).toBe('t79')
    expect(names).not.toContain('the slowest')
  })
})

/** The plugin a run that asks Vitest for no report hands its outcome over with. */
describe('the run’s own report', () => {
  const VITEST = path.join(
    path.dirname(fileURLToPath(import.meta.resolve('vitest'))),
    '../vitest.mjs'
  )

  it('adds one reporter beside those the run chose, and none without the folder', () => {
    const hook = (reporters: unknown[]) => {
      const { configureVitest } = runReport() as unknown as {
        configureVitest(context: unknown): void
      }
      configureVitest({ vitest: { config: { reporters } } })
      return reporters
    }
    expect(hook(['minimal'])).toEqual(['minimal'])
    process.env[RUN_REPORTS_ENV] = root
    expect(hook(['minimal', 'github-actions'])).toEqual([
      'minimal',
      'github-actions',
      expect.objectContaining({ onTestRunEnd: expect.any(Function) }),
    ])
    expect(process.env[RUN_REPORTS_ENV]).toBeUndefined()
    expect(hook(['minimal'])).toEqual(['minimal'])
  })

  it('says what Vitest’s json reporter says, and prints nothing', () => {
    const plugin = path.join(KIT_TOOLS, 'src/gate/run-report.mjs')
    writeFileSync(
      path.join(root, 'vitest.config.mjs'),
      `import { runReport } from ${JSON.stringify(plugin)}
       const project = name => ({ extends: true, test: { name, include: [name + '.test.js'] } })
       export default { plugins: [runReport()], test: { globals: true, watch: false,
         projects: [project('a'), project('b')] } }`
    )
    writeFileSync(
      path.join(root, 'a.test.js'),
      `describe('one > two', () => { describe('three', () => {
         it('fails', () => { throw new Error('said so') }); it('passes', () => {}); it.skip('waits', () => {}) }) })`
    )
    writeFileSync(path.join(root, 'b.test.js'), "throw new Error('does not load')")
    const reports = path.join(root, 'reports')
    mkdirSync(reports)
    const run = (env: Record<string, string>, ...args: string[]) => {
      const r = spawnSync(process.execPath, [VITEST, 'run', ...args], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      })
      expect(r.status).toBe(1)
      return stripVTControlCharacters(r.stdout + r.stderr).replace(
        /\d+(\.\d+)?m?s\b|\d\d:\d\d:\d\d|\([^)]*%[^)]*\)/g,
        ''
      )
    }
    const sorted = (text: string) => text.split('\n').sort()
    expect(sorted(run({ [RUN_REPORTS_ENV]: reports }))).toEqual(sorted(run({})))
    rmSync(reports, { recursive: true })
    mkdirSync(reports)

    run({ [RUN_REPORTS_ENV]: reports }, '--reporter=json', '--outputFile=json.json')
    const json = JSON.parse(readFileSync(path.join(root, 'json.json'), 'utf8'))
    const told = readRunReports(reports) as { testResults: Record<string, unknown>[] }[]
    expect(told).toHaveLength(1)
    const facts = (report: { testResults: Record<string, unknown>[] }) =>
      report.testResults
        .map(({ name, status, message, assertionResults }) => ({
          name,
          status,
          message,
          tests: (assertionResults as Record<string, unknown>[]).map(t => [
            t.fullName,
            t.status,
            t.failureMessages,
          ]),
        }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    expect(facts(told[0] as never)).toEqual(facts(json))
    expect(facts(json)[0]?.tests).toHaveLength(3)
  })

  it('leaves out one it cannot read', () => {
    const reports = path.join(root, 'reports')
    mkdirSync(reports)
    writeFileSync(path.join(reports, 'half.json'), '{"testResults": [')
    expect(readRunReports(reports)).toEqual([])
    expect(readRunReports(path.join(root, 'gone'))).toEqual([])
  })
})

/**
 * The real `gate.mjs` and `test.mjs` in a tree of their own: two packages, and a stand-in for
 * `dotenv … vitest` that writes the report it is asked for. The remote target needs no Docker.
 */
describe('the real commands', () => {
  const VITEST = `#!/usr/bin/env node
const fs = require('node:fs')
const out = process.argv.find(a => a.startsWith('--outputFile.json='))
const now = Date.now()
// What vitest list is asked before a narrowed run: no test reads the change.
const list = process.argv.includes('list') && process.argv.find(a => a.startsWith('--json='))
if (list) {
  fs.writeFileSync(list.slice(7), '[]')
  process.exit(0)
}
if (process.env.RF_TIMINGS_FILE || process.env.RF_TIMINGS_PARENT) process.exit(7)
if (process.env.STUB === 'no-report') process.exit(1)
const failed = process.env.STUB === 'fail'
const reports = process.env.RF_TEST_REPORTS
if (!out === !reports) process.exit(8)
fs.writeFileSync(out ? out.slice(18) : reports + '/r.json', JSON.stringify({ startTime: now, testResults: [{
  name: process.cwd() + '/tests/a.test.ts', status: failed ? 'failed' : 'passed',
  startTime: now + 2, endTime: now + 12,
  assertionResults: [{ fullName: 'a works', status: failed ? 'failed' : 'passed', duration: 10,
    failureMessages: failed ? ['Error: ' + process.env.APP_TOKEN + ' refused'] : [] }] }] }))
setTimeout(() => process.exit(failed ? 1 : 0), 30)
`
  const json = (file: string, value: unknown) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), JSON.stringify(value))
  }

  beforeEach(() => {
    for (const dir of ['bin', 'src', 'kit.json', 'package.json', 'release.json']) {
      cpSync(path.join(KIT_TOOLS, dir), path.join(root, 'packages/kit-tools', dir), {
        recursive: true,
      })
    }
    json('package.json', {
      name: 'x',
      private: true,
      scripts: {
        lint: 'node -e 0',
        typecheck: 'pnpm -r --filter "./apps/*" typecheck',
        test: 'node packages/kit-tools/bin/test.mjs',
      },
    })
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: [apps/*, packages/*]\n')
    json('apps/web/package.json', { name: 'web', scripts: { typecheck: 'node -e 0' } })
    json('apps/cli/package.json', { name: 'cli', scripts: { typecheck: 'node -e 0' } })
    const dotenv = path.join(root, 'apps/web/node_modules/.bin/dotenv')
    mkdirSync(path.dirname(dotenv), { recursive: true })
    writeFileSync(dotenv, VITEST, { mode: 0o755 })
  })

  const gate = (args: string[], env: Record<string, string>, command = 'gate') => {
    const { NODE_ENV: _, INIT_CWD: __, GATE_PARALLEL: ___, ...inherited } = process.env
    return spawnSync(process.execPath, [`packages/kit-tools/bin/${command}.mjs`, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...inherited,
        TEST_DATABASE_BRANCH: 'gate-timings-1',
        APP_TOKEN: 'a-real-secret',
        ...env,
      },
    })
  }
  const STEPS = ['lint', 'typecheck', 'test']
  const of = (lines: TimingLine[], kind: string) => lines.filter(l => l.kind === kind)

  it('write one sound tree for the gate, its steps, packages, suites, files and tests', () => {
    const shared = path.join(root, 'shared.ndjson')
    const r = gate(STEPS, { RF_TIMINGS_FILE: shared })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    const lines = linesOf(shared)
    expectSoundTree(lines)
    expect(readFileSync(local(), 'utf8')).toBe(readFileSync(shared, 'utf8'))
    expect(of(lines, 'gate')).toMatchObject([{ parent: null, kit: '9.8.7', result: 'passed' }])
    expect(of(lines, 'step').map(l => l.name)).toEqual(STEPS)
    expect(of(lines, 'package').map(l => l.name)).toEqual(
      expect.arrayContaining(['apps/web', 'apps/cli'])
    )
    const suites = of(lines, 'suite').filter(l => l.tests !== undefined)
    expect(suites.length).toBeGreaterThan(0)
    for (const s of suites) {
      expect(s).toMatchObject({ result: 'passed', ran: 'all', tests: 1, files: 1 })
    }
    expect(of(lines, 'file')[0]).toMatchObject({ file: 'apps/web/tests/a.test.ts' })
    expect(of(lines, 'test')).toHaveLength(suites.length)
  })

  it('say what failed, without the secret it names, and what never ran', () => {
    const r = gate(STEPS, { STUB: 'fail' })
    expect(r.status).toBe(1)
    const text = readFileSync(local(), 'utf8')
    expect(text).not.toContain('a-real-secret')
    const lines = linesOf(local())
    expectSoundTree(lines)
    expect(of(lines, 'gate')[0]?.result).toBe('failed')
    expect(of(lines, 'test')).toMatchObject([
      { name: 'a works', result: 'failed', message: 'Error: <redacted> refused' },
    ])
    expect(of(lines, 'suite').at(-1)).toMatchObject({ result: 'skipped', ran: 'none' })
  })

  // The steps run side by side from eight cores up: these hold on any machine, in turn or not.
  const script = (name: string, body: string) => {
    writeFileSync(path.join(root, `${name}.cjs`), body)
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    json('package.json', { ...pkg, scripts: { ...pkg.scripts, [name]: `node ${name}.cjs` } })
  }
  const SAYS = (word: string, ms: number, code = 0) =>
    `console.log('${word} begins'); setTimeout(() => { console.log('${word} ends'); process.exit(${code}) }, ${ms})`

  it('print one step after the other, whichever ends first', () => {
    script('typecheck', SAYS('types', 1500))
    script('test', SAYS('tests', 50))
    const r = gate(STEPS, {})
    expect(r.status, r.stderr).toBe(0)
    const said = [...r.stdout.matchAll(/(types|tests) (?:begins|ends)$/gm)].map(m => m[0])
    expect(said).toEqual(['types begins', 'types ends', 'tests begins', 'tests ends'])
    expect(r.stdout).toMatch(/gate: lint .* · typecheck .* · test /)
  })

  it('stop the tests, and all they started, when typecheck fails', () => {
    script('typecheck', SAYS('types', 500, 3))
    script(
      'test',
      "require('node:child_process').spawn(process.execPath, ['-e', \"setTimeout(() => require('fs').writeFileSync('late', ''), 3000)\"]); setTimeout(() => {}, 60000)"
    )
    const started = Date.now()
    const r = gate(STEPS, {})
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('pnpm gate failed: typecheck')
    expect(Date.now() - started).toBeLessThan(20_000)
    expect(of(linesOf(local()), 'step')).toMatchObject([
      { name: 'lint', result: 'passed' },
      { name: 'typecheck', result: 'failed' },
      { name: 'test', result: 'skipped' },
    ])
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 3500)'])
    expect(existsSync(path.join(root, 'late'))).toBe(false)
  })

  it.runIf(availableParallelism() >= PARALLEL_CORES)(
    'stop both, and say what the tests had said, when the gate is stopped',
    async () => {
      script('typecheck', SAYS('types', 20_000))
      script(
        'test',
        "console.log('tests begin'); require('fs').writeFileSync('begun', ''); setTimeout(() => require('fs').writeFileSync('late', ''), 3000)"
      )
      const child = spawn(
        process.execPath,
        ['packages/kit-tools/bin/gate.mjs', 'typecheck', 'test'],
        {
          cwd: root,
          detached: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          env: { ...process.env, GATE_PARALLEL: '' },
        }
      )
      let said = ''
      child.stdout.on('data', chunk => {
        said += chunk
      })
      const ended = new Promise(done => child.once('exit', done))
      await vi.waitFor(() => expect(existsSync(path.join(root, 'begun'))).toBe(true), 15_000)
      // As a runner that cancels a job does: the gate's own group, which the tests are not in.
      process.kill(-(child.pid as number), 'SIGTERM')
      expect(await ended).toBe(143)
      await vi.waitFor(() => expect(said).toContain('tests begin'), 5_000)
      await new Promise(done => setTimeout(done, 3500))
      expect(existsSync(path.join(root, 'late'))).toBe(false)
    },
    40_000
  )

  it('run both to their end when every failure is asked for', () => {
    script('typecheck', SAYS('types', 50, 3))
    script('test', SAYS('tests', 500, 4))
    const r = gate([...STEPS, '--keep-going'], {})
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('tests ends')
    expect(r.stderr).toContain('pnpm gate failed: typecheck, test')
  })

  it('give a narrowed run its files and tests too', () => {
    expect(gate(['config'], { STUB: 'fail' }, 'test').status).toBe(1)
    const lines = linesOf(local())
    expectSoundTree(lines)
    expect(of(lines, 'step')).toMatchObject([{ name: 'test', parent: null, ran: 'some' }])
    expect(of(lines, 'phase').map(l => l.name)).toEqual(['startup', 'setup', 'files'])
    expect(of(lines, 'test')).toMatchObject([
      { name: 'a works', file: 'apps/web/tests/a.test.ts', message: 'Error: <redacted> refused' },
    ])
  })

  it('say that a change to documents alone can be pushed, and of any other that it cannot', () => {
    const git = (...args: string[]) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd: root,
      })
    // The rule reads code with the parser the package depends on.
    symlinkSync(
      path.join(KIT_TOOLS, 'node_modules'),
      path.join(root, 'packages/kit-tools/node_modules')
    )
    writeFileSync(path.join(root, '.gitignore'), 'node_modules\n.test-results\n')
    writeFileSync(path.join(root, 'README.md'), '# App\n')
    git('init', '-q')
    git('add', '-A')
    git('commit', '-qm', 'base')
    const changed = () => gate(['lint', 'test', '--changed=HEAD'], {})

    writeFileSync(path.join(root, 'README.md'), '# The app\n')
    const documents = changed()
    expect(documents.status, documents.stdout + documents.stderr).toBe(0)
    expect(documents.stdout).toContain('so you can push')

    mkdirSync(path.join(root, 'apps/web/src'), { recursive: true })
    writeFileSync(
      path.join(root, 'apps/web/src/help.ts'),
      "import h from '../../../README.md?raw'\n"
    )
    git('add', '-A')
    git('commit', '-qm', 'the app ships it')
    writeFileSync(path.join(root, 'README.md'), '# Ours\n')
    const shipped = changed()
    expect(shipped.stdout).toContain('help.ts names README.md')
    expect(shipped.stdout).not.toContain('you can push')
  })

  it('end with the same output and exit code when nothing can be written or read', () => {
    writeFileSync(path.join(root, '.test-results'), 'a file where the folder goes')
    const r = gate(['lint', 'typecheck'], { RF_TIMINGS_FILE: path.join(root, 'no/folder') })
    expect(r.status, r.stderr).toBe(0)
    // In colour on a terminal and on GitHub.
    expect(stripVTControlCharacters(r.stdout)).toContain('apps/cli typecheck: Done')
    expect(r.stdout).not.toMatch(/ENOTDIR|ENOENT/)
    rmSync(path.join(root, '.test-results'))
    expect(gate(['test'], { STUB: 'no-report' }).status).toBe(1)
    expect(of(linesOf(local()), 'suite').some(s => s.result === 'failed')).toBe(true)
  })
})
