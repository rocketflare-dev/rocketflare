import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  isMarkedFixtureAgents,
  isMarkedIsolated,
  apiTestFiles as listApiTestFiles,
  testDirs,
  testFiles,
  uiNeedsIsolation,
} from '@rocketflare/kit-testkit/setup/isolation'
import {
  BASE_HOOK_TIMEOUT_MS,
  BASE_TEARDOWN_TIMEOUT_MS,
  BASE_TEST_TIMEOUT_MS,
  latencyFactor,
} from '@rocketflare/kit-testkit/setup/latency'
import { applyCheckoutDatabase } from '@rocketflare/kit-tools/gate/test-db'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { packageBoundaryPlugin } from '@rocketflare/kit-tools/repository/source-roots'
import react from '@vitejs/plugin-react'
import { defaultClientConditions } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * This checkout's own test database (`packages/kit-tools/src/gate/test-db.mjs`, docs/CONCEPTS.md §4): `.env.test`
 * names `rocketflare_test`, and the suite runs on `rocketflare_test_<hash of this checkout's
 * path>` in the same Postgres, so two checkouts' runs never truncate each other's tables. Set here,
 * in the main process before any fork or global setup starts, so every way of starting vitest gets
 * it; a remote target and a URL naming another database are left alone.
 */
applyCheckoutDatabase(process.env)

/** The test kit's source, where `@testkit/<entry>` resolves. */
const TESTKIT_SRC = path.resolve(import.meta.dirname, '../../packages/kit-testkit/src')

const alias = [
  { find: '@', replacement: path.resolve(import.meta.dirname, './src') },
  /**
   * The test kit: `@testkit/integration` is the harness, `@testkit/integrations` the integration helpers, `@testkit/unit` the context builders,
   * then the conformance suites, the fixtures and the setup files: its PUBLIC entries, and nothing
   * else (`@testkit/internal/…` resolves to nothing). It is registered HERE and in
   * `tsconfig.json`, and deliberately NOT in `vite.config.ts` — so a `src/` file importing it fails
   * the build instead of shipping the harness into the browser bundle.
   * `packages/kit-testkit/checks/config/testkit-alias.test.ts` pins all three halves. The name stays for plugins; it
   * names the test kit package's source (`@rocketflare/kit-testkit`).
   */
  {
    find: /^@testkit\/(integration|integrations|unit|conformance\/[\w/-]+|fixtures\/[\w-]+|setup\/[\w-]+)$/,
    replacement: `${TESTKIT_SRC}/$1`,
  },
  // Worker-only module: DurableObject / WorkflowEntrypoint base classes. Tests run under Node
  // (real Postgres, `app.request(req, env)` with the platform package's binding fakes), not
  // workerd. The stand-in is one of those fakes, found by its kit key wherever the package sits.
  {
    find: 'cloudflare:workers',
    replacement: path.resolve(
      import.meta.dirname,
      '../..',
      kitFile('kit-platform-cloudflare/testing/internal/cloudflare-workers')
    ),
  },
]

/**
 * A remote target (`pnpm test` with `TEST_DATABASE_BRANCH` set, which sets
 * TEST_DATABASE_EPHEMERAL=1): the suite in a coding sandbox against a throwaway Neon gate branch
 * over the network (packages/kit-testkit/src/internal/db-safety.ts). Fewer forks, because the local sizing below
 * assumes the compose Postgres's max_connections=300 and a small Neon compute allows ~100.
 * `TEST_MAX_WORKERS` tunes the fork count; `TEST_LATENCY_FACTOR` raises every time limit on a slow
 * machine (a coding sandbox running a test by hand — `packages/kit-testkit/src/setup/latency.ts`).
 */
const EPHEMERAL = process.env.TEST_DATABASE_EPHEMERAL === '1'

/**
 * How much slower a query is on this target than on the local Postgres, and so how much every
 * time limit scales: 1 locally under `postgres`, 4 under `neon` through the local proxy (an HTTP
 * request and a fresh backend per query, 2-3x worse again on a 2-vCPU runner), 12 on a real Neon
 * branch (real network round trips, and a compute that may cold-start). ONE factor for the test,
 * hook and teardown limits, so no test carries a budget of its own: a test that is slow only on a
 * slow link is walking to a limit query by query, and it lowers that limit (the duration cap in
 * `agent-run-stream.test.ts`, the round cap in `agent-run-workflow.test.ts`) instead. The base
 * limits (`BASE_*_TIMEOUT_MS`, 20 s a test, 30 s a hook) leave room for a busy machine; they are
 * not the tripwire for a slow test. In a full run no database test takes over 2.5 s, so one that
 * takes seconds alone is waiting on something — a cron tick over every tenant the suite made
 * (scope it: `runCron`'s `{ unit, tenants }`), a retry's sleep — and that is the thing to fix.
 * `TEST_LATENCY_FACTOR` raises it (never lowers it) for a slow machine; `packages/kit-testkit/src/setup/latency.ts`.
 */
