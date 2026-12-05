/**
 * The kit tests one item of the replant loop brings into the app's gate, so `done` runs them
 * before it commits the item instead of `finish`'s gate finding them one run at a time (the dress
 * rehearsal's `finish` ran the gate five times, each failure a kit test the loop had not run).
 *
 * A 1.0 app's gate runs its own tests, its conformance tests, and the tests of every sealed
 * package it patched or ejected (the gate tiers, `packages/kit-tools/src/gate/test-tiers.mjs`).
 * An item changes which of those can fail in three ways, and each selects from data that already
 * exists rather than a list of its own:
 *
 * - **a package's tests join the gate** (its first patch or eject: an `ownership` record of mode
 *   `patch` or `eject` that HEAD's `.rocketflare.json` does not have), or a package already in the
 *   tiers changed (its `patches/<id>.patch`, or its files once ejected): every test of that
 *   package, from its `tests/<kind>/` folders (`PACKAGE_TEST_FOLDERS`, the kinds the gate tiers
 *   collect);
 * - **the roles the app composes changed** (`apps/web/src/kit.ts`, where 1.0 keeps the role cells,
 *   and `packages/shared/src/units.ts`, `APP_ROLES`; only when a changed line there is about roles,
 *   `ROLE_LINE`: `kit.ts` also carries the database and the platform, whose changes select nothing): the app's conformance and scaffold tests
 *   over roles (`test-homes.mjs` `CONFORMANCE` and `SCAFFOLD`, the roles suites and the committed
 *   roles table), and the role pins of every package in the tiers (a package test that reads a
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
import { PACKAGE_MODES } from '../../packages/kit-tools/src/upgrade/ownership.mjs'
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

const APP_TESTS = Object.keys({ ...CONFORMANCE, ...SCAFFOLD })
const ROLE_TESTS = APP_TESTS.filter(f => /\/roles-[^/]*\.test\.tsx?$/.test(f))
const ROUTE_TESTS = APP_TESTS.filter(f => /\/route-conformance\.test\.tsx?$/.test(f))
const THEME_TESTS = APP_TESTS.filter(f => /\/(?:contrast|kit-tokens)\.test\.tsx?$/.test(f))

/** The packages a `.rocketflare.json` text gives to the app (`patch` or `eject`), sorted. */
export function ownedIds(manifestText) {
  let ownership = {}
  try {
    ownership = JSON.parse(manifestText ?? '{}')?.ownership ?? {}
  } catch {}
  return Object.entries(ownership)
    .filter(([key, r]) => !key.includes('/') && PACKAGE_MODES.includes(r?.mode))
    .map(([key]) => key)
    .sort()
}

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

/**
 * The tests an item's change brings into the gate, pure over the facts:
 * `{ web: string[], apps: string[], reasons: string[] }`. `web` are repo-relative test files and
 * folders for `pnpm test`; `apps` the other apps whose suite collects a package's `cli` or `evals`
 * tests; `reasons` one line per selection, for the message.
 * @param {string} root the worktree
 * @param {{ changed: readonly string[], ownedBefore: readonly string[], ownedNow: readonly string[], roleChange?: (file: string) => boolean }} facts
 */
export function selectItemTests(root, { changed, ownedBefore, ownedNow, roleChange = () => true }) {
  const web = new Set()
  const apps = new Set()
  const reasons = []
  const exists = f => existsSync(path.join(root, f))

  const packages = ownedNow.filter(
    id =>
      !ownedBefore.includes(id) ||
      changed.includes(`patches/${id}.patch`) ||
      changed.some(p => p.startsWith(`packages/${id}/`))
  )
  for (const id of packages) {
    const how = ownedBefore.includes(id) ? 'changed' : 'joins the gate'
    const kinds = PACKAGE_TEST_FOLDERS.filter(k => exists(`packages/${id}/tests/${k}`))
    if (!kinds.length) continue
    for (const k of kinds) {
      if (WEB_KINDS.includes(k)) web.add(`packages/${id}/tests/${k}`)
      else if (OTHER_APPS[k] && exists(OTHER_APPS[k])) apps.add(OTHER_APPS[k])
    }
    reasons.push(`${id} ${how} (patched or ejected): its tests (${kinds.join(', ')})`)
  }

  const pins = () => ownedNow.flatMap(id => rolePins(root, id))
  const roles = changed.filter(p => ROLE_FILES.includes(p) && roleChange(p))
  if (roles.length) {
    const files = [...ROLE_TESTS.filter(exists), ...pins()]
    for (const f of files) web.add(f)
    if (files.length) reasons.push(`the roles changed (${roles.join(', ')}): ${files.join(', ')}`)
  }
  const routes = changed.filter(p => p.startsWith(ROUTES_DIR) && /\.[cm]?[jt]sx?$/.test(p))
  if (routes.length) {
    const files = [...ROUTE_TESTS.filter(exists), ...pins()]
    for (const f of files) web.add(f)
    if (files.length) {
      reasons.push(
        `a scaffold route changed (${routes.slice(0, 3).join(', ')}${routes.length > 3 ? ', …' : ''}): ${files.join(', ')}`
      )
    }
  }
  const theme = changed.filter(p => p.startsWith('apps/web/src/') && p.endsWith('.css'))
  if (theme.length) {
    const files = THEME_TESTS.filter(exists)
    for (const f of files) web.add(f)
    if (files.length) reasons.push(`the theme changed (${theme.join(', ')}): ${files.join(', ')}`)
  }
  // A folder already selected covers the files in it.
  const folders = [...web].filter(p => !/\.test\.[cm]?[jt]sx?$/.test(p))
  const files = [...web].filter(p => !folders.some(d => p.startsWith(`${d}/`)))
  return { web: files.sort(), apps: [...apps].sort(), reasons }
}

/** The facts for `selectItemTests` from the worktree: HEAD's ownership against the tree's. */
export function itemTests(wt, changed) {
  const head = git(wt, ['show', 'HEAD:.rocketflare.json'])
  const now = existsSync(path.join(wt, '.rocketflare.json'))
    ? readFileSync(path.join(wt, '.rocketflare.json'), 'utf8')
    : null
  return selectItemTests(wt, {
    changed,
    ownedBefore: ownedIds(head.ok ? head.out : null),
    ownedNow: ownedIds(now),
    roleChange: file => roleLinesChanged(wt, file),
  })
}
