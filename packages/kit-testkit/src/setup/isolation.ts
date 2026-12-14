import fs from 'node:fs'
import path from 'node:path'
import { alwaysDirs, testTiers } from '@rocketflare/kit-tools/gate/test-tiers'

/**
 * The api suite is ONE suite split across two vitest projects that differ in one thing:
 * whether a test file gets a fresh module registry (`isolate`). Sharing the registry across
 * files in a worker removes ~1s of app-graph import per file. What a shared registry does NOT
 * undo is a module evaluated under a fake — `vi.mock` / `vi.doMock` leave it in the cache for
 * every later file in the worker, and `vi.resetModules` drops modules other files hold — so a
 * file doing either must opt OUT by carrying this marker on its FIRST line:
 *
 *     // @vitest-isolate
 *
 * Spies and stubs need no marker. Vitest restores every `vi.spyOn` spy after each file even
 * without isolation, and the per-file setups (`packages/kit-testkit/src/setup/api-setup.ts`, `tests/ui/setup.ts`,
 * `tests/config/setup.ts`) undo `vi.stubGlobal` and `vi.stubEnv`. Module-level state a test
 * mutates is the heuristic's blind spot: restore it in `afterAll`, or use the marker.
 *
 * This rule is imported by BOTH vitest.config.ts (decides where a file runs) and
 * packages/kit-testkit/checks/config/isolation-contract.test.ts (fails CI when a file needs the marker and lacks it),
 * so the two can never disagree.
 */
export const ISOLATE_MARKER = '// @vitest-isolate'

export function isMarkedIsolated(source: string): boolean {
  const firstLine = source.split('\n', 1)[0]?.trim() ?? ''
  return firstLine === ISOLATE_MARKER
}

/**
 * The `api-fixtures` project (`tests/api-fixtures-setup.ts`): a shared registry whose app has the
 * fixture agents (`packages/kit-testkit/src/fixtures/fixture-agents.ts`) installed in the plugin barrels. A file that
 * runs the fixture agents carries this on its FIRST line instead of mocking the barrels.
 */
export const FIXTURE_AGENTS_MARKER = '// @vitest-fixture-agents'

export function isMarkedFixtureAgents(source: string): boolean {
  const firstLine = source.split('\n', 1)[0]?.trim() ?? ''
  return firstLine === FIXTURE_AGENTS_MARKER
}

/** Heuristic used only by the contract test to flag files that probably need the marker. */
export function looksLikeItNeedsIsolation(source: string): boolean {
  return /\bvi\.(mock|doMock|resetModules)\b/.test(source)
}

/**
 * The ui suite is split the same way (`ui` shares a registry, `ui-isolated` does not), but a ui
 * file is routed by the heuristic itself, the marker being only a way to opt in by hand. A
 * plugin's ui tests live in the plugin's repository, so a rule that needed every mocking file
 * marked would break a host the day a plugin it already has shipped an unmarked one.
 */
export function uiNeedsIsolation(source: string): boolean {
  return isMarkedIsolated(source) || looksLikeItNeedsIsolation(source)
}

/** Every file under `dir` whose name matches `pattern`, relative to it, recursively, sorted. */
export function testFiles(dir: string, pattern: RegExp): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (pattern.test(entry.name)) out.push(path.relative(dir, full))
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out.sort()
}

/** All *.test.ts files under `dir`, relative to it, recursively, sorted. */
export function apiTestFiles(dir: string): string[] {
  return testFiles(dir, /\.test\.ts$/)
}

/**
 * Where one kind of test lives: the app's `tests/<kind>`, then every installed plugin's
 * `src/plugins/<id>/tests/<kind>` (a plugin's tests move with it), then every app domain's
 * `tests/<id>/<kind>`, then each collected kit package's `packages/<id>/tests/<kind>` (a package's
 * tests live in the package they test, and join the app's projects: the app is the host that runs
 * them; `kitPackageIds` says which packages), then the kit checks of that kind, which every run
 * collects in the kit and in every app (`packages/kit-testkit/checks/<kind>`: kit-tools'
 * `gate/test-tiers`, the always tier).
 * `vitest.config.ts` routes files from these directories and `packages/kit-testkit/checks/config/isolation-contract.test.ts`
 * checks the same ones, so no test escapes the contract. `abs` is absolute, `rel` relative to
 * `webRoot` (`apps/web`).
 */
export function testDirs(
  webRoot: string,
  kind: 'api' | 'ui' | 'config' | 'driver'
): Array<{ abs: string; rel: string }> {
  const repo = path.resolve(webRoot, '../..')
  // What is collected never depends on the app's edits, and reading them hashes every package
  // file: skipped here, where every vitest project's config evaluation asks once per kind.
  const tiers = testTiers(repo, { edits: false })
  const pluginsDir = path.join(webRoot, 'src/plugins')
  const plugins = fs.existsSync(pluginsDir)
    ? fs
        .readdirSync(pluginsDir, { withFileTypes: true })
        .filter(e => e.isDirectory())
        .map(e => e.name)
        .sort()
    : []
  return [
    { abs: path.join(webRoot, 'tests', kind), rel: `tests/${kind}` },
    ...plugins.map(id => ({
      abs: path.join(pluginsDir, id, 'tests', kind),
      rel: `src/plugins/${id}/tests/${kind}`,
    })),
    ...appDomainIds(webRoot).map(id => ({
      abs: path.join(webRoot, 'tests', id, kind),
      rel: `tests/${id}/${kind}`,
    })),
    ...tiers.collected.map(id => ({
      abs: path.join(webRoot, '../../packages', id, 'tests', kind),
      rel: `../../packages/${id}/tests/${kind}`,
    })),
    ...alwaysDirs(repo, kind, tiers).map(abs => ({
      abs,
      rel: path.relative(webRoot, abs).split(path.sep).join('/'),
    })),
  ]
}

