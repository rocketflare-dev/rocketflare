/**
 * `pnpm gate` and `pnpm test` (docs/CONCEPTS.md §4): the step list is the contract a runner reads,
 * and the test plan decides what runs where: everything under `postgres` on a local target, and a
 * remote target only by an explicit variable, never by the shape of a URL. The facts about this checkout's own files (the root and web
 * scripts, the test ports, the runner config's place from `apps/web`) are kit-only:
 * `apps/web/tests/kit-only/kit-tools/gate.test.ts`.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gateListSchema } from '@rocketflare/kit-contracts/internal/gate'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  GATE_STEPS,
  gateList,
  gateSteps,
  kitAppFailureLines,
  kitAppTypecheckPlan,
  parseGateArgs,
  stepsSideBySide,
} from '../../src/gate/gate-lib.mjs'
import { hostGitDir } from '../../src/gate/host-git.mjs'
import type { TestPlan } from '../../src/gate/internal/test-plan.d.mts'
import {
  DEFAULT_TEST_PORTS,
  envTestDatabasePort,
  failureHint,
  laneWorkers,
  PARALLEL_CORES,
  parseTestList,
  planListedTests,
  planSuites,
  planTests,
  resolveTarget,
  testPorts,
  VITEST_CONFIG,
} from '../../src/gate/internal/test-plan.mjs'
import { kitChecksSummary } from '../../src/gate/test-tiers.mjs'

/** This package, whose own files a case reads. */
const PACKAGE_ROOT = path.resolve(__dirname, '../..')
const GATE_BRANCH = {
  DATABASE_URL: 'postgresql://o:p@ep-cool-name-123456-pooler.eu-central-1.aws.neon.tech/db',
  TEST_DATABASE_BRANCH: 'gate-ab12cd-1',
  TEST_DATABASE_ENDPOINT: 'ep-cool-name-123456',
}

function plan(env: Record<string, string | undefined>, kitOnly = false): TestPlan {
  const p = planTests(env, { kitOnly })
  if ('error' in p) throw new Error(p.error)
  return p
}

/** The web vitest steps as `projects @ driver`, the shape the seam depends on. */
function webRuns(p: TestPlan): string[] {
  return p.steps
    .filter(s => s.command.includes('vitest'))
    .map(s => {
      const projects = s.command.flatMap((a, i) => (s.command[i - 1] === '--project' ? [a] : []))
      return `${projects.join('+')} @ ${s.env.DATABASE_DRIVER}`
    })
}

describe('pnpm test: the always tier is collected by the kit, not by the app config', () => {
  it("hands every web vitest run the test kit's config, which adds the kit checks", () => {
    expect(VITEST_CONFIG).toBe('../../packages/kit-testkit/src/setup/app-vitest.config.ts')
    const steps = [
      ...plan({}).steps,
      ...plan(GATE_BRANCH).steps,
      ...(planSuites({}, { suites: ['driver'], files: [], kitOnly: false }) as TestPlan).steps,
    ].filter(s => s.command.includes('vitest'))
    expect(steps.length).toBeGreaterThan(3)
    for (const step of steps) {
      expect(
        step.command.slice(step.command.indexOf('vitest') + 2, step.command.indexOf('vitest') + 4)
      ).toEqual(['--config', VITEST_CONFIG])
    }
  })

  it('explains a driver run that found no test file; says nothing for another step', () => {
    const driver = plan({}).steps.find(s => s.projects?.includes('driver'))
    expect(failureHint(driver ?? {})).toMatch(
      /No test files found.*packages\/kit-testkit\/checks\/driver/
    )
    expect(failureHint({ projects: ['api'] })).toBeNull()
    expect(failureHint({})).toBeNull()
  })
})

