/**
 * What `pnpm test` runs, as data (docs/CONCEPTS.md §4, "The gate"). `packages/kit-tools/bin/test.mjs` executes
 * the plan; this file decides it, so the decision is unit-tested without spawning anything
 * (`packages/kit-tools/tests/config/gate.test.ts`).
 *
 * The TARGET is decided from the environment, never by probing a database:
 *
 * - **local** (the default): the Postgres `.env.test` names, which the runner starts with Docker when
 *   nothing answers there (`../running-postgres.mjs`), and everything under `postgres`.
 * - **remote**: `TEST_DATABASE_BRANCH` names a throwaway Neon gate branch, reached over 443 with no
 *   Docker, and everything runs under `neon` straight to it: the one way the tests meet the driver
 *   most apps deploy on. `pnpm test driver` there is the driver seam's conformance suite alone.
 *   packages/kit-testkit/src/internal/db-safety.ts still refuses unless the branch name and the endpoint id match.
 */

import { parseYaml } from '../../repository/yaml-lite.mjs'
import { globToRegExp } from '../gate-changed.mjs'
import { envTestDatabaseUrl, expandVars } from '../test-db.mjs'

/** The host port the kit's `docker-compose.test.yml` publishes; a copy may move it. */
export const DEFAULT_TEST_PORTS = Object.freeze({ postgres: 5433 })
export const COMPOSE_FILE = 'apps/web/docker-compose.test.yml'
export const WEB_DIR = 'apps/web'

/** The host port of a compose service's first `ports:` entry (`"5433:5432"` → 5433), or null. */
function publishedPort(service) {
  const first = Array.isArray(service?.ports) ? service.ports[0] : null
  const m = /^(?:[\d.]+:)?(\d+):\d+(?:\/\w+)?$/.exec(String(first ?? '').trim())
  return m ? Number(m[1]) : null
}

/**
 * The host port `docker-compose.test.yml` publishes for the test Postgres.
 * Read, never assumed: a copy that moved its test database off :5433 (so it never meets another
 * checkout's) found the KIT's server there and created its database in it (#178). A file that
 * does not say falls back to the kit's port.
 * @param {string} composeText
 */
export function testPorts(composeText, env = process.env) {
  let services = {}
  try {
    // `${TEST_DB_PORT:-5435}:5432` reads as Compose reads it.
    services = parseYaml(expandVars(composeText, env))?.services ?? {}
  } catch {
    services = {}
  }
  return { postgres: publishedPort(services['postgres-test']) ?? DEFAULT_TEST_PORTS.postgres }
}

/** The port in `.env.test`'s `DATABASE_URL`, or null when there is none to read. */
export function envTestDatabasePort(envTestText, env = process.env) {
  const raw = envTestDatabaseUrl(envTestText, env)
  if (!raw) return null
  try {
    const url = new URL(raw)
    return Number(url.port || 5432)
  } catch {
    return null
  }
}

const DRIVERS = ['postgres', 'neon']

/** The hint a refusal ends with: the ways to give `pnpm test` a database. */
export const TARGET_HINT =
  'Run it locally with Docker (the runner starts the test Postgres itself), against a Postgres 17 ' +
  'with pgvector already running where apps/web/.env.test connects, or against a Neon gate branch ' +
  'by setting DATABASE_URL, TEST_DATABASE_BRANCH=gate-<short>-<attempt> ' +
  'and TEST_DATABASE_ENDPOINT=<the ep-… id in the URL> (docs/CONCEPTS.md §4).'

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ target: 'local' | 'remote', suiteDriver: 'postgres' | 'neon' } | { error: string }}
 */
