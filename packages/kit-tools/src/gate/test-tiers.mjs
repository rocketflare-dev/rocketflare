/**
 * Which kit packages' tests this repository runs (docs/CONCEPTS.md §13.6, "The gate in an app").
 *
 * A kit package (`packages/kit-*`, and an installed plugin's `packages/plugin-*`) keeps its tests
 * in `packages/<id>/tests/<kind>/`. A kit package's run in the package projects over the test
 * kit's fixture app (`fixture`, below); a plugin package's in the app's own vitest projects
 * (`collected`). Which packages:
 *
 * - in the kit repository (`.rocketflare.json` `app` is null), every package;
 * - in an app, none by default, an edited one included: a package's tests prove the kit's code
 *   over the kit's app, and ran when the kit released them. An edit the app makes (`kit:verify`
 *   lists the package: a file edited, added or removed, a Markdown file aside) is said on
 *   every run with the command that runs its tests, never collected by the gate. The app's gate
 *   runs its own tests and the kit checks (the always tier, below);
 * - `pnpm test --kit <id>[,<id>…]|all` (or `TEST_KIT_PACKAGES`, the same switch) adds packages for
 *   one run: a person or an agent checking an edited package, and `/rf-upgrade` after an upgrade
 *   merged a release into one. Each failure is judged (the intended change, or a bug), never a
 *   gate failure;
 * - a plugin package the app wrote itself (`classifyPluginFolders`' `appOwned`: no release
 *   manifest, or a converted one `.rocketflare.json` records as the app's) is not
 *   in the tiers: it is the app's code, so Biome lints it, and its tests are the app's own: always
 *   collected and typechecked (`own`), like a domain's.
 *
 * This file is the one answer. The web projects collect through `testDirs` (the test kit's
 * `setup/isolation`), the cli and eval apps' vitest configs through `packageTestDirs`, and
 * `pnpm test` and `pnpm gate` print `tiersLine`. Static JSON cannot ask, so two kinds of file hold
 * a written form of what kind of repository this is: the three tsconfig `include`s (the kit
 * typechecks every package's tests, an app none) and Biome's `files.includes` (an app lints no kit
 * or installed plugin package). `writtenFormEdits` derives both from the repository and its
 * packages, never from the variable; the app's `packages/kit-testkit/checks/config/test-tiers.test.ts`
 * holds them equal, and `node packages/kit-tools/bin/test-tiers.mjs --write` rewrites them (the
 * rename and `plugin add` run it).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkSeverity, isKitRepository } from '../repository/kit-repository.mjs'
import { PACKAGE_KINDS } from '../repository/source-roots.mjs'
import {
  classifyPluginFolders,
  packageKindOf,
  SEALED_PACKAGE_RE,
  sealedPackageFolders,
} from '../upgrade/release-manifest.mjs'
import { editedPackageIds, verifyTree } from '../upgrade/verify-lib.mjs'

/**
 * The kit packages whose tests run over the test kit's fixture app
 * (`packages/kit-testkit/kit-app/`, a snapshot of the kit's own scaffold) in the
 * package projects (`packages/kit-testkit/src/setup/pkg-vitest.config.ts`), never over the
 * checkout's app: every kit package but kit-evals, whose tests name no app module and run in the
 * evals' own unit project.
 */
export const FIXTURE_APP_PACKAGES = Object.freeze([
  'kit-agents',
  'kit-ai',
  'kit-cli',
  'kit-contracts',
  'kit-core',
  'kit-examples',
  'kit-integrations',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-sdk',
  'kit-testkit',
  'kit-tools',
  'kit-ui',
])

/**
 * The packages whose tests sit one folder deeper, `tests/<example>/<kind>`, mirroring an app
 * domain's `apps/web/tests/<id>/<kind>`: kit-examples, whose examples are copied into an app as
 * they are laid out (`plugins/examples-copy.mjs`).
 */
export const NESTED_TEST_PACKAGES = Object.freeze(['kit-examples'])

/**
 * The folders of one kind of test package `id` holds, relative to its folder: `tests/<kind>`, or
 * for a nested package each `tests/<example>/<kind>` that exists (sorted).
 * @param {string} root
 * @param {string} id
 * @param {string} kind
 * @returns {string[]}
 */
export function packageKindDirs(root, id, kind) {
  const pkg = path.join(path.resolve(root), 'packages', id)
  if (!NESTED_TEST_PACKAGES.includes(id)) {
    return existsSync(path.join(pkg, 'tests', kind)) ? [`tests/${kind}`] : []
  }
  const tests = path.join(pkg, 'tests')
  if (!existsSync(tests)) return []
  return readdirSync(tests, { withFileTypes: true })
    .filter(e => e.isDirectory() && existsSync(path.join(tests, e.name, kind)))
    .map(e => `tests/${e.name}/${kind}`)
    .sort()
}