describe('pnpm gate', () => {
  it('lists verify → lint → typecheck → test → build, in the shape the shared schema parses', () => {
    const list = gateListSchema.parse(gateList())
    expect(list.steps.map(s => s.id)).toEqual(['verify', 'lint', 'typecheck', 'test', 'build'])
    expect(GATE_STEPS.find(s => s.id === 'verify')?.command).toEqual(['pnpm', 'kit:verify'])
    expect(list.steps.filter(s => s.database).map(s => s.id)).toEqual(['test'])
    expect(GATE_STEPS.find(s => s.id === 'test')?.command).toEqual(['pnpm', 'test'])
  })

  it("wires the kit's fixture app program into its own typecheck step, never an app script", () => {
    const step = GATE_STEPS.find(s => s.id === 'typecheck')
    expect(step?.command).toEqual(['pnpm', 'typecheck'])
    expect(step?.after).toEqual(['node', 'packages/kit-tools/bin/kit-app-typecheck.mjs'])
    expect(existsSync(path.join(PACKAGE_ROOT, 'bin/kit-app-typecheck.mjs'))).toBe(true)
  })

  it('runs the fixture app program in the kit, and in an app only over an edited kit package', () => {
    const plan = (over: Partial<Parameters<typeof kitAppTypecheckPlan>[0]>) =>
      kitAppTypecheckPlan({ hasProgram: true, kitRepository: false, edited: [], ...over })
    expect(plan({ kitRepository: true }).run).toBe(true)
    expect(plan({ hasProgram: false, kitRepository: true }).run).toBe(false)
    expect(plan({}).run).toBe(false)
    expect(plan({}).why).toMatch(/no kit package is edited/)
    expect(plan({ edited: ['kit-core'] })).toEqual({
      run: true,
      why: 'the app edited kit-core',
      edited: ['kit-core'],
    })
    // Strict when kit:verify cannot tell.
    expect(plan({ edited: null }).run).toBe(true)
  })

  it('names a failure as the edit, with the packages its errors are in', () => {
    const lines = kitAppFailureLines(
      [
        '../../packages/kit-core/src/http/x.ts(3,7): error TS2322: nope',
        '../../packages/kit-ui/tests/ui/y.test.tsx(9,1): error TS2554: nope',
      ].join('\n'),
      ['kit-core']
    ).join('\n')
    expect(lines).toContain("over this app's edits to kit-core")
    expect(lines).toContain('Errors in: kit-core (edited), kit-ui.')
    expect(lines).toContain('`pnpm test --kit kit-core`')
  })

  it('runs verify --strict in the kit repository only: there a difference is a stale release.json', () => {
    const verify = (kitRepository: boolean) =>
      gateSteps({ kitRepository }).find(s => s.id === 'verify')?.command
    expect(verify(false)).toEqual(['pnpm', 'kit:verify'])
    expect(verify(true)).toEqual(['pnpm', 'kit:verify', '--strict'])
    expect(gateList(undefined, { kitRepository: true }).steps[0]?.command).toBe(
      'pnpm kit:verify --strict'
    )
    expect(gateSteps({ kitRepository: true }).map(s => s.id)).toEqual(GATE_STEPS.map(s => s.id))
  })

  it('--list --json says which packages’ tests the test step collects, in the schema', () => {
    const tiers = {
      repository: 'app' as const,
      packages: ['kit-ai', 'kit-mcp'],
      own: [],
      forced: ['kit-mcp'],
      edited: [],
      collected: ['kit-mcp'],
      skipped: ['kit-ai'],
      variable: 'TEST_KIT_PACKAGES' as const,
    }
    const list = gateListSchema.parse(gateList(tiers))
    expect(list.packageTests).toEqual({
      collected: ['kit-mcp'],
      edited: [],
      notCollected: ['kit-ai'],
      override: 'TEST_KIT_PACKAGES',
      line: expect.stringMatching(
        /^package tests: kit-mcp collected \(--kit \/ TEST_KIT_PACKAGES\)/
      ),
    })
    // A package the app edited is not collected: the list says so, with the command that runs it.
    const edited = gateListSchema.parse(
      gateList({ ...tiers, forced: [], edited: ['kit-ai'], collected: [], skipped: ['kit-ai'] })
    )
    expect(edited.packageTests).toMatchObject({
      collected: [],
      edited: ['kit-ai'],
      line: expect.stringContaining(
        'kit-ai edited by the app (kit:verify), not collected: `pnpm test --kit kit-ai`'
      ),
    })
    // A reader of the version-1 document without the field still parses it.
    expect(gateListSchema.parse(gateList()).packageTests).toBeUndefined()
  })

  it('--list --json says what the always tier collects, its app inputs and the driver seam', () => {
    // A checkout holding the always tier's driver folder, with one check in it.
    const checkout = mkdtempSync(path.join(tmpdir(), 'gate-kit-checks-'))
    onTestFinished(() => rmSync(checkout, { recursive: true, force: true }))
    mkdirSync(path.join(checkout, 'packages/kit-testkit/checks/driver'), { recursive: true })
    writeFileSync(path.join(checkout, 'packages/kit-testkit/checks/driver/a.test.ts'), '')
    const kitChecks = kitChecksSummary(
      {
        repository: 'app',
        always: [{ kind: 'driver', dir: 'packages/kit-testkit/checks/driver' }],
        platform: null,
        alwaysEdited: ['packages/kit-tools/src/checks/x.mjs'],
      },
      {
        root: checkout,
        inputs: { unscopedAllowlist: 2 },
        seam: { drivers: ['postgres'], severity: 'warn' },
      }
    )
    const list = gateListSchema.parse(gateList(undefined, { kitChecks }))
    expect(list.kitChecks).toEqual({
      dirs: ['packages/kit-testkit/checks/driver'],
      files: expect.any(Number),
      inputs: { unscopedAllowlist: 2 },
      edited: ['packages/kit-tools/src/checks/x.mjs'],
      drivers: ['postgres'],
      driverSeam: 'warn',
      lines: [
        expect.stringMatching(/^kit checks: always \(packages\/kit-testkit\/checks: driver \d+\)/),
        expect.stringMatching(/^⚠ kit checks: packages\/kit-tools\/src\/checks\/x\.mjs edited/),
      ],
    })
    expect(list.kitChecks?.files).toBeGreaterThan(0)
  })

  it('has no step for generated files (the four owners live elsewhere)', () => {
    expect(GATE_STEPS.map(s => s.id)).not.toContain('generated')
  })

  it('parses steps, --skip and --keep-going, and keeps gate order', () => {
    expect(parseGateArgs([])).toEqual({
      list: false,
      json: false,
      keepGoing: false,
      changed: null,
      failed: false,
      pullRequest: false,
      steps: ['verify', 'lint', 'typecheck', 'test', 'build'],
    })
    expect(parseGateArgs(['--failed', 'test', 'build'])).toMatchObject({
      failed: true,
      steps: ['test', 'build'],
    })
    expect(parseGateArgs(['build', 'lint'])).toMatchObject({ steps: ['lint', 'build'] })
    expect(parseGateArgs(['--skip', 'test', '--skip=build'])).toMatchObject({
      steps: ['verify', 'lint', 'typecheck'],
    })
    expect(parseGateArgs(['--keep-going'])).toMatchObject({ keepGoing: true })
    expect(parseGateArgs(['--list', '--json'])).toMatchObject({ list: true, json: true })
    expect(parseGateArgs(['--help'])).toEqual({ help: true })
  })

  it('refuses what it cannot mean', () => {
    expect(parseGateArgs(['generated'])).toMatchObject({
      error: expect.stringMatching(/unknown step/),
    })
    expect(parseGateArgs(['--skip'])).toMatchObject({ error: expect.stringMatching(/--skip/) })
    expect(parseGateArgs(['--json'])).toMatchObject({ error: expect.stringMatching(/--list/) })
    expect(parseGateArgs(['--list', 'test'])).toMatchObject({ error: expect.any(String) })
    expect(parseGateArgs(['test', '--skip', 'test'])).toMatchObject({
      error: 'nothing left to run',
    })
    expect(parseGateArgs(['--failed', '--changed'])).toMatchObject({
      error: expect.stringMatching(/do not combine/),
    })
    expect(parseGateArgs(['--pull-request', '--changed'])).toMatchObject({
      error: expect.stringMatching(/does not combine/),
    })
    expect(parseGateArgs(['--list', '--failed'])).toMatchObject({ error: expect.any(String) })
    expect(parseGateArgs(['--fast'])).toMatchObject({
      error: expect.stringMatching(/unknown option/),
    })
  })
})

