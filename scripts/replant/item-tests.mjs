/**
 * The kit tests one item of the replant loop touches, so `done` runs them before it commits the
 * item instead of `finish`'s gate finding them one run at a time (the dress rehearsal's `finish`
 * ran the gate five times, each failure a kit test the loop had not run).
 *
 * A 1.0 app's gate runs its own tests and its conformance tests; a package's own tests run once
 * the app edits it or asks (`TEST_KIT_PACKAGES`, the gate tiers, `packages/kit-tools/src/gate/test-tiers.mjs`).
 * An item can break them in four ways, and each selects from data that already exists rather than
 * a list of its own:
 *
 * - **a package file changed** (an edit carried onto a kit package directly): every test of that
 *   package, from its `tests/<kind>/` folders (`PACKAGE_TEST_FOLDERS`), run with
 *   `TEST_KIT_PACKAGES` naming it; an app-owned plugin package's tests are the app's own, always
 *   collected (`classifyPluginFolders`' `appOwned`), so it is never named there (the runner
 *   refuses it: it is not one of the packages the variable can ask for);
 * - **the roles the app composes changed** (`apps/web/src/kit.ts`, where 1.0 keeps the role cells,
 *   and `packages/shared/src/units.ts`, `APP_ROLES`; only when a changed line there is about roles,
 *   `ROLE_LINE`: `kit.ts` also carries the database and the platform, whose changes select nothing): the app's conformance and scaffold tests
 *   over roles (`test-homes.mjs` `CONFORMANCE` and `SCAFFOLD`, the roles suites and the committed
 *   roles table), and the role pins of every package the item edits (a package test that reads a
 *   `__pins__` folder: it pins answers per role over the composed app);
 * - **a scaffold route changed** (`apps/web/src/api/routes/**`): the route conformance suite (the
 *   same `CONFORMANCE` list) and those role pins;
 * - **the theme changed** (a stylesheet under `apps/web/src/`): the app's two theme floors from
 *   `CONFORMANCE` (contrast and the kit's tokens).
 *
 * Only the tests that exist in the worktree are named. The app's own tests are not here: the item's
 * acceptance (`next` prints it) names the one that covers the change.
 *
 * Kit repository only (`kitOnly`).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { classifyPluginFolders } from '../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { CONFORMANCE, PACKAGE_TEST_FOLDERS, SCAFFOLD } from '../lib/test-homes.mjs'
import { git } from './common.mjs'

/** The test kinds the web app's vitest runs; `cli` and `evals` run in their own apps. */
const WEB_KINDS = Object.freeze(['api', 'ui', 'config'])
const OTHER_APPS = Object.freeze({ cli: 'apps/cli', evals: 'apps/evals' })

/** Where 1.0 keeps the role cells (`withCells`) and the app's roles (`APP_ROLES`). */
export const ROLE_FILES = Object.freeze(['apps/web/src/kit.ts', 'packages/shared/src/units.ts'])
/** The scaffold routes: the app's own in 1.0, held to the route conformance suite. */
export const ROUTES_DIR = 'apps/web/src/api/routes/'

/** A changed line of a role file that is about roles (cells, properties, the role list, grants). */
export const ROLE_LINE = /\brole|withCells|withProperties|APP_ROLES|grants?\b|\bcells?\b/i

/**
 * Whether the worktree's change to `file` touches a line about roles (`ROLE_LINE`): its diff
 * against HEAD, the added and removed lines. A file HEAD lacks counts as a role change.
 */
export function roleLinesChanged(wt, file) {
  const r = git(wt, ['diff', 'HEAD', '--unified=0', '--', file])
  if (!r.ok) return true
  if (!r.out.trim()) return git(wt, ['cat-file', '-e', `HEAD:${file}`]).ok === false
  return r.out
    .split('\n')
    .filter(l => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l))
    .some(l => ROLE_LINE.test(l))
}

/** A scaffold route (`ROUTES_DIR`, a code file). */
const isRoute = p => p.startsWith(ROUTES_DIR) && /\.[cm]?[jt]sx?$/.test(p)
/** A stylesheet of the app (the theme floors read it). */
const isTheme = p => p.startsWith('apps/web/src/') && p.endsWith('.css')
/** A file of a kit package or an installed plugin package. */
const PACKAGE_FILE = /^packages\/((?:kit|plugin)-[a-z0-9-]+)\//

/**
 * Whether a change to `p` selects kit tests (`selectItemTests`' four ways, by the path alone: a
 * role file counts whatever line changed). `next` orders items by it (`runsTests`): one rule for
 * every kind of item, the same one `done` selects by.
 */
export function pathSelectsTests(p) {
  return PACKAGE_FILE.test(p) || ROLE_FILES.includes(p) || isRoute(p) || isTheme(p)
}

const APP_TESTS = Object.keys({ ...CONFORMANCE, ...SCAFFOLD })
// A test the 1.6 kit checks took over runs from the test kit (`packages/kit-testkit/checks/`).
const ALWAYS_TIER = Object.freeze({
  'apps/web/tests/config/roles-table.test.ts':
    'packages/kit-testkit/checks/config/roles-table.test.ts',
  'apps/web/tests/api/roles-conformance.test.ts':
    'packages/kit-testkit/checks/api/roles-conformance.test.ts',
  'apps/web/tests/api/route-conformance.test.ts':
    'packages/kit-testkit/checks/api/route-conformance.test.ts',
  'apps/web/tests/ui/contrast.test.ts': 'packages/kit-testkit/checks/config/contrast.test.ts',
  'apps/web/tests/ui/kit-tokens.test.ts': 'packages/kit-testkit/checks/config/kit-tokens.test.ts',
})
/**
 * Each app test where a tree may run it: its own path (a tree from before the move, or an app's
 * kept copy) and the kit check that took it over. Only the ones the worktree holds are selected.
 */