/**
 * The folders of `kind` tests a nested package keeps beside its source, relative to its folder:
 * for `cli`, each `src/<example>/cli` that exists. A CLI half's test sits beside its command, as
 * it does once copied (`apps/cli/src/<id>/`, which the CLI's own vitest collects), so the copy
 * moves it with the code; the package projects collect it from there.
 * @param {string} root
 * @param {string} id
 * @param {string} kind
 * @returns {string[]}
 */
function sourceKindDirs(root, id, kind) {
  if (!NESTED_TEST_PACKAGES.includes(id) || kind !== 'cli') return []
  const src = path.join(path.resolve(root), 'packages', id, 'src')
  if (!existsSync(src)) return []
  return readdirSync(src, { withFileTypes: true })
    .filter(e => e.isDirectory() && existsSync(path.join(src, e.name, kind)))
    .map(e => `src/${e.name}/${kind}`)
    .sort()
}

/** Whether `id`'s tests run over the fixture app rather than the checkout's app. */
export const runsOverFixtureApp = id => FIXTURE_APP_PACKAGES.includes(id)

/** The variable that adds kit packages' tests to one run: a comma list of ids, or `all`. */
export const KIT_TESTS_ENV = 'TEST_KIT_PACKAGES'

/** `pnpm test`'s flag for the same: `--kit <id>[,<id>…]|all` sets `KIT_TESTS_ENV` for the run. */
export const KIT_TESTS_FLAG = '--kit'

/** The command that runs packages' own tests over this app: `pnpm test --kit <ids>`. */
export const kitTestsCommand = ids =>
  `pnpm test ${KIT_TESTS_FLAG} ${Array.isArray(ids) ? ids.join(',') : ids}`

/**
 * `pnpm test`'s arguments with `--kit <ids>` / `--kit=<ids>` taken out, and its value (null when
 * absent). A `--kit` with no value is an error, so a run never collects less than was asked.
 * @param {readonly string[]} argv
 * @returns {{ argv: string[], kit: string | null } | { error: string }}
 */
export function takeKitFlag(argv) {
  const rest = []
  let kit = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === KIT_TESTS_FLAG) {
      const value = argv[i + 1]
      if (value == null || value.startsWith('-')) {
        return { error: `${KIT_TESTS_FLAG} takes a package folder, a comma list of them, or all` }
      }
      kit = kit ? `${kit},${value}` : value
      i++
    } else if (a.startsWith(`${KIT_TESTS_FLAG}=`)) {
      const value = a.slice(KIT_TESTS_FLAG.length + 1)
      if (!value) {
        return { error: `${KIT_TESTS_FLAG} takes a package folder, a comma list of them, or all` }
      }
      kit = kit ? `${kit},${value}` : value
    } else rest.push(a)
  }
  return { argv: rest, kit }
}

/**
 * What `--kit <ids>` asks for in this checkout. A name that is no package is an error. Only plugin
 * folders: their tests and nothing else (`only`), since a plugin's run with the web projects of any run,
 * and one with none is an error. `kit` is what `KIT_TESTS_ENV` takes: the app's own plugins are collected
 * without it.
 * @param {string} root
 * @param {string} value
 * @param {Pick<TestTiers, 'packages' | 'own'>} tiers
 * @returns {{ kit: string | null, only: string[] } | { error: string }}
 */
export function kitRequest(root, value, { packages, own }) {
  let ids
  try {
    ids = sealedOverride(value, [...packages, ...own], KIT_TESTS_FLAG)
  } catch (error) {
    return { error: error.message }
  }
  const all = value.split(',').some(id => id.trim() === 'all')
  const kit = ids.filter(id => !own.includes(id)).join(',') || null
  if (all || ids.length === 0 || ids.some(id => packageKindOf(id) === 'kit'))
    return { kit, only: [] }
  const only = ids.map(id => `packages/${id}/tests`)
  const none = only.filter(dir => !existsSync(path.join(root, dir)))
  if (none.length > 0) return { error: `${none.join(' and ')} does not exist: no tests to run` }
  return { kit, only }
}

const MANIFEST_FILE = '.rocketflare.json'

/**
 * The programs that typecheck package tests, and the test kinds each holds. Every package test is
 * in exactly one: a package that runs over the fixture app (`FIXTURE_APP_PACKAGES`) in the fixture
 * app's program (`over: 'fixture'`), under the fixture's type registry, never the app's, so no
 * choice an app makes (its units, roles, prompts, bindings, removed examples) reaches them; any
 * other package's `api`, `ui` and `config` in the web app's, its `cli` in the cli's (`over: 'app'`);
 * `evals` in the eval app's. The fixture app's program always holds the fixture itself, in the kit
 * and in every app. A config that does not exist (an app without a cli) is skipped.
 */