/**
 * The kit packages and installed plugin packages whose `tests/` the projects collect, sorted by
 * folder: every one in the kit repository; in an app, those a run asks for (`pnpm test --kit`, or
 * `TEST_KIT_PACKAGES`), an edited one only when asked for, and the app's own plugin packages. The answer is kit-tools' `gate/test-tiers`, the one
 * `pnpm test`'s printed line follows too.
 */
export function kitPackageIds(webRoot: string): string[] {
  return testTiers(path.resolve(webRoot, '../..'), { edits: false }).collected
}

/**
 * The app's own domains, as `src/app.ts` imports them (`./<id>`) — read with a pattern rather than
 * the boundary check's parser, because this runs inside `vitest.config.ts`. A domain's tests live
 * in `tests/<id>/{api,ui,config}` and join the existing projects.
 */
export function appDomainIds(webRoot: string): string[] {
  const file = path.join(webRoot, 'src/app.ts')
  if (!fs.existsSync(file)) return []
  const ids: string[] = []
  for (const m of fs
    .readFileSync(file, 'utf8')
    .matchAll(/from\s+['"]\.\/([a-z][a-z0-9-]*)(?:\/index)?['"]/g)) {
    const id = m[1]
    if (id && id !== 'plugins' && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/** The vitest projects each kind of kit check runs in, by the scaffold's names. */
export const ALWAYS_PROJECTS: Readonly<Record<'api' | 'config' | 'driver', readonly string[]>> = {
  api: ['api', 'api-isolated', 'api-fixtures'],
  config: ['config', 'config-isolated'],
  driver: ['driver'],
}

/** The project a kit check of `kind` runs in, by its source: the split the scaffold's config makes. */
export function alwaysProjectOf(kind: 'api' | 'config' | 'driver', source: string): string {
  if (kind === 'api') {
    return isMarkedIsolated(source)
      ? 'api-isolated'
      : isMarkedFixtureAgents(source)
        ? 'api-fixtures'
        : 'api'
  }
  if (kind === 'config') return uiNeedsIsolation(source) ? 'config-isolated' : 'config'
  return 'driver'
}

/** A vitest config's projects, as far as this reads them: inline objects with a name and include. */
export interface ProjectsConfig {
  test?: {
    projects?: Array<unknown>
  }
}
interface InlineProject {
  test?: { name?: unknown; include?: unknown }
}

/**
 * Put every kit check (the always tier, `packages/kit-testkit/checks/<kind>`) the app's vitest
 * config leaves out into the project of its kind, in place: the checks are the kit's to collect,
 * so an app that edited its `vitest.config.ts` (the `driver` project naming only the app's own driver folder
 * from before 1.6) still runs them. A check one project of its kind already collects, by file or
 * by glob, is left where it is. `added` names what each project gained; a project a check needs
 * that the config does not define throws, naming the fix. `pnpm test` runs vitest over the test
 * kit's config (`./vitest.config.ts`), which calls this on the app's.
 */
export function collectAlwaysTier(
  config: ProjectsConfig,
  webRoot: string
): { added: Record<string, string[]> } {
  const repo = path.resolve(webRoot, '../..')
  const projects = (config.test?.projects ?? []).filter(
    (p): p is InlineProject & { test: { name: string } } =>
      typeof p === 'object' && p !== null && typeof (p as InlineProject).test?.name === 'string'
  )
  const byName = new Map(projects.map(p => [p.test.name, p]))
  const includes = (p: InlineProject | undefined): string[] =>
    Array.isArray(p?.test?.include) ? (p.test.include as unknown[]).map(String) : []
  const added: Record<string, string[]> = {}
  // Without the app's edits, as `testDirs` reads them: the folders never depend on them.
  const tiers = testTiers(repo, { edits: false })
  for (const kind of ['api', 'config', 'driver'] as const) {
    const pattern = /\.(test|spec)\.ts$/
    for (const dir of alwaysDirs(repo, kind, tiers)) {
      for (const file of testFiles(dir, pattern)) {
        const rel = path.relative(webRoot, path.join(dir, file)).split(path.sep).join('/')
        const collected = ALWAYS_PROJECTS[kind].some(name =>
          includes(byName.get(name)).some(glob => rel === glob || path.matchesGlob(rel, glob))
        )
        if (collected) continue
        const target = alwaysProjectOf(kind, fs.readFileSync(path.join(dir, file), 'utf8'))
        const project = byName.get(target)
        if (!project) {
          throw new Error(
            `apps/web/vitest.config.ts has no \`${target}\` project, where the kit check ` +
              `${path.relative(repo, path.join(dir, file))} runs (the always tier: ` +
              `packages/kit-testkit/checks/${kind}). Keep the kit's \`${target}\` project, its ` +
              `include from testDirs(import.meta.dirname, '${kind}')`
          )
        }
        project.test.include = [...includes(project), rel]
        added[target] = [...(added[target] ?? []), rel]
      }
    }
  }
  return { added }
}