const LATENCY_FACTOR = latencyFactor(process.env)

/**
 * `config` and `kit-only` have no database, but they drive the kit's own tooling END TO END
 * through child processes — `pnpm plugin add|upgrade`, the bootstrap, the bundle, `tsx` scripts —
 * and a child process is CPU-bound work that slows with everything else the gate runs beside it
 * (a 2 s plugin upgrade measured 6 s under the full suite; the slowest kit-only test, 12 s). Their
 * limit, for tests AND hooks, is a project setting, not a per-test number, and it still scales
 * with the factor: a hook there builds a git fixture or a TypeScript program over the whole
 * repository (up to 10.7 s under the full suite), and more beside other checkouts'
 * runs: 60 s, three times the base test limit.
 */
const PROCESS_TEST_TIMEOUT = 60_000 * LATENCY_FACTOR

// Forks are capped because each holds its own Postgres connections (test DB runs
// max_connections=300). Floor 3 = what a 2-vCPU CI runner gets; ceiling 10 measured ~10 s off
// `api-isolated` on a large machine against 6. See .claude/rules/kit/testing.md.
const MAX_WORKERS =
  Number.parseInt(process.env.TEST_MAX_WORKERS ?? '', 10) ||
  (EPHEMERAL ? 2 : Math.min(10, Math.max(3, (os.availableParallelism?.() ?? 4) - 2)))

/**
 * The kit's OWN tests (`docs/CONCEPTS.md` §13): release notes, the version chain, the release and
 * rename machinery — true of the kit repository and of nothing made from it. `packages/kit-tools/bin/rename.mjs`
 * deletes the directory when a copy is born, so the `kit-only` project exists only while it does,
 * and a copy's gate has nothing kit-only to run (a stray `--project kit-only` then matches nothing,
 * which vitest ignores).
 */
const KIT_ONLY_DIR = path.resolve(import.meta.dirname, './tests/kit-only')
/** A test that writes to the console fails, in the kit: the first setup file of every project. */
const CONSOLE_GUARD = [path.join(KIT_ONLY_DIR, 'console-guard.ts')].filter(f => fs.existsSync(f))
/** The kit's database-backed own tests: the `kit-only-api` project, while the folder exists. */
const KIT_ONLY_API_DIR = path.join(KIT_ONLY_DIR, 'api')

/**
 * A plugin keeps its tests inside its own directory — `src/plugins/<id>/tests/{api,ui,config}` —
 * so that installing or removing one moves its tests with it and never touches `tests/`; a kit
 * package's own run over the test kit's fixture app, never here
 * (`packages/kit-testkit/src/setup/pkg-vitest.config.ts`). `testDirs` lists the app's directory,
 * every plugin's, every domain's and each collected plugin package's (in an app, the ones a run
 * asks for with `pnpm test --kit`: kit-tools' `gate/test-tiers`) and the kit checks of the kind
 * (`packages/kit-testkit/checks/<kind>`, the always tier, collected in the kit and every app), the
 * same list the isolation contract test walks, because the `// @vitest-isolate` marker decides
 * which api project a file joins.
 */
function apiTestFiles(project: 'api' | 'api-isolated' | 'api-fixtures'): string[] {
  const projectOf = (source: string) =>
    isMarkedIsolated(source)
      ? 'api-isolated'
      : isMarkedFixtureAgents(source)
        ? 'api-fixtures'
        : 'api'
  return testDirs(import.meta.dirname, 'api').flatMap(dir =>
    listApiTestFiles(dir.abs)
      .filter(f => projectOf(fs.readFileSync(path.join(dir.abs, f), 'utf8')) === project)
      .map(f => `${dir.rel}/${f}`)
  )
}

/**
 * The ui and config tests, kit and plugins alike, split on `uiNeedsIsolation`: a file that mocks a
 * module or resets the registry gets its own registry (`<kind>-isolated`), every other one shares the
 * worker's, which imports the app once per worker instead of once per file.
 */
