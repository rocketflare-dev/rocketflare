/**
 * The package projects: every kit package's own tests (its `tests/<kind>` folders, kit-examples'
 * `tests/<example>/<kind>`), run over
 * the test kit's fixture app (`packages/kit-testkit/kit-app/`, a snapshot of the kit's own scaffold with no
 * plugin and none of an app's domains: its domains are kit-examples'), never over the checkout's app. `pnpm test` runs them in the
 * kit (`gate/internal/test-plan.mjs`, the `pkg` suite), and in an app for the packages
 * `pnpm test --kit <id>` names (`testTiers(root).fixture`).
 *
 * The projects mirror the app's (`apps/web/vitest.config.ts`): `pkg-api`, `pkg-api-isolated` and
 * `pkg-api-fixtures` over a real Postgres, split on the same markers; `pkg-config(-isolated)` and
 * `pkg-ui(-isolated)` split on `uiNeedsIsolation`; `pkg-cli`. kit-evals' tests are not here: they
 * name no app module, and `vitest-evals` binds them to the evals' own vitest (`apps/evals`,
 * `vitest.unit.config.ts`). Their setup files are
 * the fixture app's harness (`kit-app/web/tests/`), which hands the fixture to the test kit as the
 * app's `tests/test-app.ts` hands the app. There is no `@` alias: a package test reaches the fixture
 * as `@kit-app/<module>` (its `web/src`) and `@kit-app/shared/<module>` (its contracts), and the
 * boundary plugin below refuses the `@/` and `@testkit/` aliases and the app's contracts package in a package test.
 *
 * The database is this checkout's `<test db>_kit` (`applyCheckoutDatabase` with
 * `KIT_APP_DATABASE_SUFFIX`), migrated from the fixture's own migrations
 * (`packages/kit-testkit/migrations/`), so a package run never touches the app's database.
 * Run it from `packages/kit-testkit`, with `apps/web/.env.test` loaded.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runReport } from '@rocketflare/kit-tools/gate/run-report'
import { applyCheckoutDatabase, KIT_APP_DATABASE_SUFFIX } from '@rocketflare/kit-tools/gate/test-db'
import { fixtureTestDirs } from '@rocketflare/kit-tools/gate/test-tiers'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import {
  importSpecifiers,
  packageImportProblem,
  packageOfPath,
} from '@rocketflare/kit-tools/repository/source-roots'
import react from '@vitejs/plugin-react'
import { defaultClientConditions, type Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import {
  isMarkedFixtureAgents,
  isMarkedIsolated,
  apiTestFiles as listApiTestFiles,
  testFiles,
  uiNeedsIsolation,
} from './isolation.ts'
import {
  BASE_HOOK_TIMEOUT_MS,
  BASE_TEARDOWN_TIMEOUT_MS,
  BASE_TEST_TIMEOUT_MS,
  latencyFactor,
} from './latency.ts'
import { SlowestFirst } from './slowest-first.ts'

const TESTKIT = path.resolve(import.meta.dirname, '../..')
const REPO = path.resolve(TESTKIT, '../..')
const KIT_APP = path.join(TESTKIT, 'kit-app')

applyCheckoutDatabase(process.env, { suffix: KIT_APP_DATABASE_SUFFIX })
process.env.TEST_MIGRATIONS_DIR = path.join(TESTKIT, 'migrations')
process.env.TEST_SCHEMA_MODULE = path.join(KIT_APP, 'web/src/db/schema/index.ts')

const alias = [
  // The fixture app: its contracts first (the longer prefix), then its `web/src`.
  { find: /^@kit-app\/shared\/(.*)$/, replacement: `${KIT_APP}/shared/$1` },
  { find: /^@kit-app\/(.*)$/, replacement: `${KIT_APP}/web/src/$1` },
  {
    find: 'cloudflare:workers',
    replacement: path.join(
      REPO,
      kitFile('kit-platform-cloudflare/testing/internal/cloudflare-workers')
    ),
  },
]

/** What a package test may not name: the checkout's app, its contracts, and the app-hosted test kit alias. */
const APP_CONTRACTS = '@rocketflare/shared'
const isAppSpecifier = (specifier: string) =>
  specifier.startsWith('@/') ||
  specifier.startsWith('@testkit/') ||
  specifier === APP_CONTRACTS ||
  specifier.startsWith(`${APP_CONTRACTS}/`)