describe('pnpm gate: two steps side by side', () => {
  const whole = { steps: GATE_STEPS.map(s => s.id), whole: true, cores: 8, terminal: false }

  it('runs typecheck beside the tests where there are cores to share', () => {
    expect(stepsSideBySide(whole)).toEqual(['typecheck', 'test'])
  })

  it('runs every step in turn on a small machine, at a terminal, over a part, or when told to', () => {
    expect(stepsSideBySide({ ...whole, cores: PARALLEL_CORES - 1 })).toBeNull()
    expect(stepsSideBySide({ ...whole, terminal: true })).toBeNull()
    expect(stepsSideBySide({ ...whole, whole: false })).toBeNull()
    expect(stepsSideBySide({ ...whole, steps: ['lint', 'test'] })).toBeNull()
    expect(stepsSideBySide({ ...whole, env: { GATE_PARALLEL: 'off' } })).toBeNull()
  })
})

describe('pnpm test: the target', () => {
  it('is local by default, remote only when TEST_DATABASE_BRANCH names a branch', () => {
    expect(resolveTarget({})).toEqual({ target: 'local', suiteDriver: 'postgres' })
    expect(resolveTarget(GATE_BRANCH)).toEqual({ target: 'remote', suiteDriver: 'neon' })
    // A remote-looking URL alone is NOT a remote target: the local guard refuses it instead.
    expect(resolveTarget({ DATABASE_URL: GATE_BRANCH.DATABASE_URL })).toMatchObject({
      target: 'local',
    })
  })

  it('refuses conflicting signals rather than guessing', () => {
    expect(resolveTarget({ TEST_DATABASE_EPHEMERAL: '1' })).toMatchObject({
      error: expect.stringMatching(/without TEST_DATABASE_BRANCH/),
    })
    expect(resolveTarget({ ...GATE_BRANCH, GATE_SUITE_DRIVER: 'postgres' })).toMatchObject({
      error: expect.stringMatching(/cannot run on a remote target/),
    })
    expect(resolveTarget({ GATE_SUITE_DRIVER: 'mysql' })).toMatchObject({
      error: expect.stringMatching(/neon or postgres/),
    })
    // No proxy in front of the local Postgres: never a quiet run under postgres instead.
    expect(resolveTarget({ GATE_SUITE_DRIVER: 'neon' })).toMatchObject({
      error: expect.stringMatching(/needs a Neon database/),
    })
    expect(resolveTarget({ ...GATE_BRANCH, GATE_SUITE_DRIVER: 'neon' })).toMatchObject({
      target: 'remote',
    })
  })
})

