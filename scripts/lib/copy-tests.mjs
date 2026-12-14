/**
 * Which tests each of kit.yml's COPY jobs runs: the declaration, in one place. Kit-only (the rename
 * deletes it).
 *
 * ci.yml's `gate` is the one full suite. A copy job proves what differs on its copy, so it runs
 * its setup, lint, typecheck and build, and only the tests that can come out differently there:
 *
 * - `renamed` and `examples-removed` run the copy's whole gate. That is already a subset: a copy
 *   collects only its own tests (no kit package's, no `tests/kit-only/`), about a tenth of the
 *   kit's test time, and every one of them reads the app's names, units or tree.
 * - `exit` and `plugins` would run the kit's whole suite again (`TEST_KIT_PACKAGES=all`, or the
 *   kit itself with plugins in it), so they run a LIST: `node scripts/copy-tests.mjs <job>` writes
 *   it before the job changes the tree, and the gate reads it through `TEST_FILES_FROM`
 *   (packages/kit-tools/bin/test.mjs), which fails on a line that matches no test.
 *
 * A list is globs (each with why), files a RULE picks from the kit's tests (a rule is a reason
 * written as a test over a file's path and source), and EXTRA files with why. `CAUGHT` records the
 * tests a copy job caught while ci.yml's gate passed; each must stay selected for its job.
 * apps/web/tests/kit-only/copy-tests.test.ts holds all of it to the tree and to kit.yml.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'

/** The copy jobs that run the copy's whole gate, and why that is already a subset. */
export const WHOLE_GATE_JOBS = Object.freeze({
  renamed:
    "a renamed copy's gate collects only the copy's own tests (no kit package's, no kit-only), " +
    'and each reads the names the rename changed',
  'examples-removed':
    'the same copy with the examples removed: its own tests are the ones the removal can break',
})

/**
 * What a package test reads that `exit` moves: the test ports and `.env.test`, the replant
 * record, the source roots (the copy's own code folder).
 */
