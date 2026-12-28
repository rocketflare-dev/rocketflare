/**
 * Which tests each of kit.yml's COPY jobs runs: the declaration, in one place. Kit-only (the rename
 * deletes it).
 *
 * ci.yml's `gate` is the one full suite. A copy job proves what differs on its copy, so it runs
 * its setup, lint, typecheck and build, and only the tests that can come out differently there:
 *
 * - `renamed` runs the copy's whole gate, once its examples are removed (their own tests run just
 *   before). That is already a subset: a copy collects only its own tests (no kit package's, no
 *   `tests/kit-only/`), about a tenth of the kit's test time, and every one of them reads the app's
 *   names, units or tree.
 * - `exit` runs the renamed copy's tests and every kit package's over the test kit's fixture app
 *   (`TEST_KIT_PACKAGES=all pnpm gate verify test`, `PACKAGE_TEST_JOBS`): a package test reads
 *   nothing of the copy, so the package tests are the same set as the kit's, over an edited
 *   package.
 * - `plugins` would run the kit's whole suite again (the kit itself with plugins in it), so it
 *   runs a LIST: `node scripts/copy-tests.mjs <job>` writes it before the job changes the tree,
 *   and the gate reads it through `TEST_FILES_FROM` (packages/kit-tools/bin/test.mjs), which
 *   fails on a line that matches no test.
 *
 * A list is globs (each with why), files a RULE picks from the kit's tests (a rule is a reason
 * written as a test over a file's path and source), EXTRA files with why, and LEFT OUT files the
 * rule would pick, with why no plugin can change their verdict. `CAUGHT` records the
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
    'and each reads the names the rename changed; the job adds back one kit-only test, ' +
    'checkout-manifest, whose claim (no kit-only file left) only a copy can prove. It runs with ' +
    'the examples removed, so its own tests are the ones the removal can break too',
})

/**
 * The copy jobs that run the copy's tests and every kit package's (`TEST_KIT_PACKAGES=all`) over
 * the gate steps named, and why that is the proof.
 */
export const PACKAGE_TEST_JOBS = Object.freeze({
  exit: {
    env: 'TEST_KIT_PACKAGES=all',
    steps: 'verify test',
    why:
      "a renamed copy with an edited kit package: kit:verify reports the edit, and every kit package's " +
      "tests pass over the test kit's fixture app unchanged (renamed runs lint, typecheck and build)",
  },
})

/** A config or kit-only test: the repository's guards, which read the tree rather than a database. */
const TREE_GUARD = /^(?:packages\/[^/]+\/tests\/config\/|apps\/web\/tests\/kit-only\/)/

/** A test that builds its own throwaway tree: a temp folder, or a world from its `./fixtures/`. */
const THROWAWAY = /mkdtemp|from '\.\/fixtures\//

/**
 * The listed jobs. `globs` are repo-relative (`**` any depth); `rule` picks kit test files by
 * `(file, source)`; `extra` names files the rule does not pick; `leftOut` drops globs it does.
 */
export const COPY_TESTS = Object.freeze({
  plugins: {
    env: '',
    globs: [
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
        file: 'apps/web/tests/kit-only/kit-tools/checkout-manifest.test.ts',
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
        file: 'apps/web/tests/kit-only/worker-startup-ban.test.ts',
        why: 'builds the Worker with every installed plugin in it and holds the never-at-startup check end to end',
      },
    ],
    leftOut: [
      {
        glob: 'apps/web/tests/kit-only/mcp-conformance.test.ts',
        why:
          "the kit's own MCP client against the published suite (35 s): it reads no unit, table or " +
          'manifest a plugin adds',
      },
      {
        glob: 'apps/web/tests/kit-only/rf-security/**',
        why: 'the audit skill’s runner over synthetic runs: nothing of the checkout’s app is read',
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
  { job: 'renamed', file: 'apps/cli/tests', run: 47288159389 },
  { job: 'plugins', file: 'apps/web/tests/kit-only/doc-references.test.ts', run: 47307517990 },
  { job: 'plugins', file: 'apps/web/tests/kit-only/plugin-convert.test.ts', run: 47348579218 },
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
  const leftOut = spec.leftOut.map(g => globToRegExp(g.glob))
  const ruled = files.filter(
    f =>
      !leftOut.some(re => re.test(f)) && spec.rule.test(f, readFileSync(path.join(root, f), 'utf8'))
  )
  const added = [...new Set([...ruled, ...spec.extra.map(e => e.file)])]
    .filter(f => !byGlob(f))
    .sort()
  return {
    lines: [...spec.globs.map(g => g.glob), ...added],
    files: files.filter(f => byGlob(f) || added.includes(f)),
  }
}