export function resolveTarget(env) {
  const branch = env.TEST_DATABASE_BRANCH ?? ''
  const override = env.GATE_SUITE_DRIVER ?? ''
  if (override && !DRIVERS.includes(override)) {
    return { error: `GATE_SUITE_DRIVER must be neon or postgres, got '${override}'.` }
  }
  if (branch) {
    if (override === 'postgres') {
      return {
        error:
          'GATE_SUITE_DRIVER=postgres cannot run on a remote target: a Neon gate branch is ' +
          'reached over 443, and postgres.js needs TCP.',
      }
    }
    return { target: 'remote', suiteDriver: 'neon' }
  }
  if (override === 'neon') {
    return {
      error:
        'GATE_SUITE_DRIVER=neon needs a Neon database: the local test database is a plain Postgres, ' +
        `with no Neon proxy in front of it. ${TARGET_HINT}`,
    }
  }
  if (env.TEST_DATABASE_EPHEMERAL === '1') {
    return {
      error: `TEST_DATABASE_EPHEMERAL=1 without TEST_DATABASE_BRANCH names no gate branch. ${TARGET_HINT}`,
    }
  }
  return { target: 'local', suiteDriver: 'postgres' }
}

/** The environment a web vitest run needs on one target. */
function suiteEnvOf(target) {
  if (target === 'remote') {
    // `.env.test`'s local URLs must not win: dotenv never overwrites a variable that is already
    // set, so the branch's DATABASE_URL stands, and the app-role URL is blanked (unset, the app
    // role is created NOLOGIN, which is all a scoped statement needs: packages/kit-testkit/src/setup/setup.ts).
    return {
      NODE_ENV: 'test',
      DATABASE_DRIVER: 'neon',
      TEST_DATABASE_EPHEMERAL: '1',
      APP_DATABASE_URL: '',
    }
  }
  return { NODE_ENV: 'test', DATABASE_DRIVER: 'postgres' }
}

/**
 * The suites `pnpm test <suite…>` accepts, each the vitest projects it runs. A suite is the
 * shared-registry project and its isolated half together: which file runs in which half is
 * `apps/web/vitest.config.ts`'s business, and no script names a project.
 */
export const SUITES = {
  api: ['api', 'api-isolated', 'api-fixtures'],
  ui: ['ui', 'ui-isolated'],
  config: ['config', 'config-isolated'],
  driver: ['driver'],
  'kit-only': ['kit-only', 'kit-only-ui', 'kit-only-ui-isolated', 'kit-only-api'],
  // The kit packages' own tests over the test kit's fixture app (`PKG_VITEST_CONFIG`).
  pkg: [
    'pkg-api',
    'pkg-api-isolated',
    'pkg-api-fixtures',
    'pkg-config',
    'pkg-config-isolated',
    'pkg-ui',
    'pkg-ui-isolated',
    'pkg-cli',
  ],
}

/**
 * The config every web vitest run is handed, relative to apps/web: the test kit's, which loads the
 * app's `vitest.config.ts` and adds the kit checks (the always tier) its projects leave out, so
 * they run whatever the app's config says (`collectAlwaysTier`).
 */
export const VITEST_CONFIG = '../../packages/kit-testkit/src/setup/app-vitest.config.ts'

/**
 * The package projects' config, relative to apps/web: the kit packages' tests over the test kit's
 * fixture app, never the checkout's app (`packages/kit-testkit/src/setup/pkg-vitest.config.ts`).
 */
export const PKG_VITEST_CONFIG = '../../packages/kit-testkit/src/setup/pkg-vitest.config.ts'

/** Whether every one of `projects` is a package project (`pkg-*`), run over `PKG_VITEST_CONFIG`. */
export const isPkgStep = projects =>
  projects.length > 0 && projects.every(p => p.startsWith('pkg-'))

/** `vitest <command>` in apps/web over the kit's config (or `config`), with `.env.test` loaded. */
export function vitestCommand(command, args = [], config = VITEST_CONFIG) {
  return [
    'pnpm',
    'exec',
    'dotenv',
    '-e',
    '.env.test',
    '--',
    'vitest',
    command,
    '--config',
    config,
    ...args,
  ]
}

/**
 * `vitest run` over `projects` in apps/web, with `.env.test` loaded; `extra` are files or filters.
 * Package projects (`pkg-*`) run over `PKG_VITEST_CONFIG`; a step never mixes the two.
 */
export function vitest(projects, extra = []) {
  return vitestCommand(
    'run',
    [...projects.flatMap(p => ['--project', p]), ...extra],
    isPkgStep(projects) ? PKG_VITEST_CONFIG : VITEST_CONFIG
  )
}