const CHECKOUT_FACTS =
  /docker-compose\.test|\.env\.test|testPorts|replanted|sourceRoots\(|sourceFiles\(/

/** A config or kit-only test: the repository's guards, which read the tree rather than a database. */
const TREE_GUARD = /^(?:packages\/[^/]+\/tests\/config\/|apps\/web\/tests\/kit-only\/)/

/** A test that builds its own throwaway tree: a temp folder, or a world from its `./fixtures/`. */
const THROWAWAY = /mkdtemp|from '\.\/fixtures\//

/**
 * The listed jobs. `globs` are repo-relative (`**` any depth); `rule` picks kit test files by
 * `(file, source)`; `extra` names files the rule does not pick.
 */
export const COPY_TESTS = Object.freeze({
  exit: {
    env: 'TEST_KIT_PACKAGES=all',
    globs: [
      { glob: 'apps/web/**', why: "the copy's own tests, which its gate always runs" },
      { glob: 'packages/plugin-*/tests/**', why: 'the installed plugin packages over the copy' },
      { glob: 'packages/kit-core/tests/**', why: 'the package the job edits' },
      {
        glob: 'packages/kit-testkit/checks/config/**',
        why: "the kit's config checks (the always tier), over the copy's moved ports and own-code folder",
      },
    ],
    rule: {
      why:
        "another package's test that reads a checkout fact the job moves (test ports, " +
        '`.env.test`, the replant record, the source roots): one that holds only in the kit fails here',
      test: (file, source) =>
        file.startsWith('packages/') &&
        !file.startsWith('packages/kit-core/') &&
        CHECKOUT_FACTS.test(source),
    },
    // Copy guards that moved out of the app into the packages: a copy's gate no longer runs
    // them, so the job that runs package tests over a copy does.
    extra: [
      {
        file: 'packages/kit-tools/tests/config/checkout-manifest.test.ts',
        why: "the copy's .rocketflare.json: its names, surfaces and kitOnly files",
      },
      {
        file: 'packages/kit-tools/tests/config/guard-guidance-paths.test.ts',
        why: "the copy's guidance files, as the guard steers them",
      },
      {
        file: 'packages/kit-testkit/tests/config/platform-conformance-imports.test.ts',
        why: "the copy's platform conformance suites import what they prove",
      },
      {
        file: 'packages/kit-testkit/tests/config/conformance-suites-skip-nothing.test.ts',
        why: "the copy's conformance suites skip nothing",
      },
      {
        file: 'packages/kit-testkit/tests/api/roles-conformance-matrices.test.ts',
        why: "the copy's role matrices conform",
      },
      {
        file: 'packages/kit-ui/tests/ui/sidenav-markup.test.tsx',
        why: "a snapshot of the shell's markup, which must hold under the copy's own brand",
      },
    ],
  },
  plugins: {
    env: '',
    globs: [
      { glob: 'apps/web/tests/api/**', why: "the app's own tests, over a host with plugins in it" },
      {
        glob: 'apps/web/tests/ui/**',
        why: "the examples' ui tests, over a host with plugins in it",
      },
      {
        glob: 'packages/kit-testkit/checks/driver/**',
        why: 'the driver seam (a kit check), with the plugins’ tables',
      },
      {
        glob: 'packages/kit-testkit/checks/config/**',
        why: "the kit's config checks (the always tier), over the plugins' files and units",
      },
      {
        glob: 'packages/kit-testkit/checks/api/**',
        why: 'the api kit checks (RLS, routes, roles, prefixes, schema), over a host with plugins in it',
      },
      { glob: 'apps/web/tests/example-*/**', why: "the example domains' tests beside the plugins" },
      { glob: 'apps/web/src/**/tests/**', why: 'the tests of a plugin folder in the app' },
      { glob: 'packages/plugin-*/tests/**', why: "every installed plugin package's own tests" },
    ],
    rule: {
      why:
        'a tree guard that reads this checkout (a config or kit-only test that builds no ' +
        "throwaway copy of its own, through `mkdtemp` or a `./fixtures/` world): a plugin's files " +
        'are in the tree it scans',
      test: (file, source) => TREE_GUARD.test(file) && !THROWAWAY.test(source),
    },
    extra: [
      {
        file: 'apps/web/tests/kit-only/reference-plugin-manifest.test.ts',
        why: "reads the installed plugins' manifests beside the reference one",
      },
      {
        file: 'apps/web/tests/kit-only/plugin-convert.test.ts',
        why: 'its `plugin check` output covers every installed plugin',
      },
      {
        file: 'packages/kit-tools/tests/config/checkout-manifest.test.ts',
        why: 'reads .rocketflare.json, where each installed plugin records its surface',
      },
      {
        file: 'packages/kit-testkit/tests/api/roles-conformance-matrices.test.ts',
        why: 'the role matrices, with the roles the plugins add',
      },
      {
        file: 'packages/kit-testkit/tests/api/units-hooks-conformance.test.ts',
        why: "the units' hooks contract, with the plugins' units in the list",
      },
      {
        file: 'apps/web/tests/kit-only/replant-database.test.ts',
        why: "runs drizzle-kit over the app's migrations, the plugins' included",
      },
      {
        file: 'apps/web/tests/kit-only/worker-startup-ban.test.ts',
        why: 'builds the Worker with every installed plugin in it and holds the never-at-startup check end to end',
      },
    ],
  },
})

/**
 * Tests a copy job caught while ci.yml's gate passed on the same commit (`gh run view <run>`):
 * each stays selected for its job. A whole-gate job selects everything it collects.
 */
export const CAUGHT = Object.freeze([
  { job: 'renamed', file: 'packages/kit-testkit/checks/config/plugins.test.ts', run: 47287037765 },
  { job: 'examples-removed', file: 'apps/cli/tests', run: 47288159389 },
  { job: 'plugins', file: 'apps/web/tests/kit-only/doc-references.test.ts', run: 47307517990 },
  { job: 'plugins', file: 'apps/web/tests/kit-only/plugin-convert.test.ts', run: 47348579218 },
  { job: 'plugins', file: 'apps/web/tests/kit-only/replant-database.test.ts', run: 47373255449 },
  {
    job: 'plugins',
    file: 'apps/web/tests/kit-only/reference-plugin-manifest.test.ts',
    run: 47492603885,
  },
])

const TEST_FILE = /\.(?:test|spec)\.tsx?$/
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.wrangler', '.test-results'])

/** Every test file the web projects can collect, repo-relative and sorted. */
export function webTestFiles(root) {
  const out = []
  const walk = rel => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (SKIP_DIRS.has(e.name)) continue
      const next = `${rel}/${e.name}`
      if (e.isDirectory()) walk(next)
      else if (TEST_FILE.test(e.name)) out.push(next)
    }
  }
  walk('apps/web/tests')
  walk('apps/web/src')
  // The kit checks, which the web projects collect in every app (the always tier).
  try {
    walk('packages/kit-testkit/checks')
  } catch {}
  for (const p of readdirSync(path.join(root, 'packages'), { withFileTypes: true })) {
    if (!p.isDirectory()) continue
    for (const kind of ['api', 'ui', 'config']) {
      const dir = `packages/${p.name}/tests/${kind}`
      try {
        walk(dir)
      } catch {}
    }
  }
  return out.sort()
}

/**
 * A listed job's selection over the kit's tests: `{ lines, files }`. `lines` is what
 * `TEST_FILES_FROM` reads (the globs, then the files the rule and the extras add that no glob
 * covers); `files` every kit test file it selects.
 * @param {keyof typeof COPY_TESTS} job
 * @param {string} root
 * @param {string[]} [files] the kit's test files (default: `webTestFiles(root)`)
 */
export function copyTestSelection(job, root, files = webTestFiles(root)) {
  const spec = COPY_TESTS[job]
  if (!spec)
    throw new Error(`no test list for job ${job}: one of ${Object.keys(COPY_TESTS).join(', ')}`)
  const globs = spec.globs.map(g => globToRegExp(g.glob))
  const byGlob = f => globs.some(re => re.test(f))
  const ruled = files.filter(f => spec.rule.test(f, readFileSync(path.join(root, f), 'utf8')))
  const added = [...new Set([...ruled, ...spec.extra.map(e => e.file)])]
    .filter(f => !byGlob(f))
    .sort()
  return {
    lines: [...spec.globs.map(g => g.glob), ...added],
    files: files.filter(f => byGlob(f) || added.includes(f)),
  }
}
