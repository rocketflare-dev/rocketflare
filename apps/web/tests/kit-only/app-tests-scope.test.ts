/**
 * An app receives no tests of the kit's own scaffold (1.6, testing scope;
 * `.claude/rules/kit-maintainer.md`, "What the kit may assert in an app").
 *
 * The kit proves the kit. A test of the kit's pages, routes or assembly that an app receives
 * pins the kit's choices in the app's gate: the app's first legitimate change to a page fails
 * the kit's test of it, and the app edits the kit's test to pass. So the tests a fresh copy's
 * `apps/<app>/tests/` holds are only the examples' (deleted with them); the always-tier kit
 * checks run from `packages/kit-testkit/checks/`, and the kit's own scaffold tests live here, in
 * `tests/kit-only/`, which the rename deletes.
 *
 * The rule, by path: every test file under `apps/<app>/tests/` outside `kit-only/` is named by an
 * `example` surface of `.rocketflare.json` (a path or a glob), or by `ALLOWED` below with the app
 * choice that can fail it. A new kit test goes to `tests/kit-only/`, a package's
 * `tests/<kind>/`, or (if an app choice can fail it) the always tier; never into an app's tests.
 * Harness files (setups, helpers, `test-app.ts`) are not test files and are not counted.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')

type Surface = { id: string; kind: string; paths: string[] }
// The kit's lists (`packages/kit-tools/kit.json`), its example surfaces among them.
const manifest = JSON.parse(
  readFileSync(path.join(REPO, 'packages/kit-tools/kit.json'), 'utf8')
) as {
  surfaces: Surface[]
}

/**
 * Test files an app receives that no example surface names, each with the app choice that fails
 * it. Shrink this list; a kit test never joins it.
 */
const ALLOWED: Record<string, string> = {
  'apps/evals/tests/datasets.test.ts':
    "the app's eval datasets parse: an app that adds or edits a dataset can break one (feature-evals)",
  'apps/evals/tests/compare.test.ts':
    "the app's `pnpm eval` harness (`apps/evals/scripts/lib.mjs`), the app's own to change (feature-evals)",
}

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const SKIP = new Set(['node_modules', 'kit-only'])

/** Every test file under `apps/<app>/tests/`, `kit-only/` left out, repo-relative and sorted. */
function appTestFiles(): string[] {
  const out: string[] = []
  const walk = (rel: string) => {
    for (const e of readdirSync(path.join(REPO, rel), { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue
      const next = `${rel}/${e.name}`
      if (e.isDirectory()) walk(next)
      else if (TEST_FILE.test(e.name)) out.push(next)
    }
  }
  for (const app of readdirSync(path.join(REPO, 'apps'), { withFileTypes: true })) {
    if (!app.isDirectory()) continue
    const tests = `apps/${app.name}/tests`
    try {
      walk(tests)
    } catch {}
  }
  return out.sort()
}

const examplePaths = manifest.surfaces.filter(s => s.kind === 'example').flatMap(s => s.paths)
const byExample = (file: string) =>
  examplePaths.some(p => (p.includes('*') ? path.posix.matchesGlob(file, p) : p === file))

describe("an app's tests hold no test of the kit's scaffold", () => {
  const files = appTestFiles()

  it('finds the app tests it rules on', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it('every test file under apps/*/tests is an example surface’s, or allowed with a reason', () => {
    const stray = files.filter(f => !byExample(f) && !(f in ALLOWED))
    expect(
      stray,
      "kit tests go to apps/web/tests/kit-only/, a package's tests, or packages/kit-testkit/checks/ (an app choice can fail it)"
    ).toEqual([])
  })

  it('every allowed entry still names a test file no example surface owns', () => {
    expect(Object.keys(ALLOWED).filter(f => !files.includes(f) || byExample(f))).toEqual([])
  })
})