/** The projects that open the test database (`packages/kit-testkit/src/setup/setup.ts` is their global setup). */
const DATABASE_PROJECTS = [
  'api',
  'api-isolated',
  'api-fixtures',
  'driver',
  'kit-only-api',
  'pkg-api',
  'pkg-api-isolated',
  'pkg-api-fixtures',
]
const opensDatabase = p => DATABASE_PROJECTS.includes(p)
/** `projects` as the ones on the test database, then the ones on none; an empty half left out. */
const splitOnDatabase = projects =>
  [projects.filter(opensDatabase), projects.filter(p => !opensDatabase(p))].filter(g => g.length)

/**
 * The lane a step runs in. Steps of one lane run in turn, lanes side by side (`laneWorkers`): two
 * vitest runs on one database would truncate each other's tables in their global setup, and
 * nothing else is shared. The app's suite and the package tests each have a database of their own
 * (`KIT_APP_DATABASE_SUFFIX`). A step that is no vitest run is short, and goes with the app's.
 * @param {{ projects?: string[] }} step
 * @returns {'app-db' | 'app' | 'kit-db' | 'kit'}
 */
export function laneOf({ projects }) {
  if (!projects?.length) return 'app-db'
  const kit = isPkgStep(projects)
  if (projects.some(opensDatabase)) return kit ? 'kit-db' : 'app-db'
  return kit ? 'kit' : 'app'
}

/** Below this many cores the steps run one after another: a CI runner has nothing to share out. */
export const PARALLEL_CORES = 8
/** How the cores are shared: by each lane's test time in the kit, and by an app's own mix. */
const LANE_WEIGHTS = {
  kit: { 'app-db': 2, app: 5, 'kit-db': 4, kit: 5 },
  app: { 'app-db': 5, app: 4, 'kit-db': 4, kit: 5 },
}

/**
 * A lane for each step is used only when their whole workers fill this much of the cores to share:
 * what rounding down leaves idle is lost to every lane. At 8 cores an app's two lanes get 3 and 2,
 * 5 of 6, and took 114-119 s against 131-132 s in turn; the kit's four would get one worker each.
 */
const LANE_FILL = 0.75

/**
 * Where four lanes are too many, two: the steps on a database in turn, and beside them the ones on
 * none. They share every core: on an 8-core CI machine 3 and 5 workers took 178-215 s, 3 and 4
 * took 188-209 s, and the steps in turn 228-239 s (6 workers; 8 were no faster).
 */
const TWO_LANES = { db: 3, none: 5 }
const twoLaneOf = step => (laneOf(step).endsWith('db') ? 'db' : 'none')

/**
 * The vitest workers each lane of `steps` gets, and the lane of a step, or null when the steps run
 * in turn: a small machine, one lane, a remote target (its small compute), or a worker count or an
 * order someone chose (`TEST_MAX_WORKERS`, `TEST_PARALLEL=off`). Lanes of their own leave two cores
 * free; too few cores for that (`LANE_FILL`), and the steps share two lanes (`TWO_LANES`).
 * @param {{ target: string, steps: { projects?: string[] }[] }} plan
 * @param {{ cores: number, kitOnly: boolean, env?: Record<string, string | undefined> }} machine
 * @returns {{ workers: Record<string, number>, laneOf: (step: { projects?: string[] }) => string } | null}
 */
export function laneWorkers({ target, steps }, { cores, kitOnly, env = {} }) {
  const lanes = [...new Set(steps.map(laneOf))]
  if (target !== 'local' || cores < PARALLEL_CORES || lanes.length < 2) return null
  if (env.TEST_MAX_WORKERS || env.TEST_PARALLEL === 'off') return null
  const weights = LANE_WEIGHTS[kitOnly ? 'kit' : 'app']
  const total = lanes.reduce((n, l) => n + weights[l], 0)
  const free = cores - 2
  const workers = lanes.map(l => Math.max(1, Math.floor((free * weights[l]) / total)))
  if (workers.reduce((n, w) => n + w, 0) >= LANE_FILL * free) {
    return {
      workers: Object.fromEntries(lanes.map((l, i) => [l, Math.min(10, workers[i])])),
      laneOf,
    }
  }
  if (new Set(steps.map(twoLaneOf)).size < 2) return null
  const db = Math.floor((cores * TWO_LANES.db) / (TWO_LANES.db + TWO_LANES.none))
  return { workers: { db, none: cores - db }, laneOf: twoLaneOf }
}

