// @covers packages/kit-tools/src/gate/** packages/kit-tools/bin/gate.mjs packages/kit-tools/bin/test.mjs
import { spawn, spawnSync } from 'node:child_process'
import {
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
import { describe, expect, it, type TestContext, vi } from 'vitest'
import { PARALLEL_CORES } from '../../src/gate/internal/test-plan.mjs'
import { TIMINGS_FILE, type TimingLine } from '../../src/gate/timings.mjs'
import { expectSoundTree, linesOf } from './timings-lines'

const KIT_TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** Runs one without blocking the tests beside it. */
function run(args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const said = { stdout: '', stderr: '' }
  for (const from of ['stdout', 'stderr'] as const) {
    child[from].setEncoding('utf8').on('data', text => {
      said[from] += text
    })
  }
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((done, fail) => {
    child.once('error', fail)
    child.once('close', status => done({ status, ...said }))
  })
}

/**
 * The real `gate.mjs` and `test.mjs` in a tree of their own: two packages, and a stand-in for
 * `dotenv … vitest` that writes the report it is asked for. The remote target needs no Docker.
 * Each test has a tree of its own, so they run side by side.
 */
describe.concurrent('the real commands', () => {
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
  /** A small workspace with the two commands in it, removed when its test ends. */
  function tree(onTestFinished: TestContext['onTestFinished']) {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'rf-timings-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    writeFileSync(path.join(root, '.rocketflare.json'), '{"kit":{"version":"9.8.7"},"app":{}}')
    const json = (file: string, value: unknown) => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), JSON.stringify(value))
    }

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

    const gate = (args: string[], env: Record<string, string>, command = 'gate') => {
      const { NODE_ENV: _, INIT_CWD: __, GATE_PARALLEL: ___, ...inherited } = process.env
      return run([`packages/kit-tools/bin/${command}.mjs`, ...args], root, {
        ...inherited,
        TEST_DATABASE_BRANCH: 'gate-timings-1',
        APP_TOKEN: 'a-real-secret',
        ...env,
      })
    }
    const script = (name: string, body: string) => {
      writeFileSync(path.join(root, `${name}.cjs`), body)
      const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
      json('package.json', { ...pkg, scripts: { ...pkg.scripts, [name]: `node ${name}.cjs` } })
    }
    return { root, local: () => path.join(root, TIMINGS_FILE), gate, script }
  }
  const STEPS = ['lint', 'typecheck', 'test']
  const of = (lines: TimingLine[], kind: string) => lines.filter(l => l.kind === kind)

  it('write one sound tree for the gate, its steps, packages, suites, files and tests', async ({
    onTestFinished,
  }) => {
    const { root, local, gate } = tree(onTestFinished)
    const shared = path.join(root, 'shared.ndjson')
    const r = await gate(STEPS, { RF_TIMINGS_FILE: shared })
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

  it('say what failed, without the secret it names, and what never ran', async ({
    onTestFinished,
  }) => {
    const { local, gate } = tree(onTestFinished)
    const r = await gate(STEPS, { STUB: 'fail' })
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
  const SAYS = (word: string, ms: number, code = 0) =>
    `console.log('${word} begins'); setTimeout(() => { console.log('${word} ends'); process.exit(${code}) }, ${ms})`

  it('print one step after the other, whichever ends first', async ({ onTestFinished }) => {
    const { gate, script } = tree(onTestFinished)
    script('typecheck', SAYS('types', 1500))
    script('test', SAYS('tests', 50))
    const r = await gate(STEPS, {})
    expect(r.status, r.stderr).toBe(0)
    const said = [...r.stdout.matchAll(/(types|tests) (?:begins|ends)$/gm)].map(m => m[0])
    expect(said).toEqual(['types begins', 'types ends', 'tests begins', 'tests ends'])
    expect(r.stdout).toMatch(/gate: lint .* · typecheck .* · test /)
  })

  it('stop the tests, and all they started, when typecheck fails', async ({ onTestFinished }) => {
    const { root, local, gate, script } = tree(onTestFinished)
    script('typecheck', SAYS('types', 500, 3))
    script(
      'test',
      "require('node:child_process').spawn(process.execPath, ['-e', \"setTimeout(() => require('fs').writeFileSync('late', ''), 3000)\"]); setTimeout(() => {}, 60000)"
    )
    const started = Date.now()
    const r = await gate(STEPS, {})
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('pnpm gate failed: typecheck')
    expect(Date.now() - started).toBeLessThan(20_000)
    expect(of(linesOf(local()), 'step')).toMatchObject([
      { name: 'lint', result: 'passed' },
      { name: 'typecheck', result: 'failed' },
      { name: 'test', result: 'skipped' },
    ])
    await new Promise(done => setTimeout(done, 3500))
    expect(existsSync(path.join(root, 'late'))).toBe(false)
  })

  it.runIf(availableParallelism() >= PARALLEL_CORES)(
    'stop both, and say what the tests had said, when the gate is stopped',
    async ({ onTestFinished }) => {
      const { root, script } = tree(onTestFinished)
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

  it('run both to their end when every failure is asked for', async ({ onTestFinished }) => {
    const { gate, script } = tree(onTestFinished)
    script('typecheck', SAYS('types', 50, 3))
    script('test', SAYS('tests', 500, 4))
    const r = await gate([...STEPS, '--keep-going'], {})
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('tests ends')
    expect(r.stderr).toContain('pnpm gate failed: typecheck, test')
  })

  it('give a narrowed run its files and tests too', async ({ onTestFinished }) => {
    const { local, gate } = tree(onTestFinished)
    expect((await gate(['config'], { STUB: 'fail' }, 'test')).status).toBe(1)
    const lines = linesOf(local())
    expectSoundTree(lines)
    expect(of(lines, 'step')).toMatchObject([{ name: 'test', parent: null, ran: 'some' }])
    expect(of(lines, 'phase').map(l => l.name)).toEqual(['startup', 'setup', 'files'])
    expect(of(lines, 'test')).toMatchObject([
      { name: 'a works', file: 'apps/web/tests/a.test.ts', message: 'Error: <redacted> refused' },
    ])
  })

  it('say that a change to documents alone can be pushed, and of any other that it cannot', async ({
    onTestFinished,
  }) => {
    const { root, gate } = tree(onTestFinished)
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
    const documents = await changed()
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
    const shipped = await changed()
    expect(shipped.stdout).toContain('help.ts names README.md')
    expect(shipped.stdout).not.toContain('you can push')
  })

  it('end with the same output and exit code when nothing can be written or read', async ({
    onTestFinished,
  }) => {
    const { root, local, gate } = tree(onTestFinished)
    writeFileSync(path.join(root, '.test-results'), 'a file where the folder goes')
    const r = await gate(['lint', 'typecheck'], { RF_TIMINGS_FILE: path.join(root, 'no/folder') })
    expect(r.status, r.stderr).toBe(0)
    // In colour on a terminal and on GitHub.
    expect(stripVTControlCharacters(r.stdout)).toContain('apps/cli typecheck: Done')
    expect(r.stdout).not.toMatch(/ENOTDIR|ENOENT/)
    rmSync(path.join(root, '.test-results'))
    expect((await gate(['test'], { STUB: 'no-report' })).status).toBe(1)
    expect(of(linesOf(local()), 'suite').some(s => s.result === 'failed')).toBe(true)
  })
})