export const TYPECHECK_PROGRAMS = Object.freeze([
  Object.freeze({
    config: 'apps/web/tsconfig.json',
    kinds: Object.freeze(['api', 'ui', 'config']),
    over: 'app',
    // The kit checks (`ALWAYS_PACKAGE`'s `checks/`) run in the web projects, in the kit and in
    // every app, so this program typechecks them everywhere.
    always: true,
  }),
  Object.freeze({
    config: 'apps/web/tsconfig.kit-app.json',
    kinds: Object.freeze(['api', 'ui', 'config', 'cli']),
    over: 'fixture',
  }),
  Object.freeze({ config: 'apps/cli/tsconfig.json', kinds: Object.freeze(['cli']), over: 'app' }),
  Object.freeze({ config: 'apps/evals/tsconfig.json', kinds: Object.freeze(['evals']) }),
])

export const BIOME_CONFIG = 'biome.json'

/** The kit packages in `root`, sorted: every `packages/kit-*` folder (no plugin package). */
export function kitPackages(root) {
  const dir = path.join(root, 'packages')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && packageKindOf(e.name) === 'kit')
    .map(e => e.name)
    .sort()
}

/**
 * The sealed packages whose tests the tiers sort, sorted: in the kit repository every package
 * folder; in an app the kit packages and the installed plugin packages (`classifyPluginFolders`),
 * never the app's own plugins, plus `extra` (the upgrader asks over a release tree, which holds
 * none of the app's plugins).
 * @param {string} root
 * @param {{ kit: boolean, extra?: readonly string[] }} options
 */
export function tieredPackages(root, { kit, extra = [] }) {
  const folders = sealedPackageFolders(root)
  const plugins = kit ? null : classifyPluginFolders(root)
  const ids = folders.filter(
    id =>
      kit ||
      packageKindOf(id) === 'kit' ||
      plugins?.sealed.includes(id) ||
      plugins?.kit.includes(id)
  )
  return [...new Set([...ids, ...extra.filter(id => SEALED_PACKAGE_RE.test(id))])].sort()
}

/**
 * The packages `TEST_KIT_PACKAGES` adds: none when unset or empty, every one for `all`. Throws on
 * an id that is not a package, so a typo never runs fewer tests than asked for.
 * @param {string | undefined} value
 * @param {string[]} packages
 * @param {string} [name] the variable the value came from, named in the error
 */
export function sealedOverride(value, packages, name = KIT_TESTS_ENV) {
  const raw = String(value ?? '').trim()
  if (!raw) return []
  if (raw === 'all') return [...packages]
  const ids = raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  if (ids.includes('all')) return [...packages]
  const unknown = ids.filter(id => !packages.includes(id))
  if (unknown.length) {
    throw new Error(
      `${name}: no package ${unknown.join(', ')} (one of ${packages.join(', ')}, or all)`
    )
  }
  return packages.filter(id => ids.includes(id))
}

/**
 * The app's own plugin packages in an app, sorted: `classifyPluginFolders`' `appOwned`, plus
 * `extra` (ids not yet on disk).
 * @param {string} root
 * @param {readonly string[]} extra
 */
function ownPluginPackages(root, extra) {
  const found = classifyPluginFolders(root).appOwned
  return [...new Set([...found, ...extra.filter(id => SEALED_PACKAGE_RE.test(id))])].sort()
}

/** `.rocketflare.json` in `root`, parsed, or null when there is none. */
export function readManifestFile(root) {
  const file = path.join(root, MANIFEST_FILE)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8'))
}

/**
 * @typedef {{
 *   repository: 'kit' | 'app',
 *   packages: string[],
 *   own: string[],
 *   forced: string[],
 *   edited: string[],
 *   collected: string[],
 *   fixture: string[],
 *   skipped: string[],
 *   variable: string | null,
 *   always: AlwaysDir[],
 *   platform: string | null,
 *   alwaysEdited: string[],
 * }} TestTiers
 *   `packages` every kit package and installed plugin package; `own` the app's own plugin
 *   packages (none in the kit, where every package is in `packages`); `forced` those the variable
 *   added; `edited` those `kit:verify` lists an edit to (said, never collected for it);
 *   `collected` whose tests the app's projects collect (the asked for, and the app's own always);
 *   `fixture` whose tests the package projects collect, over the test kit's fixture app
 *   ({@link FIXTURE_APP_PACKAGES}: every listed package in the kit, the asked for in an app); `skipped` not
 *   collected; `variable` the name the request was read from, null for none; `always` the kit
 *   checks' folders every run collects, in the kit and in every app (never `TEST_KIT_PACKAGES`'s
 *   business); `platform` the platform factory `src/kit.ts` calls when it is not the kit's
 *   Cloudflare one, else null; `alwaysEdited` the files of a
 *   check's code `kit:verify` lists an edit to (an app only: a warning on every run, never a failure)
 */

