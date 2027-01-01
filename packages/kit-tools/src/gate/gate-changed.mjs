/**
 * `pnpm gate --changed` — the gate over what a branch changed, for local commits
 * (docs/CONCEPTS.md §4). The full `pnpm gate` still runs before a push and in CI; this is the
 * inner loop. Everything here is a pure decision over a list of changed paths, unit-tested in
 * `packages/kit-tools/tests/config/gate-changed.test.ts`; the `gate` and `test` commands
 * (`packages/kit-tools/bin/`) do the git and the spawning.
 *
 * A path this cannot reason about (configuration, the lockfile, the test harness, the gate itself)
 * makes the run the full gate. A test whose inputs vitest cannot see runs by where it lives
 * (`readerRuns`): what that misses, the full gate finds.
 */

/**
 * Paths whose change can alter every result: dependencies, compiler and lint settings, the
 * vitest/vite configuration, the bindings, the database the suite migrates, the test harness and
 * the gate's own code. Any one of them turns `--changed` into the full gate.
 */
export const FULL_GATE_TRIGGERS = Object.freeze([
  '**/package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  '.nvmrc',
  'biome.json',
  '**/tsconfig*.json',
  'apps/*/vitest*.config.ts',
  'apps/web/vite.config.ts',
  'apps/web/wrangler*.toml',
  'apps/web/worker-configuration.d.ts',
  'apps/web/.env.test',
  'apps/web/docker-compose.test.yml',
  'apps/web/migrations/**',
  'packages/kit-testkit/**',
  'apps/web/tests/test-app.ts',
  'apps/web/tests/api-fixtures-setup.ts',
  'apps/web/tests/ui/setup.ts',
  'apps/web/tests/mocks/**',
  'packages/kit-tools/bin/gate.mjs',
  'packages/kit-tools/bin/test.mjs',
  'packages/kit-tools/src/gate/**',
])

/**
 * Edges `package.json` does not declare. The eval kit's unit tests import `apps/web/src` through
 * an alias (`apps/evals/vitest.unit.config.ts`), so a web change re-tests it. By directory, which
 * the rename leaves alone.
 */
const IMPLICIT_DEPENDENTS = Object.freeze({ 'apps/web': ['apps/evals'] })

/**
 * Paths outside every package that a package compiles against: the root `scripts/` (their
 * `.d.mts` types are checked by the web tests that import them) and the rf-security runner.
 */
const ROOT_PATHS_OF = Object.freeze({
  'apps/web': ['scripts/**', '.claude/skills/rf-security/tools/**'],
})

/** `**` any depth, `*` within one segment; anchored. */
export function globToRegExp(glob) {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') {
      // `**/` matches zero or more whole segments; a trailing `**` matches the rest.
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?'
        i += 2
      } else {
        re += '.*'
        i += 1
      }
    } else if (c === '*') re += '[^/]*'
    else if ('\\^$+?.()|{}[]'.includes(c)) re += `\\${c}`
    else re += c
  }
  return new RegExp(`^${re}$`)
}

export function matchesAny(file, globs) {
  return globs.some(g => globToRegExp(g).test(file))
}

/**
 * The packages a change reaches: those it touches, and everything depending on them, transitively.
 * @param {string[]} files repo-relative paths
 * @param {{ dir: string, name: string, deps: string[] }[]} packages deps are package NAMES
 * @returns {string[]} package dirs, in the order given
 */
export function affectedPackages(files, packages) {
  const byName = new Map(packages.map(p => [p.name, p]))
  const touched = new Set()
  for (const p of packages) {
    const roots = ROOT_PATHS_OF[p.dir] ?? []
    if (files.some(f => f.startsWith(`${p.dir}/`) || matchesAny(f, roots))) touched.add(p.dir)
  }
  const dependents = new Map(packages.map(p => [p.dir, new Set(IMPLICIT_DEPENDENTS[p.dir] ?? [])]))
  for (const p of packages) {
    for (const dep of p.deps) {
      const d = byName.get(dep)
      if (d) dependents.get(d.dir)?.add(p.dir)
    }
  }
  const queue = [...touched]
  while (queue.length) {
    const dir = /** @type {string} */ (queue.shift())
    for (const next of dependents.get(dir) ?? []) {
      if (!touched.has(next)) {
        touched.add(next)
        queue.push(next)
      }
    }
  }
  return packages.map(p => p.dir).filter(d => touched.has(d))
}

/**
 * What `--changed` runs, or why it runs the full gate instead.
 * @param {{ changed: string[], existing: string[], packages: { dir: string, name: string, deps: string[], scripts: string[] }[] }} input
 *   `changed`: every path that differs (deleted ones included); `existing`: those still on disk
 */
export function planChanged({ changed, existing, packages }) {
  const trigger = changed.find(f => matchesAny(f, FULL_GATE_TRIGGERS))
  if (trigger) return { full: `${trigger} changed` }
  const affected = affectedPackages(changed, packages)
  const has = (dir, script) => packages.find(p => p.dir === dir)?.scripts.includes(script)
  return {
    lint: existing,
    typecheck: affected.filter(d => has(d, 'typecheck')),
    // The web suite also holds the repository's own guards (docs, skills, CLAUDE.md, the
    // workflows): any change at all gives it a selection pass; which files run is selectTests'.
    test: { web: changed.length > 0, packages: affected.filter(d => d !== 'apps/web') },
    build: affected.filter(d => has(d, 'build') && buildInputChanged(d, changed)),
  }
}

/**
 * A package's build input changed: one of its own files outside `tests/` and `scripts/` that is
 * not markdown, or — when none of its own files changed — a dependency's.
 */