describe('pnpm test: the plan', () => {
  it('local: one Postgres, and every project once, under postgres', () => {
    const p = plan({})
    expect(p.compose).toBe(true)
    expect(p.steps[0]?.command).toEqual(['pnpm', '-r', '--filter', '!./apps/web', 'test'])
    expect(webRuns(p)).toEqual([
      'api+api-isolated+api-fixtures+driver @ postgres',
      'ui+ui-isolated+config+config-isolated @ postgres',
    ])
    // The shared registry is the project's own setting (vitest.config.ts), not a flag.
    expect(p.steps[1]?.command).not.toContain('--no-isolate')
  })

  it('remote: no Docker, and the whole suite under neon', () => {
    const p = plan(GATE_BRANCH)
    expect(p.compose).toBe(false)
    expect(p.banner).toMatch(/gate-ab12cd-1/)
    expect(webRuns(p)).toEqual([
      'api+api-isolated+api-fixtures+driver @ neon',
      'ui+ui-isolated+config+config-isolated @ neon',
    ])
    for (const step of p.steps.filter(s => s.command.includes('vitest'))) {
      expect(step.env).toMatchObject({ TEST_DATABASE_EPHEMERAL: '1', APP_DATABASE_URL: '' })
      expect(step.env.NEON_LOCAL_PROXY).toBeUndefined()
      // The branch's own DATABASE_URL stands: the plan never sets one.
      expect(step.env.DATABASE_URL).toBeUndefined()
    }
  })

  it('pnpm test web: the full web plan, without the other packages', () => {
    const p = planTests({}, { kitOnly: false, webOnly: true })
    if ('error' in p) throw new Error(p.error)
    expect(p.steps.map(s => s.label)).not.toContain('the other packages')
    expect(p.steps).toHaveLength(2)
  })

  it('names the kit-only project only when the checkout carries it', () => {
    expect(webRuns(plan({}, true)).slice(0, 2)).toEqual([
      'api+api-isolated+api-fixtures+driver+kit-only-api @ postgres',
      'ui+ui-isolated+config+config-isolated+kit-only+kit-only-ui+kit-only-ui-isolated @ postgres',
    ])
    expect(webRuns(plan({}, false)).join('\n')).not.toMatch(/kit-only/)
    expect(existsSync(path.join(PACKAGE_ROOT, 'bin/test.mjs'))).toBe(true)
  })
})