/**
 * The two steps that run the kit packages' tests over the fixture app (`tree.fixture`): the ones on
 * its database, then the ones on none. None on a remote target, whose one database the web suite
 * migrates for the app (said in the notes).
 */
function pkgSteps(target, suiteDriver, suiteEnv) {
  if (target !== 'local') return []
  return splitOnDatabase(SUITES.pkg).map(projects => ({
    label: `packages over the fixture app: ${projects.join(', ')} under ${suiteDriver}`,
    cwd: WEB_DIR,
    command: vitest(projects),
    projects,
    env: suiteEnv,
  }))
}

/**
 * What a failed web step adds to vitest's own words, or null. A step running the `driver` project
 * that failed with "No test files found" collected not even the kit's driver checks, which every
 * run adds to it through {@link VITEST_CONFIG}: the project is gone, or vitest ran without it.
 */
export function failureHint(step) {
  if (!step.projects?.includes('driver')) return null
  return (
    'If vitest said "No test files found": the `driver` project collected no file, not even the ' +
    "kit's driver checks (packages/kit-testkit/checks/driver), which `pnpm test` adds to it " +
    `through the test kit's config (${VITEST_CONFIG}). Keep a \`driver\` project in ` +
    'apps/web/vitest.config.ts, and run it as `pnpm test driver`, never `vitest --project driver`.'
  )
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {{ kitOnly: boolean, webOnly?: boolean, fixture?: boolean }} tree what the checkout carries
 *   (`apps/web/tests/kit-only/` exists); `webOnly` (`pnpm test web`) skips the other packages;
 *   `fixture` whether a kit package's tests run over the fixture app (`testTiers(root).fixture`:
 *   the package steps)
 */
export function planTests(env, tree) {
  const resolved = resolveTarget(env)
  if ('error' in resolved) return resolved
  const { target, suiteDriver } = resolved
  const suiteEnv = suiteEnvOf(target)
  // The kit's OWN tests exist only in the kit: the rename deletes the directory, so a copy's plan
  // never names the project and there is nothing to unwire.
  const projects = [
    'api',
    'api-isolated',
    'api-fixtures',
    'driver',
    'ui',
    'ui-isolated',
    'config',
    'config-isolated',
    ...(tree.kitOnly ? SUITES['kit-only'] : []),
  ]

  const banner =
    target === 'remote'
      ? `test target: remote Neon branch ${env.TEST_DATABASE_BRANCH} (no Docker; the whole suite under neon)`
      : `test target: local Postgres (the suite under ${suiteDriver})`

  const steps = [
    ...(tree.webOnly
      ? []
      : [
          {
            label: 'the other packages',
            cwd: '.',
            command: ['pnpm', '-r', '--filter', `!./${WEB_DIR}`, 'test'],
            env: {},
          },
        ]),
    ...splitOnDatabase(projects).map(half => ({
      label: `web: ${half.join(', ')} under ${suiteDriver}`,
      cwd: WEB_DIR,
      command: vitest(half),
      projects: half,
      env: suiteEnv,
    })),
  ]
  const notes = []
  if (tree.fixture && !tree.webOnly) {
    steps.push(...pkgSteps(target, suiteDriver, suiteEnv))
    if (target !== 'local') {
      notes.push(
        "the packages' tests over the fixture app: skipped — remote target, whose one database the web suite migrates"
      )
    }
  }
  return { target, suiteDriver, compose: target === 'local', banner, steps, notes }
}