/**
 * The answer for `root`.
 * @param {string} root the repository root
 * @param {{ env?: Record<string, string | undefined>, manifest?: unknown,
 *   plugins?: readonly string[], own?: readonly string[], edits?: boolean }} [options] `manifest` stands in for the
 *   file (the rename asks as the app it is about to become); `plugins` adds installed plugin
 *   packages a release tree lacks; `own` adds the app's own plugin packages not yet on disk (`plugin
 *   convert` asks before it writes one). The app's edits are read only from a manifest on disk.
 *   `edits: false` skips reading them (`edited` and `alwaysEdited` come back empty): what a run
 *   collects never depends on them, and the read hashes every package file, so a caller that only
 *   collects (`testDirs`, evaluated once per vitest project) leaves it out.
 * @returns {TestTiers}
 */
export function testTiers(root, options = {}) {
  const env = options.env ?? process.env
  const manifest =
    options.manifest !== undefined ? options.manifest : readManifestFile(path.resolve(root))
  const kit = isKitRepository(manifest)
  const packages = tieredPackages(path.resolve(root), {
    kit,
    extra: options.plugins ?? [],
  })
  const named = platformOf(path.resolve(root))
  const platform = named && named !== KIT_PLATFORM ? named : null
  const always = alwaysTier(platform)
  // The kit always has its manifest; a checkout without one is read as an app.
  if (kit) {
    return {
      repository: 'kit',
      packages,
      own: [],
      forced: [],
      edited: [],
      collected: packages.filter(id => !runsOverFixtureApp(id)),
      fixture: packages.filter(runsOverFixtureApp),
      skipped: [],
      variable: null,
      always,
      platform,
      alwaysEdited: [],
    }
  }
  const forced = sealedOverride(env[KIT_TESTS_ENV], packages, KIT_TESTS_ENV)
  const own = ownPluginPackages(path.resolve(root), options.own ?? [])
  const report =
    options.manifest === undefined && options.edits !== false
      ? verifyTree(path.resolve(root))
      : null
  const edited = report ? editedPackageIds(report).filter(id => packages.includes(id)) : []
  // An edited package's tests are not collected (CONCEPTS §13.6): they are asked for.
  const collected = [...new Set([...forced.filter(id => !runsOverFixtureApp(id)), ...own])].sort()
  const fixture = forced.filter(runsOverFixtureApp)
  return {
    repository: 'app',
    packages,
    own,
    forced,
    edited,
    collected,
    fixture,
    skipped: packages.filter(id => !collected.includes(id) && !fixture.includes(id)),
    variable: forced.length > 0 ? KIT_TESTS_ENV : null,
    always,
    platform,
    alwaysEdited: report ? checkCodeEdits(report) : [],
  }
}

// ---------------------------------------------------------------- the always tier

/**
 * The package whose `checks/<kind>/` folders hold the kit checks: the harm checks that run in the
 * kit AND in every app, collected with no file of the app's (`docs/CONCEPTS.md` §13.6, "The always
 * tier"). A check file is thin: it calls a suite or a scanner and reads the app only through the
 * test kit (`testApp()`, `composedUnits()`, `kitChecks()`).
 */
export const ALWAYS_PACKAGE = 'kit-testkit'

/** The kinds of kit check, each joining the web projects of the same name. */
export const ALWAYS_KINDS = Object.freeze(['api', 'config', 'driver'])

/**
 * Where a check's code lives, so an app's edit to it is said on every run: the check files, the
 * suites they call, the scanners.
 */
const CHECK_CODE = Object.freeze([
  `packages/${ALWAYS_PACKAGE}/checks/`,
  `packages/${ALWAYS_PACKAGE}/src/conformance/`,
  'packages/kit-tools/src/checks/',
])

/** The platform the kit's own `src/kit.ts` builds, whose suites are the kit's (kit-only). */
export const KIT_PLATFORM = 'cloudflarePlatform'

/**
 * @typedef {{ kind: string, dir: string }} AlwaysDir `dir` repo-relative; `kind` the web projects
 *   that collect it
 */

/** @returns {AlwaysDir[]} */
function alwaysTier(platform) {
  const dir = kind => `packages/${ALWAYS_PACKAGE}/checks/${kind}`
  return [
    ...ALWAYS_KINDS.map(kind => ({ kind, dir: dir(kind) })),
    // The platform conformance suites are the kit's proof of its own platform (kit-only), and an
    // app's only when it builds another: then they run over the app's (`TestApp.platform`).
    ...(platform ? [{ kind: 'config', dir: dir('platform') }] : []),
  ]
}

/**
 * The platform factory `apps/web/src/kit.ts` calls (`cloudflarePlatform`, or another runtime's
 * `<name>Platform(`), or null when the file is missing or names none.
 * @param {string} root
 */