describe('pnpm test: the lanes', () => {
  const kit = (env = {}): TestPlan => {
    const p = planTests(env, { kitOnly: true, fixture: true })
    if ('error' in p) throw new Error(p.error)
    return p
  }

  it.each([8, 18])('no two lanes share a test database, whatever the plan (%i cores)', cores => {
    const lanes = laneWorkers(kit(), { cores, kitOnly: true })
    if (!lanes) throw new Error('the steps run in turn')
    // Which database a project migrates: the app's, or the package tests' own.
    const database = (project: string) => (project.startsWith('pkg-') ? 'kit' : 'app')
    const opens = /^(pkg-|kit-only-)?api(-|$)|^driver$/
    const lanesOf = new Map<string, Set<string>>()
    const suites = planSuites(
      {},
      { suites: ['api', 'config'], files: [], kitOnly: true, fixture: ['kit-core'] }
    )
    if ('error' in suites) throw new Error(suites.error)
    for (const step of [...kit().steps, ...suites.steps]) {
      for (const project of (step.projects ?? []).filter(p => opens.test(p))) {
        const seen = lanesOf.get(database(project)) ?? new Set()
        lanesOf.set(database(project), seen.add(lanes.laneOf(step)))
      }
    }
    expect([...lanesOf].map(([name, seen]) => [name, seen.size])).toEqual([
      ['app', 1],
      ['kit', 1],
    ])
  })

  it('shares the cores out, two left free, no lane without a worker', () => {
    for (const cores of [9, 10, 16, 18, 64]) {
      const lanes = Object.values(laneWorkers(kit(), { cores, kitOnly: true })?.workers ?? {})
      expect(lanes).toHaveLength(4)
      expect(Math.min(...lanes)).toBeGreaterThanOrEqual(1)
      expect(lanes.reduce((n, w) => n + w, 0)).toBeLessThanOrEqual(cores - 2)
    }
  })

  it('shares two lanes where four would leave many of the cores idle', () => {
    const app = planTests({}, { kitOnly: false, fixture: false })
    if ('error' in app) throw new Error(app.error)
    expect(laneWorkers(kit(), { cores: 8, kitOnly: true })?.workers).toEqual({ db: 3, none: 5 })
    expect(laneWorkers(app, { cores: 8, kitOnly: false })?.workers).toEqual({ 'app-db': 3, app: 2 })
  })

  it('runs in turn on a small machine, a remote target, or when told to', () => {
    const big = { cores: 18, kitOnly: true }
    expect(laneWorkers(kit(), { ...big, cores: PARALLEL_CORES - 1 })).toBeNull()
    expect(laneWorkers(kit(GATE_BRANCH), big)).toBeNull()
    expect(laneWorkers(kit(), { ...big, env: { TEST_PARALLEL: 'off' } })).toBeNull()
    expect(laneWorkers(kit(), { ...big, env: { TEST_MAX_WORKERS: '3' } })).toBeNull()
  })
})