/**
 * `pnpm test <suite…> [file…]`, the inner loop: the named suites' projects in one vitest run under
 * the suite driver, narrowed to the files or filters given. No suite runs every web project. No
 * other package and no compose management (the database is expected up:
 * `pnpm test:db:up`, or any earlier `pnpm test`): that is the full run's job.
 * @param {Record<string, string | undefined>} env
 * A kit package whose tests run over the fixture app (`fixture`, its ids) runs in the package
 * projects: `api`, `ui` and `config` take their `pkg-` counterparts, and a file under such a
 * package goes to them alone (a file elsewhere to the web projects alone).
 * @param {{ suites: string[], files: string[], kitOnly: boolean, fixture?: readonly string[] }} input
 */
export function planSuites(env, { suites, files, kitOnly, fixture = [] }) {
  const resolved = resolveTarget(env)
  if ('error' in resolved) return resolved
  const { target, suiteDriver } = resolved
  const unknown = suites.filter(s => !(s in SUITES))
  if (unknown.length) {
    return {
      error: `unknown suite ${unknown.join(', ')}: one of ${Object.keys(SUITES).join(', ')}`,
    }
  }
  if (suites.includes('kit-only') && !kitOnly) {
    return { error: 'kit-only runs in the kit repository only: a copy has no tests/kit-only/' }
  }
  const named = suites.length
    ? suites
    : Object.keys(SUITES).filter(s => (s !== 'kit-only' || kitOnly) && s !== 'pkg')
  // The kit checks are in a package and run in the web projects (`VITEST_CONFIG`).
  const isFixtureFile = f => {
    const file = f.replaceAll('\\', '/')
    return (
      !file.includes('/kit-testkit/checks/') && fixture.some(id => file.includes(`packages/${id}/`))
    )
  }
  const pkgFiles = files.filter(isFixtureFile)
  const webFiles = files.filter(f => !isFixtureFile(f))
  const counterparts = fixture.length
    ? named.flatMap(s =>
        ['api', 'ui', 'config'].includes(s) ? SUITES.pkg.filter(p => p.startsWith(`pkg-${s}`)) : []
      )
    : []
  const all = [...new Set([...named.flatMap(s => SUITES[s]), ...counterparts])]
  const env2 = suiteEnvOf(target)
  // The package projects run over their own config: a step of their own. Given files, each step
  // takes its own and a step with none is left out.
  const web = all.filter(p => !p.startsWith('pkg-'))
  const pkg = all.filter(p => p.startsWith('pkg-'))
  const groups = (
    files.length === 0
      ? [
          [web, []],
          [pkg, []],
        ]
      : [
          [web, webFiles],
          [pkg, pkgFiles],
        ].filter(([projects, own]) => own.length > 0 || (projects === web && pkg.length === 0))
  ).filter(([projects]) => projects.length > 0)
  return {
    target,
    suiteDriver,
    compose: false,
    banner: `test target: ${target}, ${named.join(' + ')} under ${suiteDriver}${files.length ? `, ${files.length} filter(s)` : ''}`,
    steps: groups.map(([projects, own]) => ({
      label: `${isPkgStep(projects) ? 'packages over the fixture app' : 'web'}: ${projects.join(', ')} under ${suiteDriver}`,
      cwd: WEB_DIR,
      // The package config lets a whole run find no test; a file someone named has to be one.
      command: vitest(projects, own.length ? ['--passWithNoTests=false', ...own] : own),
      projects,
      env: env2,
    })),
    notes: [],
  }
}

/**
 * `pnpm test --changed`: the same shape as `planTests`, over the files `selectTests` chose
 * (packages/kit-tools/src/gate/gate-changed.mjs). The database starts only when a chosen file needs it.
 * @param {Record<string, string | undefined>} env
 * @param {{ projects: Record<string, string[]>, packages: string[] }} selection web files are
 *   paths relative to apps/web; packages are repo-relative dirs
 */