const HOMED_TESTS = APP_TESTS.flatMap(f => (ALWAYS_TIER[f] ? [f, ALWAYS_TIER[f]] : [f]))
const ROLE_TESTS = HOMED_TESTS.filter(f => /\/roles-[^/]*\.test\.tsx?$/.test(f))
const ROUTE_TESTS = HOMED_TESTS.filter(f => /\/route-conformance\.test\.tsx?$/.test(f))
const THEME_TESTS = HOMED_TESTS.filter(f => /\/(?:contrast|kit-tokens)\.test\.tsx?$/.test(f))

/** Every test file under `dir` (repo-relative), sorted. */
function testFilesUnder(root, dir) {
  const out = []
  const walk = rel => {
    const abs = path.join(root, rel)
    if (!existsSync(abs)) return
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const p = `${rel}/${e.name}`
      if (e.isDirectory()) walk(p)
      else if (/\.test\.[cm]?[jt]sx?$/.test(e.name)) out.push(p)
    }
  }
  walk(dir)
  return out.sort()
}

/** A package's role pins: its tests that read a `__pins__` folder. */
function rolePins(root, id) {
  return testFilesUnder(root, `packages/${id}/tests`).filter(f =>
    readFileSync(path.join(root, f), 'utf8').includes('__pins__')
  )
}

/** The kit packages (and installed plugin packages) whose files `changed` names, sorted. */
export function editedPackages(changed) {
  const ids = new Set()
  for (const p of changed) {
    const m = PACKAGE_FILE.exec(p)
    if (m) ids.add(m[1])
  }
  return [...ids].sort()
}

/**
 * The tests an item's change touches, pure over the facts:
 * `{ web: string[], apps: string[], packages: string[], reasons: string[] }`. `web` are
 * repo-relative test files and folders for `pnpm test`; `apps` the other apps whose suite collects
 * a package's `cli` or `evals` tests; `packages` the edited packages, for `TEST_KIT_PACKAGES`,
 * never one in `own` (the app's own plugin packages, whose tests every run collects);
 * `reasons` one line per selection, for the message.
 * @param {string} root the worktree
 * @param {{ changed: readonly string[], roleChange?: (file: string) => boolean,
 *   own?: readonly string[] }} facts
 */
export function selectItemTests(root, { changed, roleChange = () => true, own = [] }) {
  const web = new Set()
  const apps = new Set()
  const reasons = []
  const exists = f => existsSync(path.join(root, f))

  const edited = editedPackages(changed)
  const packages = edited.filter(id => !own.includes(id))
  for (const id of edited) {
    const kinds = PACKAGE_TEST_FOLDERS.filter(k => exists(`packages/${id}/tests/${k}`))
    if (!kinds.length) continue
    for (const k of kinds) {
      if (WEB_KINDS.includes(k)) web.add(`packages/${id}/tests/${k}`)
      else if (OTHER_APPS[k] && exists(OTHER_APPS[k])) apps.add(OTHER_APPS[k])
    }
    reasons.push(
      `${id} edited: its tests (${kinds.join(', ')})${own.includes(id) ? ", the app's own, always collected" : ''}`
    )
  }

  const pins = () => packages.flatMap(id => rolePins(root, id))
  const roles = changed.filter(p => ROLE_FILES.includes(p) && roleChange(p))
  if (roles.length) {
    const files = [...ROLE_TESTS.filter(exists), ...pins()]
    for (const f of files) web.add(f)
    if (files.length) reasons.push(`the roles changed (${roles.join(', ')}): ${files.join(', ')}`)
  }
  const routes = changed.filter(isRoute)
  if (routes.length) {
    const files = [...ROUTE_TESTS.filter(exists), ...pins()]
    for (const f of files) web.add(f)
    if (files.length) {
      reasons.push(
        `a scaffold route changed (${routes.slice(0, 3).join(', ')}${routes.length > 3 ? ', …' : ''}): ${files.join(', ')}`
      )
    }
  }
  const theme = changed.filter(isTheme)
  if (theme.length) {
    const files = THEME_TESTS.filter(exists)
    for (const f of files) web.add(f)
    if (files.length) reasons.push(`the theme changed (${theme.join(', ')}): ${files.join(', ')}`)
  }
  // A folder already selected covers the files in it.
  const folders = [...web].filter(p => !/\.test\.[cm]?[jt]sx?$/.test(p))
  const files = [...web].filter(p => !folders.some(d => p.startsWith(`${d}/`)))
  return { web: files.sort(), apps: [...apps].sort(), packages, reasons }
}

/** The facts for `selectItemTests` from the worktree. */
export function itemTests(wt, changed) {
  return selectItemTests(wt, {
    changed,
    roleChange: file => roleLinesChanged(wt, file),
    own: classifyPluginFolders(wt).appOwned,
  })
}