describe('the git a test run starts', () => {
  const real = '/Applications/Xcode.app/Contents/Developer/usr/bin/git'
  const mac = { platform: 'darwin', pathVar: '/opt/bin:/usr/bin', find: () => real }

  it("is the one behind Apple's launcher, when git is the launcher", () => {
    expect(hostGitDir({ ...mac, exists: p => p === '/usr/bin/git' || p === real })).toBe(
      path.posix.dirname(real)
    )
  })

  it('is left alone off macOS, when someone installed their own, or when none is found', () => {
    expect(hostGitDir({ ...mac, platform: 'linux', exists: () => true })).toBeNull()
    expect(hostGitDir({ ...mac, exists: () => true })).toBeNull()
    expect(hostGitDir({ ...mac, exists: p => p === '/usr/bin/git', find: () => null })).toBeNull()
  })
})

describe('pnpm test <suite…>: the inner loop', () => {
  const suites = (input: Parameters<typeof planSuites>[1], env = {}) => {
    const p = planSuites(env, input)
    if ('error' in p) throw new Error(p.error)
    return p
  }
  const projects = (p: TestPlan) =>
    (p.steps[0]?.command ?? []).flatMap((a, i, all) => (all[i - 1] === '--project' ? [a] : []))

  it('a suite is its shared and isolated projects together, in one run', () => {
    const p = suites({ suites: ['api', 'ui'], files: [], kitOnly: false })
    expect(p.steps).toHaveLength(1)
    expect(projects(p)).toEqual(['api', 'api-isolated', 'api-fixtures', 'ui', 'ui-isolated'])
  })

  it('leaves the database alone: the inner loop expects it up', () => {
    expect(suites({ suites: ['driver'], files: [], kitOnly: false }).compose).toBe(false)
  })

  it('passes files through, and with no suite named runs every web project', () => {
    const p = suites({ suites: [], files: ['/w/tests/api/a.test.ts'], kitOnly: false })
    expect(projects(p)).not.toContain('kit-only')
    expect(projects(p)).toContain('config-isolated')
    expect(p.steps[0]?.command.at(-1)).toBe('/w/tests/api/a.test.ts')
  })

  it('fails when a package file someone named is no test, and sends a kit check to the web projects', () => {
    const fixture = ['kit-core', 'kit-testkit']
    const named = (file: string) =>
      suites({ suites: ['config'], files: [file], kitOnly: false, fixture }).steps
    const [own] = named('/w/packages/kit-core/tests/config/a.test.ts')
    expect(own?.projects).toContain('pkg-config')
    expect(own?.command).toContain('--passWithNoTests=false')
    expect(named('/w/packages/kit-testkit/checks/config/a.test.ts').map(s => s.projects)).toEqual([
      ['config', 'config-isolated'],
    ])
    // A whole run may find a package without a test of that kind.
    const whole = suites({ suites: ['config'], files: [], kitOnly: false, fixture })
    expect(whole.steps.flatMap(s => s.command)).not.toContain('--passWithNoTests=false')
  })

  it('refuses kit-only in a copy, and a suite it does not know', () => {
    expect(planSuites({}, { suites: ['kit-only'], files: [], kitOnly: false })).toHaveProperty(
      'error'
    )
    expect(planSuites({}, { suites: ['nope'], files: [], kitOnly: true })).toHaveProperty('error')
  })
})