export function planSelectedTests(env, selection) {
  const resolved = resolveTarget(env)
  if ('error' in resolved) return resolved
  const { target, suiteDriver } = resolved
  const suiteEnv = suiteEnvOf(target)
  const files = p => selection.projects[p] ?? []
  const steps = selection.packages.map(dir => ({
    label: `${dir} (reached by the change)`,
    cwd: '.',
    command: ['pnpm', '--filter', `./${dir}`, 'test'],
    env: {},
  }))
  // The web projects, then the package projects (their own config), each as the full run splits them.
  for (const [shared, kind] of [
    ['api', 'web'],
    ['pkg-api', 'packages over the fixture app'],
  ]) {
    const ofKind = p => (kind === 'web' ? !p.startsWith('pkg-') : p.startsWith('pkg-'))
    if (files(shared).length) {
      steps.push({
        label: `${kind}: ${shared}, ${files(shared).length} file(s) under ${suiteDriver}`,
        cwd: WEB_DIR,
        command: vitest([shared], files(shared)),
        projects: [shared],
        env: suiteEnv,
      })
    }
    const isolated = Object.keys(selection.projects).filter(
      p => p !== shared && ofKind(p) && files(p).length
    )
    for (const half of splitOnDatabase(isolated)) {
      const chosen = half.flatMap(files)
      steps.push({
        label: `${kind}: ${half.join(', ')}, ${chosen.length} file(s) under ${suiteDriver}`,
        cwd: WEB_DIR,
        command: vitest(half, chosen),
        projects: half,
        env: suiteEnv,
      })
    }
  }
  const total = Object.values(selection.projects).reduce((n, f) => n + f.length, 0)
  return {
    target,
    suiteDriver,
    compose: target === 'local' && DATABASE_PROJECTS.some(p => files(p).length > 0),
    banner: `test target: ${target}, --changed: ${total} web test file(s) and ${selection.packages.length} other package(s)`,
    steps,
    notes: [],
  }
}

/** The variable naming a file of test paths and globs that narrows one full run (`planListedTests`). */
export const TEST_FILES_ENV = 'TEST_FILES_FROM'

/**
 * The patterns a `TEST_FILES_FROM` file holds: one repo-relative path or glob a line (`**` any
 * depth, `*` within one segment), blank lines and `#` comments ignored.
 * @param {string} text
 */
export function parseTestList(text) {
  return String(text)
    .split('\n')
    .map(l => l.replace(/#.*$/, '').trim())
    .filter(Boolean)
}

/**
 * `TEST_FILES_FROM=<file> pnpm test` (and so `… pnpm gate`): the full run's shape over the test
 * files the list names: the other packages, then the web files it matches, each in the project
 * that collects it, the database started only when one needs it. A line that matches no
 * collected file is an error naming it, so a list that went stale fails instead of shrinking.
 * @param {Record<string, string | undefined>} env
 * @param {{ all: { file: string, project: string }[], patterns: string[], root: string }} input
 *   `all`: every file the web projects collect, repo-relative (`vitest list`)
 */
export function planListedTests(env, { all, patterns, root }) {
  if (patterns.length === 0) return { error: `${TEST_FILES_ENV} names no test file` }
  const compiled = patterns.map(p => [p, globToRegExp(p)])
  const used = new Set()
  /** @type {Record<string, string[]>} */
  const projects = {}
  for (const t of all) {
    const hit = compiled.filter(([, re]) => re.test(t.file))
    if (!hit.length) continue
    for (const [p] of hit) used.add(p)
    projects[t.project] = [...(projects[t.project] ?? []), `${root}/${t.file}`]
  }
  const unmatched = patterns.filter(p => !used.has(p))
  if (unmatched.length) {
    return {
      error: `${TEST_FILES_ENV}: no collected test file matches ${unmatched.join(', ')} (a stale line, or a package TEST_KIT_PACKAGES does not collect)`,
    }
  }
  const selected = planSelectedTests(env, { projects, packages: [] })
  if ('error' in selected) return selected
  const total = Object.values(projects).reduce((n, f) => n + f.length, 0)
  return {
    ...selected,
    banner: `${selected.banner.replace(/, --changed: .*$/, '')}, ${TEST_FILES_ENV}: ${total} web test file(s) from ${patterns.length} line(s), and the other packages`,
    steps: [
      {
        label: 'the other packages',
        cwd: '.',
        command: ['pnpm', '-r', '--filter', `!./${WEB_DIR}`, 'test'],
        env: {},
      },
      ...selected.steps,
    ],
  }
}