export function platformOf(root) {
  const file = path.join(root, 'apps/web/src/kit.ts')
  if (!existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
  return /\b([a-z][A-Za-z0-9]*Platform)\s*\(/.exec(text)?.[1] ?? null
}

/**
 * The always-tier folders of one kind that exist, absolute, in tier order. Appended by `testDirs`
 * after the app's and the collected packages' folders, so the isolation contract walks them too.
 * @param {string} root
 * @param {string} kind
 * @param {TestTiers} [tiers]
 */
export function alwaysDirs(root, kind, tiers = testTiers(root)) {
  return (tiers.always ?? [])
    .filter(a => a.kind === kind)
    .map(a => path.join(path.resolve(root), a.dir))
    .filter(dir => existsSync(dir))
}

/** The edited, added or removed files of a check's code in a `kit:verify` report. */
function checkCodeEdits(report) {
  return (report.packages ?? [])
    .flatMap(p => p.differences ?? [])
    .map(d => d.path)
    .filter(file => CHECK_CODE.some(prefix => file.startsWith(prefix)))
    .sort()
}

/** The test files under `dir`, recursively. */
function countTests(dir) {
  if (!existsSync(dir)) return 0
  let n = 0
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += countTests(path.join(dir, e.name))
    else if (/\.(test|spec)\.tsx?$/.test(e.name)) n++
  }
  return n
}

/** The app's inputs to the kit checks, repo-relative. */
export const KIT_CHECKS_FILE = 'apps/web/src/kit-checks.ts'

/**
 * The entries of each key of the app's `kit-checks.ts`, for the printed line: null when the file
 * is missing, `{ error }` when Node cannot load it. Loaded as Node loads TypeScript (the file and
 * `defineKitChecks` import nothing else).
 * @param {string} root
 * @returns {Promise<Record<string, number> | { error: string } | null>}
 */
export async function kitChecksInputs(root) {
  const file = path.join(path.resolve(root), KIT_CHECKS_FILE)
  if (!existsSync(file)) return null
  try {
    const checks = (await import(pathToFileURL(file).href)).default ?? {}
    return Object.fromEntries(
      Object.entries(checks).map(([key, entries]) => [
        key,
        entries && typeof entries === 'object' ? Object.keys(entries).length : 1,
      ])
    )
  } catch (err) {
    return { error: String(err?.message ?? err).split('\n')[0] }
  }
}

/**
 * The lines `pnpm test`, `pnpm gate` and `pnpm gate --list` print about the kit checks: what the
 * always tier collects and the app inputs it reads, then one warning per edited file of a check's
 * code.
 * @param {TestTiers} tiers
 * @param {{ root: string, inputs: Record<string, number> | { error: string } | null }} options
 */
export function alwaysLines(tiers, { root, inputs }) {
  const counts = (tiers.always ?? []).map(a => {
    const name = a.dir.split('/').pop()
    const why = name === 'platform' ? `: src/kit.ts names ${tiers.platform}` : ''
    return `${name} ${countTests(path.join(path.resolve(root), a.dir))}${why}`
  })
  const where = `packages/${ALWAYS_PACKAGE}/checks: ${counts.join(', ')}`
  const kit = tiers.repository === 'kit' ? ", over the kit's app" : ''
  const read =
    inputs == null
      ? `app inputs: no ${KIT_CHECKS_FILE}`
      : 'error' in inputs
        ? `app inputs ${KIT_CHECKS_FILE} unreadable (${inputs.error})`
        : `app inputs ${KIT_CHECKS_FILE} (${
            Object.keys(inputs).length
              ? Object.entries(inputs)
                  .map(([k, n]) => `${k} ${n}`)
                  .join(', ')
              : 'none'
          })`
  return [
    `kit checks: always (${where})${kit}; ${read}`,
    ...(tiers.alwaysEdited ?? []).map(
      file => `⚠ kit checks: ${file} edited by the app (kit:verify) — its verdict is the app's`
    ),
  ]
}

/**
 * The always tier as `pnpm gate --list --json` gives it (`gateKitChecksSchema` in kit-contracts'
 * `internal/gate`).
 * @param {Pick<TestTiers, 'repository' | 'always' | 'platform' | 'alwaysEdited'>} tiers
 * @param {{ root: string, inputs: Record<string, number> | { error: string } | null,
 *   seam: { drivers: string[], severity: 'fail' | 'warn' } }} options
 */
export function kitChecksSummary(tiers, { root, inputs, seam }) {
  return {
    dirs: (tiers.always ?? []).map(a => a.dir),
    files: (tiers.always ?? []).reduce(
      (n, a) => n + countTests(path.join(path.resolve(root), a.dir)),
      0
    ),
    inputs,
    edited: tiers.alwaysEdited ?? [],
    drivers: seam.drivers,
    driverSeam: seam.severity,
    lines: alwaysLines(tiers, { root, inputs }),
  }
}

// ---------------------------------------------------------------- the driver seam

/** The deployments' configs, whose `DATABASE_DRIVER` is the driver each runs. */
const DEPLOY_CONFIGS = Object.freeze(['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'])

/** A toml's `DATABASE_DRIVER` (an uncommented assignment), or `postgres` when it sets none. */
function tomlDriver(text) {
  return /^\s*DATABASE_DRIVER\s*=\s*"([^"]*)"/m.exec(text)?.[1] || 'postgres'
}