describe('TEST_FILES_FROM: a full run over a list of test files', () => {
  const all = [
    { file: 'apps/web/tests/api/a.test.ts', project: 'api' },
    { file: 'apps/web/tests/config/b.test.ts', project: 'config' },
    { file: 'packages/kit-core/tests/api/c.test.ts', project: 'api-isolated' },
    { file: 'packages/kit-core/tests/config/d.test.ts', project: 'config' },
  ]
  const listed = (patterns: string[]) => {
    const p = planListedTests({}, { all, patterns, root: '/w' })
    if ('error' in p) throw new Error(p.error)
    return p
  }

  it('reads one path or glob a line, dropping blanks and comments', () => {
    expect(parseTestList('# why\napps/web/**\n\n  packages/x/a.test.ts  # one\n')).toEqual([
      'apps/web/**',
      'packages/x/a.test.ts',
    ])
  })

  it('runs the other packages, then each listed file in the project that collects it', () => {
    const p = listed(['apps/web/**', 'packages/kit-core/tests/config/d.test.ts'])
    expect(p.steps[0]?.label).toBe('the other packages')
    expect(p.steps.flatMap(s => s.command).filter(a => a.startsWith('/w/'))).toEqual([
      '/w/apps/web/tests/api/a.test.ts',
      '/w/apps/web/tests/config/b.test.ts',
      '/w/packages/kit-core/tests/config/d.test.ts',
    ])
    expect(p.compose).toBe(true)
  })

  it('starts no database when no listed file needs one', () => {
    expect(listed(['**/config/*.test.ts']).compose).toBe(false)
  })

  it('fails on a line that matches no collected file, naming it', () => {
    const p = planListedTests({}, { all, patterns: ['apps/web/**', 'gone/**'], root: '/w' })
    expect(p).toHaveProperty('error')
    expect((p as { error: string }).error).toContain('gone/**')
    expect(planListedTests({}, { all, patterns: [], root: '/w' })).toHaveProperty('error')
  })
})

describe('the test ports are read, never assumed (#178)', () => {
  it("a copy's moved port wins", () => {
    const compose = [
      'services:',
      '  postgres-test:',
      '    ports:',
      '      - "127.0.0.1:5633:5432"',
    ].join('\n')
    expect(testPorts(compose)).toEqual({ postgres: 5633 })
  })

  it("falls back to the kit's ports when the file does not say, and reads a URL port", () => {
    expect(testPorts('')).toEqual(DEFAULT_TEST_PORTS)
    expect(testPorts('services: [')).toEqual(DEFAULT_TEST_PORTS)
    expect(envTestDatabasePort('DATABASE_URL=postgresql://t:t@localhost:5633/x_test\n')).toBe(5633)
    expect(envTestDatabasePort('DATABASE_URL=postgresql://t:t@localhost/x_test\n')).toBe(5432)
    expect(envTestDatabasePort('NODE_ENV=test\n')).toBeNull()
  })

  it('reads a port the files take from the environment, as Compose and dotenv do', () => {
    // biome-ignore-start lint/suspicious/noTemplateCurlyInString: `${…}` is the file text under test, not a template
    const compose = [
      'services:',
      '  postgres-test:',
      '    ports:',
      '      - "${TEST_DB_PORT:-5435}:5432"',
    ].join('\n')
    const envTest = 'DATABASE_URL=postgresql://t:t@localhost:${TEST_DB_PORT:-5435}/x_test\n'
    // biome-ignore-end lint/suspicious/noTemplateCurlyInString: the two fixtures above
    // Unset (or empty): the files' default, never the kit's :5433.
    expect(testPorts(compose, {}).postgres).toBe(5435)
    expect(testPorts(compose, { TEST_DB_PORT: '' }).postgres).toBe(5435)
    expect(envTestDatabasePort(envTest, {})).toBe(5435)
    // Set: both readers follow it, so they still agree.
    expect(testPorts(compose, { TEST_DB_PORT: '5433' }).postgres).toBe(5433)
    expect(envTestDatabasePort(envTest, { TEST_DB_PORT: '5433' })).toBe(5433)
  })
})