function splitTestFiles(kind: 'ui' | 'config', isolated: boolean): string[] {
  const dirs = testDirs(import.meta.dirname, kind)
  const pattern = kind === 'ui' ? /\.(test|spec)\.tsx?$/ : /\.(test|spec)\.ts$/
  return dirs.flatMap(dir =>
    testFiles(dir.abs, pattern)
      .filter(f => uiNeedsIsolation(fs.readFileSync(path.join(dir.abs, f), 'utf8')) === isolated)
      .map(f => `${dir.rel}/${f}`)
  )
}

/**
 * Last in every project's `setupFiles`: a plugin package's test runs under the kit's default role
 * matrix, an app's own under the app's (`packages/kit-testkit/src/setup/kit-roles.ts`).
 */
const KIT_ROLES_SETUP = '../../packages/kit-testkit/src/setup/kit-roles.ts'

/** The kit's own jsdom tests (`tests/kit-only/ui/`), split on `uiNeedsIsolation` as `ui` is. */
function kitOnlyUiFiles(isolated: boolean): string[] {
  const dir = path.join(KIT_ONLY_DIR, 'ui')
  return testFiles(dir, /\.(test|spec)\.tsx?$/)
    .filter(f => uiNeedsIsolation(fs.readFileSync(path.join(dir, f), 'utf8')) === isolated)
    .map(f => `tests/kit-only/ui/${f}`)
}

const uiProject = (name: 'ui' | 'ui-isolated' | 'kit-only-ui' | 'kit-only-ui-isolated') => ({
  extends: true as const,
  // A file in a workspace package may not reach the app (`@/…`, `@testkit/…`, or a relative
  // path out of its package): refused at resolution, as its own typecheck refuses it. A package's
  // tests may name the app (`@/…`), which is their host, and nothing else of it.
  plugins: [packageBoundaryPlugin(path.resolve(import.meta.dirname, '../..')), react()],
  test: {
    name,
    environment: 'jsdom' as const,
    isolate: name.endsWith('-isolated'),
    setupFiles: ['./tests/test-app.ts', './tests/ui/setup.ts', KIT_ROLES_SETUP],
    include: name.startsWith('kit-only')
      ? kitOnlyUiFiles(name.endsWith('-isolated'))
      : splitTestFiles('ui', name.endsWith('-isolated')),
  },
  // Without the browser's conditions `react-router` loads as CJS here and an ESM importer such
  // as `react-router-dom` gets a second copy, so the two halves share no router context.
  resolve: { alias, conditions: [...defaultClientConditions] },
})

const configProject = (name: 'config' | 'config-isolated') => ({
  extends: true as const,
  test: {
    name,
    testTimeout: PROCESS_TEST_TIMEOUT,
    hookTimeout: PROCESS_TEST_TIMEOUT,
    environment: 'node' as const,
    isolate: name === 'config-isolated',
    setupFiles: [
      './tests/test-app.ts',
      './tests/config/setup.ts',
      ...(name === 'config' ? ['./tests/shared-setup.ts'] : []),
      KIT_ROLES_SETUP,
    ],
    include: splitTestFiles('config', name === 'config-isolated'),
  },
  resolve: { alias },
})