/**
 * The drivers this app runs, and so whether the driver seam is harm here. The drivers are each
 * deployment's (`DATABASE_DRIVER` in each toml, missing = postgres) and its tests' (the suite
 * driver: `GATE_SUITE_DRIVER`, or postgres; neon on a remote branch). Two drivers: a hole in the
 * seam passes the tests and fails a deployment, so the seam FAILS, and `pnpm test` runs the driver
 * project under both. One: nothing the app runs can meet a hole, so the second pass is skipped with
 * a warning (`checkSeverity('kit-choice')`: in the kit it fails, and runs, all the same).
 * @param {string} root
 * @param {Record<string, string | undefined>} env
 */
export function driverSeam(root, env = process.env) {
  const deployed = DEPLOY_CONFIGS.filter(file => existsSync(path.join(root, file))).map(file => ({
    file,
    driver: tomlDriver(readFileSync(path.join(root, file), 'utf8')),
  }))
  // The suite driver as `internal/test-plan.mjs`'s `resolveTarget` decides it (a remote branch is
  // neon), read here without importing the plan: the rename and the replant load this file alone.
  const suite = env.TEST_DATABASE_BRANCH ? 'neon' : env.GATE_SUITE_DRIVER || 'postgres'
  const drivers = [...new Set([...deployed.map(d => d.driver), suite])].sort()
  return {
    drivers,
    deployed,
    suite,
    severity: drivers.length > 1 ? 'fail' : checkSeverity('kit-choice', root),
  }
}

/**
 * The one line `pnpm test`, `pnpm gate` and `pnpm gate --list` print about package tests.
 * @param {TestTiers} tiers
 */
export function tiersLine(tiers) {
  if (tiers.repository === 'kit') {
    return `package tests: every package's (${tiers.packages.length}), the kit repository`
  }
  const how = `${kitTestsCommand('<id>[,<id>…]|all')} runs a package's`
  // The app's own plugin packages are collected by every run: said first, as collected, so the
  // line never reads as if they were among the packages left out.
  const own = tiers.own?.length ? tiers.own.join(', ') : null
  // An edited package is not collected: said, with the command that runs its tests.
  const edited = (tiers.edited ?? []).filter(id => !tiers.forced.includes(id))
  const editedNote = edited.length
    ? `; ${edited.join(', ')} edited by the app (kit:verify), not collected: \`${kitTestsCommand(edited)}\` runs ${edited.length === 1 ? 'its' : 'their'} tests over this app`
    : ''
  if (tiers.forced.length === 0) {
    const kit = `the ${tiers.skipped.length} kit packages' tests ran in the kit's release; ${how}`
    return own
      ? `package tests: the app's own collected (${own}); not collected — ${kit}${editedNote}`
      : `package tests: not collected — ${kit}${editedNote}`
  }
  const rest = tiers.skipped.length
    ? `; the ${tiers.skipped.length} other packages' are not (${how})`
    : ''
  const also = own ? `, and the app's own (${own})` : ''
  // A kit package's tests run over the test kit's fixture app, never this app's composition.
  const overFixture = tiers.fixture ?? []
  const where =
    overFixture.length === 0
      ? 'over this app'
      : overFixture.length === tiers.forced.length
        ? "over the test kit's fixture app"
        : `over this app (${overFixture.join(', ')} over the test kit's fixture app)`
  return `package tests: ${tiers.forced.join(', ')} collected (${KIT_TESTS_FLAG} / ${KIT_TESTS_ENV})${also}, ${where}${rest}${editedNote}`
}

/**
 * The folders of one kind of test the run collects: `packages/<id>/tests/<kind>` for each collected
 * package that has one, absolute, in package order.
 * @param {string} root
 * @param {string} kind `api`, `ui`, `config`, `cli`, `evals`
 * @param {TestTiers} [tiers]
 */
export function packageTestDirs(root, kind, tiers = testTiers(root)) {
  return tiers.collected.flatMap(id =>
    packageKindDirs(root, id, kind).map(dir => path.join(path.resolve(root), 'packages', id, dir))
  )
}

/**
 * The folders of one kind of test the package projects collect, over the test kit's fixture app:
 * `packages/<id>/tests/<kind>` (`packageKindDirs`) for each of `tiers.fixture` that has one, and a
 * nested package's tests beside its source (`sourceKindDirs`), absolute, in package order.
 * @param {string} root
 * @param {string} kind `api`, `ui`, `config`, `cli`, `evals`
 * @param {TestTiers} [tiers]
 */