/**
 * Fails a package file's import, at resolution, when it names the checkout's app (`@/…`, its
 * contracts package, `@testkit/…`) or leaves its package by a relative path: a package test
 * runs over the fixture app, and only there.
 */
function fixtureBoundaryPlugin(): Plugin {
  return {
    name: 'kit:package-tests-fixture-boundary',
    enforce: 'pre',
    transform(code, id) {
      const file = id.replace(/[?#].*$/, '')
      if (id.startsWith('\0') || !/\.[cm]?[jt]sx?$/.test(file)) return null
      const rel = path.relative(REPO, file).split(path.sep).join('/')
      if (rel.startsWith('..') || rel.split('/').includes('node_modules')) return null
      if (!packageOfPath(rel)) return null
      const isTest = /^packages\/[^/]+\/tests\//.test(rel)
      const problems = importSpecifiers(code, file)
        .map(s => ({
          ...s,
          problem:
            isTest && isAppSpecifier(s.specifier)
              ? `imports '${s.specifier}': a package test runs over the test kit's fixture app, ` +
                "never the checkout's: `@kit-app/<module>` or `@kit-app/shared/<module>`"
              : s.specifier.startsWith('@kit-app/')
                ? null
                : packageImportProblem(rel, s.specifier),
        }))
        .filter(s => s.problem)
      if (problems.length === 0) return null
      throw new Error(problems.map(p => `${rel}:${p.line} ${p.problem}`).join('\n'))
    },
  }
}

const EPHEMERAL = process.env.TEST_DATABASE_EPHEMERAL === '1'
const LATENCY_FACTOR = latencyFactor(process.env)
const PROCESS_TEST_TIMEOUT = 60_000 * LATENCY_FACTOR
const MAX_WORKERS =
  Number.parseInt(process.env.TEST_MAX_WORKERS ?? '', 10) ||
  (EPHEMERAL ? 2 : Math.min(10, Math.max(3, (os.availableParallelism?.() ?? 4) - 2)))

const rel = (abs: string) => path.relative(TESTKIT, abs).split(path.sep).join('/')
const dirs = (kind: string) => fixtureTestDirs(REPO, kind)

function apiFiles(project: 'pkg-api' | 'pkg-api-isolated' | 'pkg-api-fixtures'): string[] {
  const projectOf = (source: string) =>
    isMarkedIsolated(source)
      ? 'pkg-api-isolated'
      : isMarkedFixtureAgents(source)
        ? 'pkg-api-fixtures'
        : 'pkg-api'
  return dirs('api').flatMap(dir =>
    listApiTestFiles(dir)
      .filter(f => projectOf(fs.readFileSync(path.join(dir, f), 'utf8')) === project)
      .map(f => rel(path.join(dir, f)))
  )
}

function splitFiles(kind: 'ui' | 'config', isolated: boolean): string[] {
  const pattern = kind === 'ui' ? /\.(test|spec)\.tsx?$/ : /\.(test|spec)\.ts$/
  return dirs(kind).flatMap(dir =>
    testFiles(dir, pattern)
      .filter(f => uiNeedsIsolation(fs.readFileSync(path.join(dir, f), 'utf8')) === isolated)
      .map(f => rel(path.join(dir, f)))
  )
}

const plainFiles = (kind: 'cli' | 'evals') =>
  dirs(kind).flatMap(dir => testFiles(dir, /\.(test|spec)\.ts$/).map(f => rel(path.join(dir, f))))

const HARNESS = 'kit-app/web/tests'
const TEST_APP = `${HARNESS}/test-app.ts`
const GLOBAL_SETUP = [TEST_APP, 'src/setup/setup.ts']
const API_SETUP = 'src/setup/api-setup.ts'

/** A test that writes to the console fails, in the kit's own checkout: an app has no such file. */
const CONSOLE_GUARD = [path.join(REPO, 'apps/web/tests/kit-only/console-guard.ts')].filter(f =>
  fs.existsSync(f)
)

const resolve = { alias }

const apiProject = (name: 'pkg-api' | 'pkg-api-isolated' | 'pkg-api-fixtures') => ({
  extends: true as const,
  test: {
    name,
    isolate: name === 'pkg-api-isolated',
    environment: 'node' as const,
    globalSetup: GLOBAL_SETUP,
    setupFiles: [
      ...(name === 'pkg-api-fixtures' ? [`${HARNESS}/api-fixtures-setup.ts`] : []),
      TEST_APP,
      API_SETUP,
      ...(name === 'pkg-api-isolated' ? [] : [`${HARNESS}/shared-setup.ts`]),
    ],
    include: apiFiles(name),
  },
  resolve,
})

const configProject = (name: 'pkg-config' | 'pkg-config-isolated') => ({
  extends: true as const,
  test: {
    name,
    testTimeout: PROCESS_TEST_TIMEOUT,
    hookTimeout: PROCESS_TEST_TIMEOUT,
    environment: 'node' as const,
    isolate: name === 'pkg-config-isolated',
    setupFiles: [
      TEST_APP,
      `${HARNESS}/config/setup.ts`,
      ...(name === 'pkg-config' ? [`${HARNESS}/shared-setup.ts`] : []),
    ],
    include: splitFiles('config', name === 'pkg-config-isolated'),
  },
  resolve,
})

const uiProject = (name: 'pkg-ui' | 'pkg-ui-isolated') => ({
  extends: true as const,
  plugins: [react()],
  test: {
    name,
    environment: 'jsdom' as const,
    isolate: name === 'pkg-ui-isolated',
    setupFiles: [TEST_APP, `${HARNESS}/ui/setup.ts`],
    include: splitFiles('ui', name === 'pkg-ui-isolated'),
  },
  resolve: { alias, conditions: [...defaultClientConditions] },
})

const plainProject = (name: 'pkg-cli', kind: 'cli') => ({
  extends: true as const,
  test: {
    name,
    testTimeout: PROCESS_TEST_TIMEOUT,
    hookTimeout: PROCESS_TEST_TIMEOUT,
    environment: 'node' as const,
    include: plainFiles(kind),
  },
  resolve,
})

export default defineConfig({
  root: TESTKIT,
  plugins: [fixtureBoundaryPlugin(), runReport()],
  test: {
    globals: true,
    watch: false,
    setupFiles: CONSOLE_GUARD,
    fsModuleCache: false,
    pool: 'forks',
    maxWorkers: MAX_WORKERS,
    sequence: { sequencer: SlowestFirst },
    testTimeout: BASE_TEST_TIMEOUT_MS * LATENCY_FACTOR,
    hookTimeout: BASE_HOOK_TIMEOUT_MS * LATENCY_FACTOR,
    teardownTimeout: BASE_TEARDOWN_TIMEOUT_MS * LATENCY_FACTOR,
    // A package with no tests of a kind, or an app asking for one package: an empty project passes.
    passWithNoTests: true,
    projects: [
      apiProject('pkg-api'),
      apiProject('pkg-api-isolated'),
      apiProject('pkg-api-fixtures'),
      configProject('pkg-config'),
      configProject('pkg-config-isolated'),
      uiProject('pkg-ui'),
      uiProject('pkg-ui-isolated'),
      plainProject('pkg-cli', 'cli'),
    ],
  },
})