export default defineConfig({
  test: {
    globals: true,
    watch: false,
    setupFiles: CONSOLE_GUARD,
    // Vitest 5 keeps transforms in `node_modules/.vitest-cache` keyed by file and content, but
    // replays the URL the first writer used. `vitest list --changed` (`pnpm test|gate --changed`)
    // writes setup and test files under their absolute path; a later run asks for the root-relative
    // URL, misses the module when it invalidates it, and so evaluates each setup file once per
    // worker instead of once per file. In a shared-registry project every file after the first
    // then runs without the setup's hooks (RTL cleanup, unstubbing, the role matrix): renders pile
    // up across files. The cache saves about a second a project; correctness wins.
    fsModuleCache: false,
    pool: 'forks',
    maxWorkers: MAX_WORKERS,
    testTimeout: BASE_TEST_TIMEOUT_MS * LATENCY_FACTOR,
    hookTimeout: BASE_HOOK_TIMEOUT_MS * LATENCY_FACTOR,
    teardownTimeout: BASE_TEARDOWN_TIMEOUT_MS * LATENCY_FACTOR,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary', 'lcov'],
      include: [
        'src/api/**/*.ts',
        'src/shared/**/*.ts',
        'src/permissions/**/*.ts',
        'src/db/**/*.ts',
      ],
      exclude: ['src/ui/**', '**/*.test.ts', '**/types.ts', '**/schema/**'],
      clean: true,
      reportsDirectory: './coverage',
    },
    projects: [
      {
        // Shared module registry.
        extends: true,
        test: {
          name: 'api',
          isolate: false,
          environment: 'node',
          globalSetup: ['./tests/test-app.ts', '../../packages/kit-testkit/src/setup/setup.ts'],
          setupFiles: [
            './tests/test-app.ts',
            '../../packages/kit-testkit/src/setup/api-setup.ts',
            './tests/shared-setup.ts',
            KIT_ROLES_SETUP,
          ],
          include: apiTestFiles('api'),
        },
        resolve: { alias },
      },
      {
        // Files marked `// @vitest-isolate`, on vitest's default isolation.
        extends: true,
        test: {
          name: 'api-isolated',
          environment: 'node',
          globalSetup: ['./tests/test-app.ts', '../../packages/kit-testkit/src/setup/setup.ts'],
          setupFiles: [
            './tests/test-app.ts',
            '../../packages/kit-testkit/src/setup/api-setup.ts',
            KIT_ROLES_SETUP,
          ],
          include: apiTestFiles('api-isolated'),
        },
        resolve: { alias },
      },
      {
        // Files marked `// @vitest-fixture-agents`: a shared registry, like `api`, in which the
        // fixture agents are installed once per worker before the app is first imported.
        extends: true,
        test: {
          name: 'api-fixtures',
          isolate: false,
          environment: 'node',
          globalSetup: ['./tests/test-app.ts', '../../packages/kit-testkit/src/setup/setup.ts'],
          setupFiles: [
            './tests/api-fixtures-setup.ts',
            './tests/test-app.ts',
            '../../packages/kit-testkit/src/setup/api-setup.ts',
            './tests/shared-setup.ts',
            KIT_ROLES_SETUP,
          ],
          include: apiTestFiles('api-fixtures'),
        },
        resolve: { alias },
      },
      {
        // D35: the driver seam's conformance suite, a kit check (the always tier:
        // `packages/kit-testkit/checks/driver`), against a real database under whichever driver
        // the environment selects. An app's own `tests/driver/` joins it.
        extends: true,
        test: {
          name: 'driver',
          environment: 'node',
          globalSetup: ['./tests/test-app.ts', '../../packages/kit-testkit/src/setup/setup.ts'],
          setupFiles: ['./tests/test-app.ts', '../../packages/kit-testkit/src/setup/api-setup.ts'],
          include: testDirs(import.meta.dirname, 'driver').flatMap(dir =>
            testFiles(dir.abs, /\.(test|spec)\.ts$/).map(f => `${dir.rel}/${f}`)
          ),
        },
        resolve: { alias },
      },
      // No database: config schema, wrangler parity, pure helpers, and every installed plugin's own.
      configProject('config'),
      configProject('config-isolated'),
      ...(fs.existsSync(KIT_ONLY_DIR)
        ? [
            {
              // No database, like `config` — but only in the kit.
              extends: true as const,
              test: {
                name: 'kit-only',
                testTimeout: PROCESS_TEST_TIMEOUT,
                hookTimeout: PROCESS_TEST_TIMEOUT,
                environment: 'node',
                setupFiles: ['./tests/test-app.ts', './tests/kit-only/setup.ts'],
                include: ['tests/kit-only/**/*.{test,spec}.ts'],
                // The kit's own jsdom tests and its database-backed ones: the `kit-only-ui`,
                // `kit-only-ui-isolated` and `kit-only-api` projects below.
                exclude: ['tests/kit-only/ui/**', 'tests/kit-only/api/**'],
              },
              resolve: { alias },
            },
            uiProject('kit-only-ui'),
            uiProject('kit-only-ui-isolated'),
            ...(fs.existsSync(KIT_ONLY_API_DIR)
              ? [
                  {
                    // The kit's tests of its own routes and schema assembly, over the test
                    // database: set up as `api` (a shared registry), but only in the kit.
                    extends: true as const,
                    test: {
                      name: 'kit-only-api',
                      isolate: false,
                      environment: 'node',
                      globalSetup: [
                        './tests/test-app.ts',
                        '../../packages/kit-testkit/src/setup/setup.ts',
                      ],
                      setupFiles: [
                        './tests/test-app.ts',
                        '../../packages/kit-testkit/src/setup/api-setup.ts',
                        './tests/shared-setup.ts',
                        KIT_ROLES_SETUP,
                      ],
                      include: ['tests/kit-only/api/**/*.{test,spec}.ts'],
                    },
                    resolve: { alias },
                  },
                ]
              : []),
          ]
        : []),
      uiProject('ui'),
      uiProject('ui-isolated'),
    ],
  },
})