export function fixtureTestDirs(root, kind, tiers = testTiers(root)) {
  return (tiers.fixture ?? []).flatMap(id =>
    [...packageKindDirs(root, id, kind), ...sourceKindDirs(root, id, kind)].map(dir =>
      path.join(path.resolve(root), 'packages', id, dir)
    )
  )
}

// ---------------------------------------------------------------- the written forms

const KIND_PREFIXES = Object.values(PACKAGE_KINDS).join('|')

/** A tsconfig `include` entry this file writes: anything under a sealed package's `tests/` or `checks/`. */
const TEST_INCLUDE = new RegExp(`^(?:\\.\\./)*packages/(?:${KIND_PREFIXES})[^/]+/(?:tests|checks)/`)

/** A Biome `files.includes` entry this file writes: one whole sealed package left out. */
const BIOME_SKIP = new RegExp(`^!packages/(?:${KIND_PREFIXES})[a-z0-9-]+$`)

/**
 * The packages whose tests the written forms name: every one in the kit; in an app, its own plugin
 * packages only. Never the variable's: a file in git does not change for one run.
 * @param {TestTiers} tiers
 */
function writtenPackages(tiers) {
  return tiers.repository === 'kit' ? tiers.packages : (tiers.own ?? [])
}

/**
 * The package-test entries one tsconfig's `include` holds. In the kit, one glob per kind over
 * every package (a program with `over` takes the packages on its side only: a glob where every
 * package of the prefix with tests of the kind is, else each one by name); in an app, none.
 * @param {string} root
 * @param {{ config: string, kinds: readonly string[], over?: 'app' | 'fixture', always?: boolean }} program
 * @param {TestTiers} tiers
 * @param {(id: string, kind: string) => boolean} [hasTests] whether a package has tests of a kind
 *   (default: its folder under `root`; the upgrader asks across a release tree and the app)
 */
export function typecheckIncludes(root, program, tiers, hasTests = undefined) {
  const has = hasTests ?? ((id, kind) => packageKindDirs(root, id, kind).length > 0)
  const nested = id => NESTED_TEST_PACKAGES.includes(id)
  // A package's tests of one kind as a glob under `packages/`: a nested package's in every example.
  const glob = (id, kind) => `${id}/tests/${nested(id) ? '*/' : ''}${kind}/**/*`
  const up = path.relative(path.dirname(path.join(root, program.config)), root) || '.'
  const at = rest => path.posix.join(up.split(path.sep).join('/'), 'packages', rest)
  // The kit checks, in the kit and in every app, wherever the test kit is a package.
  const always =
    program.always && tiers.packages.includes(ALWAYS_PACKAGE)
      ? [at(`${ALWAYS_PACKAGE}/checks/**/*`)]
      : []
  // Whether a package's tests are this program's: a side's, or every one when it names none.
  const ours = id => program.over == null || (program.over === 'fixture') === runsOverFixtureApp(id)
  if (tiers.repository === 'kit') {
    // One glob per kind and package kind present (`kit-*`, and `plugin-*` once the kit vendors one).
    const prefixes = Object.values(PACKAGE_KINDS).filter(prefix =>
      tiers.packages.some(id => id.startsWith(prefix))
    )
    if (program.over == null) {
      return [
        ...prefixes.flatMap(prefix =>
          program.kinds.map(kind => at(`${prefix}*/tests/${kind}/**/*`))
        ),
        ...always,
      ]
    }
    return [
      ...prefixes.flatMap(prefix =>
        program.kinds.flatMap(kind => {
          const all = tiers.packages.filter(
            id => id.startsWith(prefix) && !nested(id) && has(id, kind)
          )
          const mine = all.filter(ours)
          if (mine.length === 0) return []
          if (mine.length === all.length) return [at(`${prefix}*/tests/${kind}/**/*`)]
          return mine.map(id => at(glob(id, kind)))
        })
      ),
      // A nested package is named on its own: the prefix glob does not reach its tests.
      ...tiers.packages
        .filter(id => nested(id) && ours(id))
        .flatMap(id => program.kinds.filter(kind => has(id, kind)).map(kind => at(glob(id, kind)))),
      ...always,
    ]
  }
  return [
    ...writtenPackages(tiers)
      .filter(ours)
      .flatMap(id => program.kinds.filter(kind => has(id, kind)).map(kind => at(glob(id, kind)))),
    ...always,
  ]
}

/**
 * Biome's skip entries: in an app, every kit package and installed plugin package, edited or not
 * (the kit's code, linted by its release; the app's lint settings must not fail it); none in the kit.
 * @param {TestTiers} tiers
 */
export function biomeSkips(tiers) {
  return tiers.repository === 'kit' ? [] : tiers.packages.map(id => `!packages/${id}`)
}