function buildInputChanged(dir, changed) {
  const own = changed.filter(f => f.startsWith(`${dir}/`)).map(f => f.slice(dir.length + 1))
  if (own.length === 0) return true
  return own.some(f => !/^(tests|scripts)\//.test(f) && !f.endsWith('.md'))
}

/**
 * The globs a test file says it covers, in one line at its head:
 *
 *     // @covers packages/kit-tools/src/** packages/kit-tools/bin/**
 *
 * For a test that runs a command in child processes over repositories of its own: vitest's import
 * graph cannot see the command. It names what the test is ABOUT, not each file it happens to read,
 * and it decides alone: the graph also reaches every test from any server file, through the setup
 * file that loads the app. Null when the file has no such line.
 * @param {string} source
 * @returns {string[] | null}
 */
export function coveredGlobs(source) {
  const line = source
    .split('\n', 5)
    .map(l => /^\/\/ @covers\s+(\S.*)$/.exec(l.trim())?.[1])
    .find(Boolean)
  return line ? line.trim().split(/\s+/) : null
}

/**
 * A test file that reads the repository through the filesystem or a child process: what it
 * depends on is invisible to vitest's import graph, so `readerRuns` decides, unless the test says
 * what it covers (`coveredGlobs`).
 */
export function readsFiles(source, fsHelpers = []) {
  if (/from ['"](node:)?(fs|fs\/promises|child_process)['"]/.test(source)) return true
  return fsHelpers.some(h => source.includes(h))
}

/** Written by `pnpm kit:regen` after an edit to any package: no sign that kit-tools changed. */
const GENERATED_IN_PACKAGES = ['packages/kit-tools/release.json', 'packages/kit-tools/ledger/**']

/**
 * Whether a change runs a test that reads files and does not say what it covers, by where it lives:
 *
 * - a package's test reads its own package, so a change there runs it;
 * - a check of the kit's own checkout (`tests/kit-only`) is about its documents, scripts and
 *   workflows, so a change outside `apps/` and `packages/` runs it;
 * - any other, a kit check (isolation, secrets, Node APIs) or an app's own test, runs every time:
 *   any edit can break it.
 * @param {string} file
 * @param {string[]} changed
 */
function readerRuns(file, changed) {
  const pkg = /^(packages\/[^/]+\/)tests\//.exec(file)?.[1]
  if (pkg) return changed.some(f => f.startsWith(pkg) && !matchesAny(f, GENERATED_IN_PACKAGES))
  if (file.startsWith('apps/web/tests/kit-only/'))
    return changed.some(f => !/^(apps|packages)\//.test(f))
  return true
}

const WEB_SRC = 'apps/web/src/'

/** Whether a test is the plugin's own in the app, or names the content by its path. */
const showsContent = (test, source, file, plugin) =>
  test.startsWith(`${WEB_SRC}plugins/${plugin}/`) ||
  (file.startsWith(WEB_SRC) && source.includes(file.slice(WEB_SRC.length)))

/**
 * The web test files `--changed` runs, per vitest project.
 * @param {{
 *   all: { file: string, project: string }[],
 *   related: { file: string, project: string }[],
 *   sources: Record<string, string>,
 *   changed: string[],
 *   fsHelpers?: string[],
 *   contentOf?: (file: string) => string | null,
 * }} input `file` paths are repo-relative; `contentOf` is `pluginContent`'s answer: a change to one runs
 *   that plugin's tests in the app and the tests that import it. `related` is vitest's own `--changed` answer
 * @returns {Record<string, string[]>}
 */
export function selectTests({
  all,
  related,
  sources,
  changed,
  fsHelpers = [],
  contentOf = () => null,
}) {
  const content = changed.filter(contentOf)
  const relatedKeys = new Set(related.map(t => `${t.project}\0${t.file}`))
  const out = {}
  for (const t of all) {
    const source = sources[t.file] ?? ''
    const covers = coveredGlobs(source)
    const run =
      changed.includes(t.file) ||
      content.some(f => showsContent(t.file, source, f, contentOf(f))) ||
      (covers
        ? changed.some(f => matchesAny(f, covers))
        : relatedKeys.has(`${t.project}\0${t.file}`) ||
          (readsFiles(source, fsHelpers) && readerRuns(t.file, changed)))
    if (!run) continue
    out[t.project] = [...(out[t.project] ?? []), t.file]
  }
  return out
}

/** What `--changed` adds so biome takes a list of paths: none matched, or one it does not lint. */
const CHANGED_LINT_FLAGS = ['--no-errors-on-unmatched', '--files-ignore-unknown=true']

/**
 * The lint step over `files`, from the root `package.json` `lint` script — the script the full
 * gate's lint step runs (`pnpm lint`). The changed-files run takes that script's own flags, so it
 * never holds a checkout to more (or less) than its full gate does: an app whose lint is
 * `biome check .` is not failed on a warning here. `{ args }` (biome's arguments) when the script
 * is one `biome check` over the tree (`.`) with flags alone; otherwise `{ full: reason }`, and the
 * step runs `pnpm lint` whole, because a script this cannot read is the app's to define.
 */
export function changedLint(lintScript, files) {
  const tokens = typeof lintScript === 'string' ? lintScript.trim().split(/\s+/) : []
  const [bin, command, ...rest] = tokens
  const readable =
    /(^|\/)biome$/.test(bin ?? '') &&
    command === 'check' &&
    rest.every(t => t.startsWith('-') || t === '.' || t === './')
  if (!readable) {
    return {
      full: `the lint script is not one \`biome check .\` with flags (${JSON.stringify(lintScript ?? null)})`,
    }
  }
  const flags = rest.filter(t => t.startsWith('-'))
  const name = flag => flag.split('=')[0]
  const added = CHANGED_LINT_FLAGS.filter(f => !flags.some(g => name(g) === name(f)))
  return { args: ['check', ...flags, ...added, ...files] }
}