/**
 * The files whose written form differs from `tiers`, each with its text as it should be. `read`
 * returns a file's current text (the rename passes its edits in progress); a missing file is
 * skipped. Only the package-test entries of `include` and the package skips of Biome's
 * `files.includes` are touched; every other entry, and the rest of the file, stays as written.
 * @param {string} root
 * @param {TestTiers} tiers
 * @param {{ read?: (rel: string) => string | null,
 *   hasTests?: (id: string, kind: string) => boolean }} [options]
 * @returns {{ file: string, text: string, now: string[], want: string[] }[]}
 */
export function writtenFormEdits(root, tiers, options = {}) {
  const read =
    options.read ??
    (rel => (existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), 'utf8') : null))
  const out = []
  for (const program of TYPECHECK_PROGRAMS) {
    const text = read(program.config)
    if (text == null) continue
    const edit = rewriteArray(
      text,
      ['include'],
      TEST_INCLUDE,
      typecheckIncludes(root, program, tiers, options.hasTests)
    )
    // Only a text that differs: `--write` says it rewrote a file only when the file changes.
    if (edit && edit.text !== text) out.push({ file: program.config, ...edit })
  }
  const biome = read(BIOME_CONFIG)
  if (biome != null) {
    const edit = rewriteArray(biome, ['files', 'includes'], BIOME_SKIP, biomeSkips(tiers))
    if (edit && edit.text !== biome) out.push({ file: BIOME_CONFIG, ...edit })
  }
  return out
}

/**
 * The array at `keys` in a JSON text with the entries matching `owns` replaced by `want` (where the
 * first of them stood, else at the end), or null when it already holds exactly those. The array is
 * printed as Biome prints one: on one line when it fits in 100 columns, else one entry a line.
 */
function rewriteArray(text, keys, owns, want) {
  const parsed = JSON.parse(text)
  const current = keys.reduce((v, k) => v?.[k], parsed)
  if (!Array.isArray(current)) return null
  const now = current.filter(e => typeof e === 'string' && owns.test(e))
  if (now.length === want.length && now.every((e, i) => e === want[i])) return null
  const first = current.findIndex(e => typeof e === 'string' && owns.test(e))
  const kept = current.filter(e => !(typeof e === 'string' && owns.test(e)))
  const at = first === -1 ? kept.length : first
  const next = [...kept.slice(0, at), ...want, ...kept.slice(at)]
  const span = arraySpan(text, keys)
  if (!span) throw new Error(`cannot find ${keys.join('.')} in the file`)
  const lineStart = text.lastIndexOf('\n', span.key) + 1
  const indent = /^\s*/.exec(text.slice(lineStart))?.[0] ?? ''
  const prefix = text.slice(lineStart, span.open)
  const suffix = /^\s*,/.test(text.slice(span.close + 1)) ? ',' : ''
  const flat = `[${next.map(e => JSON.stringify(e)).join(', ')}]`
  const printed =
    next.length === 0
      ? '[]'
      : prefix.length + flat.length + suffix.length <= 100
        ? flat
        : `[\n${next.map(e => `${indent}  ${JSON.stringify(e)}`).join(',\n')}\n${indent}]`
  return {
    text: text.slice(0, span.open) + printed + text.slice(span.close + 1),
    now,
    want,
  }
}

/**
 * Where the array at `keys` sits in `text`: the offset of its key, of `[` and of the matching `]`.
 * Walks the text as JSON (strings and nesting), so a key of the same name deeper down, or inside a
 * string, is never taken for it.
 */
function arraySpan(text, keys) {
  let i = 0
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) i++
  }
  const str = () => {
    const start = i++
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1
    i++
    return JSON.parse(text.slice(start, i))
  }
  /** Skips one value; returns its [start, end] offsets. */
  const value = () => {
    ws()
    const start = i
    if (text[i] === '"') str()
    else if (text[i] === '{' || text[i] === '[') {
      const close = text[i] === '{' ? '}' : ']'
      i++
      ws()
      while (text[i] !== close) {
        if (close === '}') {
          ws()
          str()
          ws()
          i++ // :
        }
        value()
        ws()
        if (text[i] === ',') i++
        ws()
      }
      i++
    } else {
      while (i < text.length && !/[\s,}\]]/.test(text[i])) i++
    }
    return [start, i - 1]
  }
  /** In the object at `i`, the value of `key`: [keyOffset, start, end], or null. */
  const member = key => {
    ws()
    if (text[i] !== '{') return null
    i++
    ws()
    while (text[i] !== '}') {
      ws()
      const keyAt = i
      const k = str()
      ws()
      i++ // :
      ws()
      if (k === key) return { keyAt, valueAt: i }
      value()
      ws()
      if (text[i] === ',') i++
      ws()
    }
    return null
  }
  let keyAt = 0
  for (const key of keys) {
    const found = member(key)
    if (!found) return null
    keyAt = found.keyAt
    i = found.valueAt
  }
  if (text[i] !== '[') return null
  const [open, close] = value()
  return { key: keyAt, open, close }
}
