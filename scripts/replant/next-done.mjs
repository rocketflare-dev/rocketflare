/**
 * `replant done <worktree> <id>`: close one item of the loop. A command of its own rather than a
 * flag of `next`, because closing is the one step that commits, and it runs checks `next` never
 * needs; `next` stays a read (it only marks an item doing).
 *
 *   done <wt> <id> --note "<one line>" [--rung <rung>] [--also <id>]… [--files <path>]… [--nothing]
 *                  [--tests-failing "<reason>"]
 *       commit the worktree's changes as this item, after the checks below. The note is the
 *       item's intent in one line; it goes into the commit and the report.
 *   done <wt> <id> --deferred "<reason>"   set it aside (nothing may be uncommitted)
 *   done <wt> <id> --owner "<question>"    it waits on the app's owner (the same)
 *   done <wt> <id> --made-in <commit> --note "<one line>"
 *       the change is in an earlier commit: its files that are the item's checked as a close's,
 *       then the item recorded citing that commit, with no commit of its own
 *   done <wt> --batch <decisions.json>
 *       many closes at once (`doneBatch`): each decision checked as one close is, every changed
 *       file owned by exactly one decision, Biome and the kit tests once over the union, then ONE
 *       commit for the decisions that changed files (a `Replant-Item` and a `Replant-Closed`
 *       record per item), the others riding in it as records (none changed: no commit).
 *
 * The checks, cheap and decisive, before the commit:
 * - something changed, or `--nothing` says nothing was needed (and nothing changed);
 * - an edit to sealed code names its rung, and a scaffold, test, guidance or import item touched
 *   its own paths;
 * - Biome passes on the files changed;
 * - the kit tests the change touches pass (`./item-tests.mjs` selects them: a package's tests when
 *   the item edits one of its files, the roles suites and
 *   role pins for a role cell, the route conformance suite and role pins for a scaffold route, the
 *   theme floors for a stylesheet). `--tests-failing "<reason>"` closes the item anyway, the
 *   reason (the item whose change the failure belongs to) recorded in the commit and the report;
 *   `finish`'s gate still runs them.
 *
 * Before the checks, the units' `public-functions.json` is regenerated (`unit-doors.mjs`), so
 * every item's commit leaves it matching the units' source (the conformance test that reads it
 * fails otherwise, and no other step writes it).
 *
 * The commit carries `Replant-Item: <id>` (and one per `--also` id), `Replant-Rung` when given; a
 * deferred or owner item is an empty commit with `Replant-Deferred` / `Replant-Owner` and the
 * reason in its body, so `status` and the report rebuild from the branch alone. A close that
 * changes no file (`--nothing`, an obsolete close, `--made-in`) makes no commit: it is a record in
 * `closed.json` (`closed.mjs`) until the next commit carries it. Only the close's own files are
 * taken: another open item's (parallel work), and with `--scope` everything outside it, are left
 * unlinted, untested and uncommitted. Nothing is pushed. Kit repository only.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { otherTreeEnv } from '../lib/scratch-checkout.mjs'
import { dependencyOf, holdsSpecifier, importRefs } from './auto-close.mjs'
import { isLintTool } from './carry-config.mjs'
import {
  addClosed,
  closedLine,
  closedPathOf,
  closedRecord,
  closedTrailers,
  commitCarrying,
  foldClosed,
} from './closed.mjs'
import {
  consoleIo,
  EXIT,
  gateBiomeArgs,
  git,
  gitOut,
  parseArgs,
  realish,
  TRAILER,
} from './common.mjs'
import { itemTests } from './item-tests.mjs'
import {
  changedPaths,
  currentHome,
  groupOf,
  LOOP_TRAILER,
  linkedItems,
  loadLoop,
  orderedOpen,
  RUNGS,
  readInventory,
} from './next-lib.mjs'
import { stateDirOf, writeState } from './state.mjs'
import { ALLOW_DEFAULT_PORT, testPortCheck } from './test-port.mjs'

export const USAGE = `usage: node scripts/replant.mjs done <worktree> <id> --note "<one line>" [--rung <rung>] [--also <id>]… [--files <path>]… [--scope <path>]… [--nothing] [--tests-failing "<reason>"] [--allow-default-port]
       node scripts/replant.mjs done <worktree> <id> --made-in <commit> --note "<one line>" [--rung <rung>] [--also <id>]… [--files <path>]…
       node scripts/replant.mjs done <worktree> <id> --deferred "<reason>"
       node scripts/replant.mjs done <worktree> <id> --owner "<question>"
       node scripts/replant.mjs done <worktree> --batch <decisions.json> [--scope <path>]… [--allow-default-port]

Close one item: commit its changes as that item, after Biome on what changed and the kit tests
the change touches. A close that changes no file makes no commit: it is recorded in
.upgrade/replant-<version>/closed.json, and the next commit the loop makes carries it (its
Replant-Item trailer and its note), or finish's report commit. Never pushes.

  --note "<…>"      what was done, in one line (the commit and the report keep it)
  --rung <rung>     for an edit to sealed code: ${RUNGS.join(', ')}; scaffold for a scaffold
                    edit
  --also <id>       an item settled by the same change: linked (as next listed), sharing a file
                    with this one (one import line), or one whose files the change touches; one
                    already done (a test copy the tests step closed) is accepted and left as it is
  --files <path>    a file (or folder, as a batch decision's "files") outside the item's paths
                    where its change landed; repeat for more
  --scope <path>    take only the changed files under these paths (repeat for more): lint, test
                    and commit them, and leave the rest of the worktree as it is. Without it, a
                    close already leaves another open item's files alone (parallel work)
  --nothing         nothing was needed (with --note saying why); none of the item's files changed
  --made-in <commit>  the change is in an earlier commit of the branch already (made by hand, or
                    with another item): its files that are this item's are linted and their kit
                    tests run, then the item is recorded citing that commit, with no commit
  --tests-failing "<…>"  close it although the kit tests it brings into the gate fail: why
                    (the open item whose change they wait on); the commit and the report say so
  --allow-default-port  run the kit tests although apps/web/.env.test takes the test
                    database's port from a variable (\${TEST_DB_PORT:-<port>}) this shell does
                    not set: its default is meant. Without it, done names the host and port
                    before a run and refuses that case
  --deferred "<…>"  set the item aside, with the reason (a commit: nothing may be uncommitted)
  --owner "<…>"     the item waits on the app's owner, with the question to ask
  --batch <file>    close many items at once: a JSON array of { "id", "note", "rung"?,
                    "nothing"?, "tests-failing"?, "also"?: [ids], "files"?: [paths] }, each
                    checked as one close is. Every changed file belongs to exactly one decision:
                    its item's own paths, or the paths it names in "files" (any decision whose
                    change reaches a file outside its item's paths: a seam, a move, a plugin
                    check's fix); a file two items share goes in one decision with "also".
                    Biome and the kit tests run once over the union; any failure commits
                    nothing and names the items; one "tests-failing" covers every decision the
                    same failing test is attributed to. Then ONE commit for every decision that
                    changed files, a Replant-Item trailer per item; the decisions that changed
                    none ride in it as records (none changed: no commit, closed.json). A change
                    that deletes a file closes the open import items of that file with it`

const RUNG_VALUES = [...RUNGS, 'scaffold']

/** Run a command in the worktree: `{ ok, out }`. */
function run(wt, command, args, env = {}) {
  const r = spawnSync(command, args, {
    cwd: wt,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...otherTreeEnv(), FORCE_COLOR: '0', ...env },
  })
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

/** The units' public functions file, and the command that writes it, in the worktree. */
export const UNIT_DOORS = Object.freeze({
  file: 'apps/web/src/units/public-functions.json',
  bin: 'packages/kit-tools/bin/unit-doors.mjs',
})

/**
 * Write the units' public functions file again from the source (`unit-doors.mjs`), when the
 * worktree has the command: `{ changed, problem }`. A tree that does not parse yet (an item
 * half-done elsewhere) leaves the file as it is, said in `problem`; the gate's check names it.
 */
export function regenerateUnitDoors(wt) {
  if (!existsSync(path.join(wt, UNIT_DOORS.bin))) return { changed: false, problem: null }
  const before = existsSync(path.join(wt, UNIT_DOORS.file))
    ? readFileSync(path.join(wt, UNIT_DOORS.file), 'utf8')
    : null
  const r = run(wt, process.execPath, [UNIT_DOORS.bin])
  if (!r.ok) return { changed: false, problem: r.out.split('\n').slice(-3).join(' ') }
  const after = existsSync(path.join(wt, UNIT_DOORS.file))
    ? readFileSync(path.join(wt, UNIT_DOORS.file), 'utf8')
    : null
  return { changed: before !== after, problem: null }
}

/**
 * Run the kit tests an item brings into the gate (`itemTests`): `{ ran, failed, reasons }`, each
 * run `{ label, ok, out }`. Nothing to run: `ran` is empty.
 */
export function runItemTests(wt, changed) {
  const tests = itemTests(wt, changed)
  const ran = []
  // An edited package's own tests are named, as the gate collects them; an app-owned plugin package's
  // are collected by every run, and the variable cannot name it (`itemTests` leaves it out).
  const env = tests.packages.length ? { TEST_KIT_PACKAGES: tests.packages.join(',') } : {}
  const prefix = tests.packages.length ? `TEST_KIT_PACKAGES=${env.TEST_KIT_PACKAGES} ` : ''
  if (tests.web.length) {
    // Absolute paths: `pnpm test` resolves a path against the caller's directory.
    const r = run(wt, 'pnpm', ['test', ...tests.web.map(p => path.join(wt, p))], env)
    ran.push({ label: `${prefix}pnpm test ${tests.web.join(' ')}`, ...r })
  }
  for (const app of tests.apps) {
    ran.push({
      label: `${prefix}pnpm --filter ./${app} test`,
      ...run(wt, 'pnpm', ['--filter', `./${app}`, 'test'], env),
    })
  }
  return { ran, failed: ran.filter(r => !r.ok), reasons: tests.reasons }
}

/**
 * Before the kit tests of `changed` run: print the test database they reach, and refuse (nothing
 * run, nothing committed) when its port is the default of a variable this shell does not set
 * (`test-port.mjs`). True when the run may go ahead, or there is none.
 */
export function testRunMayStart(wt, changed, { allowDefault = false, io }) {
  const tests = itemTests(wt, changed)
  if (!tests.web.length && !tests.apps.length) return true
  const check = testPortCheck(wt, { command: 'done', allowDefault })
  if (check.line) io.log(check.line)
  if (check.problem) {
    io.warn(check.problem)
    return false
  }
  return true
}

/** Biome over the changed files it reads (the app's own config decides what it skips). */
const LINTABLE = /\.(m?[jt]sx?|json|jsonc|css)$/

/**
 * Whether closing `item` lints the whole tree, not only the changed files: a lint or format
 * tool's version item (`carry-config`'s `dependency`). A new version of the tool can fail a file
 * the item never touched (a suppression it no longer needs), which no other item holds.
 */
export function lintsWholeTree(item) {
  const name = item ? dependencyOf(item)?.name : null
  return typeof name === 'string' && isLintTool(name)
}

/**
 * What a close's Biome run checks: the whole tree (`.`) when any of `items` lints it
 * (`lintsWholeTree`), else the lintable files of `changed` that exist.
 */
export function lintPaths(wt, items, changed) {
  if (items.some(lintsWholeTree)) return ['.']
  return changed.filter(p => LINTABLE.test(p) && existsSync(path.join(wt, p)))
}

/**
 * Whether item path `p` covers `file`: the file itself, or a file under it when `p` is a folder,
 * written with a trailing `/` or not (the database item's `apps/web/migrations`: a path with a
 * file under it is a folder).
 */
export function pathCovers(p, file) {
  return p === file || file.startsWith(p.endsWith('/') ? p : `${p}/`)
}

/** The paths an item's change may be expected to touch. */
function ownPaths(item) {
  const s = item.source ?? {}
  // A plugin edit's package file (`detail.home`) is where it is re-made: an older state's item
  // names only the 0.x path.
  return new Set(
    [...(item.paths ?? []), s.home?.path, s.detail?.home?.path, s.moveTo, s.file, s.target].filter(
      Boolean
    )
  )
}

/**
 * The files an import item's specifier resolves to from its importer: the change that makes the
 * import resolve may be a new file there (a helper the test kit no longer exports, written beside
 * the test) rather than an edit of the importer. Relative and `@/` specifiers only.
 */
export function importTargets(item) {
  const s = item.source ?? {}
  if (!item.kind?.startsWith('import-') || !s.file || !s.specifier) return []
  const spec = s.specifier.replace(/\?.*$/, '')
  const base = spec.startsWith('.')
    ? path.posix.normalize(path.posix.join(path.posix.dirname(s.file), spec))
    : spec.startsWith('@/')
      ? `apps/web/src/${spec.slice(2)}`
      : null
  if (!base || base.startsWith('..')) return []
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/, '')
  const exts = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.d.ts']
  return [base, ...exts.map(e => `${stem}${e}`), ...exts.map(e => `${stem}/index${e}`)]
}

/**
 * Why `--also <other>` may not close with `item`, or null. It may when the same change settles it:
 * it is linked (a test or an import of the edit, as `next` listed), it shares a file with `item`
 * (two items on one import line, an edit and the leftover about the same file), or the change
 * touches one of its own files (an import that a sealed edit's change re-points).
 */
export function alsoProblem(item, other, { linked = [], changed = [] } = {}) {
  if (!other) return 'is not an item'
  // Done already (a test copy the tests step closed as mechanical): accepted when it is this
  // item's, and left as it is.
  const done = other.state === 'done'
  if (!done && other.state !== 'todo' && other.state !== 'doing')
    return `is not open (${other.state})`
  if (other.id === item.id) return 'is the item itself'
  if (linked.includes(other.id)) return null
  const mine = ownPaths(item)
  const theirs = ownPaths(other)
  if ([...theirs].some(p => mine.has(p))) return null
  if (changed.some(p => theirs.has(p))) return null
  if (done) return `is not open (${other.state}), and not this item's`
  return `is not settled by this change: not linked to ${item.id}, no file in common, and the change touches none of its files`
}

/**
 * Whether a changed file is one of `closing`'s: its items' own paths (a folder among them covers
 * the files under it), their imports' targets, or a path `files` declares.
 * @param {readonly import('./state.mjs').Item[]} items
 * @param {readonly string[]} closing
 * @param {readonly string[]} [files]
 */
export function claimedBy(items, closing, files = []) {
  const ids = new Set(closing)
  const own = new Set()
  for (const i of items)
    if (ids.has(i.id)) for (const p of [...ownPaths(i), ...importTargets(i)]) own.add(p)
  const dirs = [...own].filter(p => p.endsWith('/'))
  return p => own.has(p) || dirs.some(d => pathCovers(d, p)) || files.some(f => pathCovers(f, p))
}

/**
 * The changed files a close takes (`mine`) and those it leaves (`left`): with `scope`, every file
 * outside it (and outside `files`) is left; without, the files another open item names as its own
 * (a file of its paths, never a folder: parallel work on that item) are left, unless the closing
 * items claim them too or one of them is a phase (`phase:rewrite`), which takes every change.
 * What is left is neither linted, tested nor committed.
 * @param {readonly import('./state.mjs').Item[]} items
 * @param {readonly string[]} closing
 * @param {readonly string[]} changed
 * @param {{ files?: readonly string[], scope?: readonly string[] }} [options]
 */
export function scopeChanges(items, closing, changed, { files = [], scope = [] } = {}) {
  const ours = claimedBy(items, closing, files)
  const ids = new Set(closing)
  const theirs = new Set()
  // A phase (the rewriter's writes, a step's) takes every change: its writes are its work, and the
  // items it opened are reviews of files it already wrote, not parallel work on them. Left behind,
  // they would belong to no item, and `next` refuses those.
  const phase = items.some(i => ids.has(i.id) && i.kind === 'phase')
  if (!scope.length && !phase) {
    for (const i of items) {
      if ((i.state !== 'todo' && i.state !== 'doing') || ids.has(i.id)) continue
      for (const p of [...ownPaths(i), ...importTargets(i)]) if (!p.endsWith('/')) theirs.add(p)
    }
  }
  const mine = []
  const left = []
  for (const p of changed) {
    const take = scope.length
      ? scope.some(s => pathCovers(s, p)) || files.some(f => pathCovers(f, p))
      : ours(p) || !theirs.has(p)
    ;(take ? mine : left).push(p)
  }
  return { mine, left }
}

/**
 * The commit `ref` names, when it is on the replant branch after the plant: `{ sha, files,
 * deleted }` (the paths it changed against its first parent, and those it deleted) or `{ problem }`.
 */
export function madeInChange(state, wt, ref) {
  const sha = git(wt, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).out.trim()
  if (!sha) return { problem: 'names no commit' }
  if (!git(wt, ['merge-base', '--is-ancestor', sha, 'HEAD']).ok)
    return { problem: `${sha.slice(0, 12)} is not on the replant branch` }
  const plant = state.phases?.find(p => p.id === 'plant')?.commit
  if (plant && (sha === plant || !git(wt, ['merge-base', '--is-ancestor', plant, sha]).ok))
    return { problem: `${sha.slice(0, 12)} is not after the plant` }
  const diff = git(wt, ['diff', '--name-status', '--no-renames', '-z', `${sha}^`, sha])
  if (!diff.ok) return { problem: `its change cannot be read: ${diff.err.trim()}` }
  const parts = diff.out.split('\0').filter(Boolean)
  const files = []
  const deleted = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    files.push(parts[i + 1])
    if (parts[i] === 'D') deleted.push(parts[i + 1])
  }
  if (files.length === 0) return { problem: `${sha.slice(0, 12)} changed no file` }
  return { sha, files, deleted }
}

/**
 * The files of a grouped import item (a `plugin-convert-left` listing its sites, `importRefs`
 * more than one) that still import its specifier, at their homes now. One fix settles every site,
 * so a close that changed one of them leaves the rest: the item closes only when this is empty.
 * `read(path)` gives a worktree file's text (null when absent).
 */
export function groupSitesLeft(item, homeOf, read) {
  const refs = importRefs(item)
  if (refs.length < 2) return []
  const left = []
  for (const r of refs) {
    const home = homeOf(r.file)
    const text = home ? read(home) : null
    if (text !== null && holdsSpecifier(text, r.specifier) && !left.includes(home)) left.push(home)
  }
  return left
}

/** Why a grouped import item may not close: some of its sites still import it. Null otherwise. */
const groupProblem = (state, wt, item) => {
  const left = groupSitesLeft(
    item,
    f => currentHome(state, wt, f),
    f => {
      try {
        return readFileSync(path.join(wt, f), 'utf8')
      } catch {
        return null
      }
    }
  )
  if (!left.length) return null
  const spec = importRefs(item)[0].specifier
  return `${item.id} is one fix at ${importRefs(item).length} sites, and ${left.length} still import '${spec}' (${left.slice(0, 5).join(', ')}${left.length > 5 ? ', …' : ''}): change every site before it closes`
}

/**
 * The open import items (the rewriter's `import-*`, `plugin-rewrite`, `plugin-convert-left`)
 * whose importing file is among `deleted`: a change that drops a file (a `former-kit` leftover
 * removed) settles them with it, so they close in the same commit. `exclude`: ids already closing.
 * `stillHeld(ref)`: whether the change's surviving files still import `ref.specifier` — a file
 * moved (`git mv`, a `move` or `seam` rung) took its import with it, so the item stays open.
 * @param {readonly import('./state.mjs').Item[]} items
 * @param {readonly string[]} deleted
 * @param {ReadonlySet<string>} [exclude]
 * @param {(ref: { file: string, specifier: string }) => boolean} [stillHeld]
 */
export function droppedImportItems(items, deleted, exclude = new Set(), stillHeld = () => false) {
  if (!deleted.length) return []
  const gone = new Set(deleted)
  const dropped = r => gone.has(r.file) && !stillHeld(r)
  return items.filter(i => {
    if (i.state !== 'todo' && i.state !== 'doing') return false
    if (exclude.has(i.id)) return false
    const refs = importRefs(i)
    if (!refs.length) return false
    // Every file of a grouped item gone; the one file of any other.
    if (refs.length > 1) return refs.every(dropped)
    const seen = i.importSeen?.file
    return dropped(refs[0]) || (seen ? dropped({ ...refs[0], file: seen }) : false)
  })
}

/**
 * `stillHeld` for `droppedImportItems`: whether any of `files` that still exists imports the
 * specifier (the moved file at its new path, or anything else the change kept).
 */
const heldIn = (wt, files) => {
  const texts = files.flatMap(f => {
    try {
      return [readFileSync(path.join(wt, f), 'utf8')]
    } catch {
      return []
    }
  })
  return ref => texts.some(t => holdsSpecifier(t, ref.specifier))
}

/**
 * The worktree files a test run could not load, from its output: a transform plugin's error (Vite
 * prints `Plugin: <name>` and `File: <path>`, the package-boundary plugin among them), a module it
 * failed to load or resolve from a file. Worktree-relative, sorted.
 */
export function unloadableFiles(wt, out) {
  const roots = [...new Set([path.resolve(wt), realish(wt)])]
  const rel = f => {
    const clean = f.replace(/:\d+(?::\d+)?$/, '').replace(/[?#].*$/, '')
    if (!path.isAbsolute(clean)) return clean.startsWith('..') ? null : clean
    for (const r of roots) {
      const x = path.relative(r, clean)
      if (!x.startsWith('..') && !path.isAbsolute(x)) return x.split(path.sep).join('/')
    }
    return null
  }
  const files = new Set()
  const add = f => {
    const r = f ? rel(f) : null
    if (r) files.add(r)
  }
  for (const m of out.matchAll(/^\s*Plugin: \S+\s*\n\s*File: (\S+)/gm)) add(m[1])
  for (const m of out.matchAll(
    /Failed to load url \S+ \(resolved id: [^)]*\) in (\S+?)\.?(?:\s|$)/g
  ))
    add(m[1])
  for (const m of out.matchAll(/Failed to resolve import "[^"]+" from "([^"]+)"/g)) add(m[1])
  // Node's own resolver: a module or package a file imports is not there (a plugin package's
  // dependency not installed, a path that moved).
  for (const m of out.matchAll(
    /Cannot find (?:module|package) '[^']+' imported from '?([^'\s]+)'?/g
  ))
    add(m[1])
  return [...files].sort()
}

/**
 * The folders of the units a run's output names in an error thrown while the app's UI assembly
 * is built (`NavSourceError: the unit '<id>': …`, kit-ui's check of each unit's nav sources at
 * preload): the unit's domain folder and its plugin package, worktree-relative.
 */
export function unitFoldersNamed(out) {
  const folders = new Set()
  for (const m of String(out ?? '').matchAll(/NavSourceError: the unit '([a-z0-9-]+)'/g)) {
    folders.add(`apps/web/src/${m[1]}/`)
    folders.add(`packages/plugin-${m[1]}/`)
  }
  return [...folders]
}

/** Which open item, outside `closing`, has a path inside `folder`. Null when none does. */
function itemInside(items, folder, closing = new Set()) {
  return (
    items.find(
      i =>
        (i.state === 'todo' || i.state === 'doing') &&
        !closing.has(i.id) &&
        [...ownPaths(i)].some(p => p.startsWith(folder) || pathCovers(p, folder))
    ) ?? null
  )
}

/**
 * Which open item, outside `closing`, holds `file`: one whose paths name it (a folder ending in
 * `/` covers the files under it). Null when none does.
 */
export function itemHolding(items, file, closing = new Set()) {
  return (
    items.find(i => {
      if (i.state !== 'todo' && i.state !== 'doing') return false
      if (closing.has(i.id)) return false
      return [...ownPaths(i)].some(p => pathCovers(p, file))
    }) ?? null
  )
}

/**
 * A run's failures, one per vitest `FAIL` line: the test file, whether the line names a test (`file
 * > test`: the file loaded and a test in it failed) and the output up to the next `FAIL` line.
 */
export function failureBlocks(out) {
  const lines = String(out ?? '').split('\n')
  const blocks = []
  for (const line of lines) {
    const m = /\bFAIL\b/.test(line)
      ? line.match(/([\w@./-]+\.(?:test|spec)\.[cm]?[jt]sx?)(.*)$/)
      : null
    if (m) blocks.push({ file: m[1], test: /^\s*>/.test(m[2]), text: [line] })
    else if (blocks.length) blocks.at(-1).text.push(line)
  }
  // Vitest prints one error under every file it failed alike (a module that does not load fails
  // each test file that reaches it): a FAIL line with no text of its own shares the next one's.
  const merged = blocks.map(b => ({ ...b, text: b.text.join('\n') }))
  for (let i = merged.length - 2; i >= 0; i--) {
    const own = merged[i].text.split('\n').slice(1).join('\n').trim()
    if (!own && !merged[i].test)
      merged[i].text = `${merged[i].text.split('\n')[0]}\n${merged[i + 1].text}`
  }
  return merged
}

/**
 * A failing run attributed to the open items whose files did not load: the reason `--tests-failing`
 * would give, or null when the failure is the change's own. Only when every failure is explained:
 * a test that ran and failed (`FAIL file > test`, an assertion) never is, and a test file that
 * failed to load is only when its own error names a file another open item holds.
 */
export function loadFailureReason(wt, items, run, closing) {
  const heldBy = text => [
    ...unloadableFiles(wt, text).flatMap(f => {
      const holder = itemHolding(items, f, closing)
      return holder ? [`${holder.id} (${f})`] : []
    }),
    ...unitFoldersNamed(text).flatMap(f => {
      const holder = itemInside(items, f, closing)
      return holder ? [`${holder.id} (${f})`] : []
    }),
  ]
  const blocks = failureBlocks(run.out)
  if (blocks.some(b => b.test)) return null
  if (blocks.some(b => heldBy(b.text).length === 0)) return null
  const held = [...new Set(heldBy(run.out))]
  if (held.length === 0) return null
  return `${held.join(', ')}: its file does not load (a transform or module error) or its unit's UI assembly throws at preload, so the tests that reach it fail until it is settled; finish's gate runs them again`
}

/** The changed paths that are no longer in the worktree: deleted by the change. */
const deletedOf = (wt, changed) => changed.filter(p => !existsSync(path.join(wt, p)))

/**
 * Which decisions the failing kit tests are attributed to, and whether each is covered: `{
 * failingOf: Map<id, { labels, reason }>, refused: Decision[] }`. Each failing test file of a run
 * (`failingTestFiles`; the whole run when it names none) is attributed on its own, through
 * `blameOf(run, file)`: it is covered when any decision it is attributed to gives
 * `"tests-failing"`, and that reason covers every decision the same file is attributed to (a
 * package's test that several of the batch's edits reach waits on one other item, said once). A
 * failing file attributed to none refuses the whole batch; one no reason covers refuses its own.
 * @param {readonly { id: string, testsFailing?: string }[]} decisions
 * @param {readonly { label: string, out: string }[]} failed
 * @param {(run: { label: string, out: string }, file: string | null) => readonly { id: string, testsFailing?: string }[]} blameOf
 */
export function coverFailures(decisions, failed, blameOf) {
  const failingOf = new Map()
  const refused = new Set()
  for (const r of failed) {
    const files = failingTestFiles(r.out)
    for (const file of files.length ? files : [null]) {
      const blamed = blameOf(r, file)
      if (blamed.length === 0) {
        for (const d of decisions) refused.add(d)
        continue
      }
      const reason = blamed.find(d => d.testsFailing)?.testsFailing
      if (!reason) {
        for (const d of blamed) refused.add(d)
        continue
      }
      for (const d of blamed) {
        const cur = failingOf.get(d.id) ?? { labels: [], reason: d.testsFailing ?? reason }
        if (!cur.labels.includes(r.label)) cur.labels.push(r.label)
        failingOf.set(d.id, cur)
      }
    }
  }
  return { failingOf, refused: [...refused] }
}

/**
 * One close's commit message: the note as the subject, what it closed, and the trailers
 * (`Replant-Item` per id, `Replant-Rung`, `Replant-Tests-Failing`). `failing`: `{ labels, reason }`
 * when it closes with kit tests failing.
 */
export function closeMessage({
  version,
  item,
  also = [],
  dropped = [],
  note,
  rung,
  nothing,
  doors,
  failing,
}) {
  const failingNote = failing
    ? [`Kit tests left failing (${failing.labels.join('; ')}): ${failing.reason.trim()}`, '']
    : []
  return [
    `Replant ${version}: ${note.trim()}`,
    '',
    `${item.kind} ${item.id}${rung ? `, rung ${rung}` : ''}${nothing ? ', nothing needed' : ''}.`,
    ...(also.length ? [`Settled with it: ${also.join(', ')}.`] : []),
    ...(dropped.length
      ? [
          `Closed with the file(s) it deletes (their imports went with them): ${dropped.join(', ')}.`,
        ]
      : []),
    ...(doors ? [`${UNIT_DOORS.file} regenerated.`] : []),
    '',
    ...failingNote,
    ...[item.id, ...also, ...dropped].map(i => `${TRAILER.item}: ${i}`),
    ...(rung ? [`${LOOP_TRAILER.rung}: ${rung}`] : []),
    ...(failing ? [`${LOOP_TRAILER.testsFailing}: ${failing.reason.trim()}`] : []),
    '',
  ].join('\n')
}

/**
 * A batch's one commit, when two or more of its decisions changed files: a line per item, and
 * `Replant-Item` and `Replant-Closed` (its note, rung, files) per item, so the report reads each
 * item's own close back (`closed.mjs`).
 */
export function batchMessage({ version, records, doors = false, failingOf = new Map() }) {
  const acting = records.filter(r => r.files)
  const failing = [...failingOf.entries()]
  return [
    `Replant ${version}: ${records.length} item(s) closed in one batch, ${acting.length} with a change`,
    '',
    ...records.map(closedLine),
    ...(doors ? ['', `${UNIT_DOORS.file} regenerated.`] : []),
    ...(failing.length
      ? [
          '',
          ...failing.map(
            ([id, f]) =>
              `Kit tests left failing for ${id} (${f.labels.join('; ')}): ${f.reason.trim()}`
          ),
        ]
      : []),
    '',
    ...closedTrailers(records),
    '',
  ].join('\n')
}

/** A test file: under a `tests/` folder, or named `*.test.*` / `*.spec.*`. */
const TEST_PATH = /(?:^|\/)tests?\/|\.(?:test|spec)\.[cm]?[jt]sx?$/

/** The test items about a copy of a kit test (never the app's own test, nor its extracted blocks). */
const KIT_TEST_KINDS = new Set([
  'test-reconcile',
  'test-with-edit',
  'test-decide',
  'test-remainder',
  'test-deleted-returns',
  'test-unknown-home',
])

/**
 * Whether a path is a copy of a kit test, which `--rung obsolete` may delete: a path of a test
 * item about one (`KIT_TEST_KINDS`), a test file the kit had at the pin (the inventory's record
 * of it is not the app's own), or one an earlier kit release had (`formerKit`: an old upgrade
 * left it, so it is the kit's leftover, not the app's own test).
 * @param {readonly import('./state.mjs').Item[]} items
 * @param {{ files?: readonly { path: string, class: string, formerKit?: unknown }[] } | null} [report]
 */
export function kitTestCopies(items, report = null) {
  const copies = new Set()
  for (const i of items)
    if (KIT_TEST_KINDS.has(i.kind)) for (const p of i.paths ?? []) copies.add(p)
  for (const f of report?.files ?? []) {
    const kitHadIt =
      ['identical', 'edited', 'test', 'deleted'].includes(f.class) ||
      (f.class === 'own' && Boolean(f.formerKit))
    if (kitHadIt && TEST_PATH.test(f.path)) copies.add(f.path)
  }
  return p => copies.has(p)
}

/**
 * The folders of a decision's `"files"` that claim too much: a folder must be inside one of the
 * item's own folder paths, or name a package (`packages/<name>/`, or a folder in one). Anything
 * wider (`apps/`) would count any change under it as the item's own, and claim every file no
 * other decision names: name the files instead.
 */
export function wideFolders(item, files = []) {
  const dirs = [...ownPaths(item)].filter(p => p.endsWith('/'))
  return files.filter(
    f => f.endsWith('/') && !/^packages\/[^/]+\//.test(f) && !dirs.some(d => f.startsWith(d))
  )
}

/**
 * Why the close is refused, or null. `kitTestCopy`: whether a path is a copy of a kit test
 * (`kitTestCopies`), the only files an obsolete close may delete.
 */
export function closeProblem(
  item,
  { changed, nothing, rung, files = [], deleted = [], kitTestCopy = () => false }
) {
  if (nothing && changed.length) {
    return `--nothing, but the worktree has changes: ${changed.slice(0, 5).join(', ')}`
  }
  if (!nothing && changed.length === 0) {
    return 'nothing changed: make the change, or close it with --nothing and a --note saying why nothing was needed'
  }
  const wide = wideFolders(item, files)
  if (wide.length) {
    return `"files" names ${wide.join(', ')}, a folder outside this item's paths: name the files the change landed in (a folder only inside the item's own, or a package's: packages/<name>/)`
  }
  const sealed = item.kind === 'edit-sealed' || item.kind === 'edit-gone'
  if (sealed && !rung) return `an edit to sealed code names its rung: --rung <${RUNGS.join('|')}>`
  // Obsolete changes nothing, with one exception: the app's own copies of kit tests that 1.0's
  // tests already cover are deleted with it (keeping them would run the 0.x behaviour's tests).
  const gone = new Set(deleted)
  const dropsTestCopies =
    changed.length > 0 && changed.every(p => gone.has(p) && TEST_PATH.test(p) && kitTestCopy(p))
  if (rung === 'obsolete' && !nothing && !dropsTestCopies) {
    return "obsolete means 1.x already does it: nothing to change (--nothing; or deleting only the app's copies of kit tests 1.x covers), or it is another rung"
  }
  // A seam or a move puts the change in another file by definition (the app's nav, a domain's
  // slot, the file the code moved to): only the other rungs must touch the item's own paths.
  const mustTouch =
    !nothing &&
    !sealed &&
    rung !== 'seam' &&
    rung !== 'move' &&
    rung !== 'obsolete' &&
    ['scaffold', 'test', 'guidance', 'import'].includes(groupOf(item)) &&
    item.paths?.length
  if (mustTouch) {
    const own = new Set([...ownPaths(item), ...importTargets(item)])
    // A path the decision declares in "files" is where its change landed (a scaffold edit whose
    // change is a kit package's, a guidance file convert moved): it counts as the item's own.
    const declared = p => files.some(f => pathCovers(f, p))
    if (!changed.some(p => own.has(p) || declared(p))) {
      return `none of this item's paths changed (${[...own].join(', ')}): its change is elsewhere, so it is another item's (when it is this item's change, landed in another file, name that file in the decision's "files")`
    }
  }
  return null
}

/**
 * The test files a failing run names (vitest's `FAIL` lines), sorted and once each: the tail of
 * the output alone loses them when many fail.
 */
export function failingTestFiles(out) {
  const files = new Set()
  for (const line of String(out ?? '').split('\n')) {
    if (!/\bFAIL\b/.test(line)) continue
    for (const m of line.matchAll(/([\w@./-]+\.(?:test|spec)\.[cm]?[jt]sx?)/g)) files.add(m[1])
  }
  return [...files].sort()
}

/** The distinct error lines of a run's output (`Error: …`, `AssertionError: …`), at most `max`. */
export function errorLines(out, max = 10) {
  const seen = new Set()
  for (const line of String(out ?? '').split('\n')) {
    const m = /^\s*((?:[A-Z]\w*)?Error(?:\s*\[[^\]]*\])?: .*)$/.exec(line)
    if (m) seen.add(m[1].length > 300 ? `${m[1].slice(0, 299)}…` : m[1])
  }
  return [...seen].slice(0, max)
}

/**
 * A failed run for the message: its failing test files (the first 20), the distinct errors, then
 * the output's tail. A module that does not load fails every file that reaches it, and vitest
 * prints its error once, above the list: the errors line keeps it in view of a `| tail`.
 */
export const failedRunText = r => {
  const files = failingTestFiles(r.out)
  const errors = errorLines(r.out)
  return [
    `${r.label}:`,
    ...(files.length
      ? [
          `failing test files (${files.length}):`,
          ...files.slice(0, 20).map(f => `  ${f}`),
          ...(files.length > 20 ? [`  … and ${files.length - 20} more`] : []),
        ]
      : []),
    ...(errors.length ? [`errors (${errors.length}):`, ...errors.map(e => `  ${e}`)] : []),
    // A plugin package's manifest lists the kit members its code imports (`uses`): a change that
    // adds one (a test's import too) leaves it behind until the package is exported again.
    ...(/pnpm plugin export\b/.test(r.out)
      ? [
          "the run names `pnpm plugin export`: a kit import this change added (a test's too) is not in that package's plugin.json `uses` yet. Run the command it names in the worktree and put plugin.json (and release.json when it changed) in this change (a decision's \"files\" when the item's paths do not hold them).",
        ]
      : []),
    'the output, last 40 lines:',
    r.out.split('\n').slice(-40).join('\n'),
  ].join('\n')
}

/**
 * The whole output of the failed runs, written beside the state (`done-tests.log`, git-ignored
 * with it): its path, which the refusal names last.
 */
function writeTestLog(state, wt, failed) {
  const file = path.join(stateDirOf(wt, state.release.version), 'done-tests.log')
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, failed.map(r => `${r.label}\n\n${r.out}\n`).join('\n'))
  return file
}

export async function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, {
    values: [
      'note',
      'rung',
      'deferred',
      'owner',
      'also',
      'files',
      'scope',
      'tests-failing',
      'batch',
      'made-in',
    ],
    flags: ['nothing', ALLOW_DEFAULT_PORT],
  })
  // `--also`, `--files` and `--scope` repeat: parseArgs keeps the last, so collect them here.
  const also = []
  const files = []
  const scope = []
  for (let i = 0; i < argv.length; i++) {
    for (const [flag, list] of [
      ['--also', also],
      ['--files', files],
      ['--scope', scope],
    ]) {
      if (argv[i] === flag && argv[i + 1]) list.push(argv[++i])
      else if (argv[i].startsWith(`${flag}=`)) list.push(argv[i].slice(flag.length + 1))
    }
  }
  if (parsed.error) {
    io.warn(`replant done: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.values.batch !== undefined) {
    const others = ['note', 'rung', 'deferred', 'owner', 'tests-failing', 'made-in'].filter(
      k => parsed.values[k] !== undefined
    )
    if (
      parsed.positional.length !== 1 ||
      others.length ||
      also.length ||
      files.length ||
      parsed.flags.nothing
    ) {
      io.warn(
        `replant done: --batch takes the worktree and the decisions file only (each decision holds its own note, rung, nothing, tests-failing, also, files)\n\n${USAGE}`
      )
      return EXIT.usage
    }
    return doneBatch(realish(parsed.positional[0]), parsed.values.batch, io, {
      allowDefault: Boolean(parsed.flags[ALLOW_DEFAULT_PORT]),
      scope: scope.map(f => f.replace(/^\.\//, '')),
    })
  }
  const [wtArg, id] = parsed.positional
  if (!wtArg || !id || parsed.positional.length !== 2) {
    io.warn(`replant done: name the worktree and the item\n\n${USAGE}`)
    return EXIT.usage
  }
  const { note, rung, deferred, owner } = parsed.values
  const madeInArg = parsed.values['made-in']
  let testsFailing = parsed.values['tests-failing']
  const modes = [note !== undefined, deferred !== undefined, owner !== undefined].filter(Boolean)
  if (modes.length !== 1) {
    io.warn(`replant done: give exactly one of --note, --deferred, --owner\n\n${USAGE}`)
    return EXIT.usage
  }
  if (testsFailing !== undefined && note === undefined) {
    io.warn('replant done: --tests-failing goes with --note: an item set aside commits no change')
    return EXIT.usage
  }
  if (madeInArg !== undefined && (note === undefined || parsed.flags.nothing || scope.length)) {
    io.warn(
      'replant done: --made-in goes with --note, never with --nothing or --scope: it names the commit that holds the change'
    )
    return EXIT.usage
  }
  for (const [flag, v] of [
    ['note', note],
    ['deferred', deferred],
    ['owner', owner],
    ['tests-failing', testsFailing],
  ]) {
    if (v !== undefined && (v.trim().length < 8 || /[\r\n]/.test(v))) {
      io.warn(`replant done: --${flag} is one line of at least a few words`)
      return EXIT.usage
    }
  }
  if (rung && !RUNG_VALUES.includes(rung)) {
    io.warn(`replant done: --rung is one of ${RUNG_VALUES.join(', ')}`)
    return EXIT.usage
  }
  const loaded = loadLoop(realish(wtArg), { intake: false })
  if (loaded.problem) {
    io.warn(`replant done: ${loaded.problem}`)
    return EXIT.refused
  }
  const { state, wt } = loaded
  const item = state.items.find(i => i.id === id)
  if (!item) {
    io.warn(`replant done: no item ${id} (\`status\` lists them)`)
    return EXIT.refused
  }
  if (item.state === 'done') {
    io.warn(
      `replant done: ${id} is already done ${item.commit ? `in ${item.commit.slice(0, 12)}` : '(recorded in closed.json)'}`
    )
    return EXIT.refused
  }
  const allChanged = changedPaths(wt)
  const linked = linkedItems(state, item, { done: true }).map(i => i.id)
  // A test or import the tests step (or another close) already closed needs no closing again:
  // `--also` accepts it, and it is left as it is.
  const alsoOpen = also.filter(a => {
    const st = state.items.find(i => i.id === a)?.state
    return st !== 'done'
  })
  const alsoDone = also.filter(a => !alsoOpen.includes(a))
  // The close's own changes: another open item's files (parallel work) and, with --scope, every
  // file outside it are left as they are, unlinted, untested, uncommitted.
  const scoped = scopeChanges(state.items, [id, ...alsoOpen], allChanged, {
    files: files.map(f => f.replace(/^\.\//, '')),
    scope: scope.map(f => f.replace(/^\.\//, '')),
  })
  let changed = scoped.mine
  for (const a of also) {
    const problem = alsoProblem(item, state.items.find(i => i.id === a) ?? null, {
      linked,
      changed,
    })
    if (problem) {
      io.warn(
        `replant done: --also ${a} ${problem}${linked.length ? ` (linked: ${linked.join(', ')})` : ''}. An item another one settled closes on its own: \`done <wt> ${a} --nothing --note "settled by ${id}"\` after this one.`
      )
      return EXIT.refused
    }
  }
  // A file git ignores (the untracked `.dev.vars`) is never committed: placing it is the change.
  const ignoredPlaced = (item.paths ?? []).filter(
    p => existsSync(path.join(wt, p)) && git(wt, ['check-ignore', '-q', '--', p]).ok
  )

  if (deferred !== undefined || owner !== undefined) {
    if (allChanged.length) {
      io.warn(
        `replant done: the worktree has uncommitted changes (${allChanged.slice(0, 5).join(', ')}): an item set aside leaves none. Undo this item's changes (\`git checkout -- <path>\`, \`git clean -f <path>\`) first.`
      )
      return EXIT.refused
    }
    const [trailer, label, text] =
      deferred !== undefined
        ? [LOOP_TRAILER.deferred, 'Reason', deferred]
        : [LOOP_TRAILER.owner, 'Question', owner]
    const message = [
      `Replant ${state.release.version}: ${id} ${deferred !== undefined ? 'set aside' : 'waits on the owner'}`,
      '',
      `${label}: ${text.trim()}`,
      '',
      `${trailer}: ${id}`,
      '',
    ].join('\n')
    commitCarrying(wt, state.release.version, message, m =>
      gitOut(wt, ['commit', '--no-verify', '-q', '--allow-empty', '-F', '-'], { input: m })
    )
    const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
    Object.assign(item, {
      state: deferred !== undefined ? 'deferred' : 'owner',
      reason: text.trim(),
      commit: sha,
    })
    state.head = sha
    writeState(state)
    io.log(
      `${id}: ${item.state} (${sha.slice(0, 12)}). ${orderedOpen(state.items).length} open item(s) left; \`next\` moves on.`
    )
    return EXIT.ok
  }

  // `--made-in <sha>`: the change is in an earlier commit already; this close checks it and
  // records it, citing that commit, and commits nothing.
  let madeIn = null
  if (madeInArg !== undefined) {
    const made = madeInChange(state, wt, madeInArg)
    if (made.problem) {
      io.warn(`replant done: ${id}: --made-in ${madeInArg}: ${made.problem}`)
      return EXIT.refused
    }
    const own = claimedBy(
      state.items,
      [id, ...alsoOpen],
      files.map(f => f.replace(/^\.\//, ''))
    )
    const mine = made.files.filter(own)
    if (mine.length === 0) {
      io.warn(
        `replant done: ${id}: none of the files ${made.sha.slice(0, 12)} changed is this item's (${made.files.slice(0, 5).join(', ')}${made.files.length > 5 ? ', …' : ''}): name the ones that are with --files`
      )
      return EXIT.refused
    }
    madeIn = { ...made, mine }
    changed = mine
  }

  for (const it of [
    ...(parsed.flags.nothing ? [] : [item]),
    ...alsoOpen.map(a => state.items.find(i => i.id === a)).filter(Boolean),
  ]) {
    const left = groupProblem(state, wt, it)
    if (left) {
      io.warn(`replant done: ${id}: ${left}`)
      return EXIT.refused
    }
  }
  const problem = closeProblem(item, {
    // A git-ignored file placed (the untracked `.dev.vars`) is the change of a plain close; with
    // --nothing it is no change either way: it is never committed.
    changed: changed.length || parsed.flags.nothing ? changed : ignoredPlaced,
    nothing: Boolean(parsed.flags.nothing),
    rung,
    files: files.map(f => f.replace(/^\.\//, '')),
    deleted: madeIn ? madeIn.deleted.filter(p => changed.includes(p)) : deletedOf(wt, changed),
    kitTestCopy: kitTestCopies(state.items, readInventory(state).report),
  })
  if (problem) {
    io.warn(`replant done: ${id}: ${problem}`)
    return EXIT.refused
  }
  // The units' public functions follow the source the item changed (an own domain's `public.ts`,
  // an import of one, a carried unit): written here so no item leaves the file behind. A close
  // that commits nothing leaves them to the next one that does.
  const doors =
    changed.length && !madeIn ? regenerateUnitDoors(wt) : { changed: false, problem: null }
  if (doors.problem) {
    io.warn(
      `replant done: ${id}: ${UNIT_DOORS.file} not regenerated (the source does not read yet: ${doors.problem}); a later item's close writes it`
    )
  }
  if (doors.changed && !changed.includes(UNIT_DOORS.file)) changed = [...changed, UNIT_DOORS.file]
  const lintable = lintPaths(wt, [item], changed)
  if (lintable.length) {
    const biome = path.join(wt, 'node_modules', '.bin', 'biome')
    const lint = existsSync(biome)
      ? run(wt, biome, gateBiomeArgs(wt, lintable))
      : { ok: false, out: 'no Biome in the worktree: run `pnpm install` there' }
    if (!lint.ok) {
      io.warn(
        `replant done: ${id}: Biome finds problems in ${lintable[0] === '.' ? 'the tree (this item changes a lint tool, so the whole tree is linted as the gate does)' : 'the changed files'} (\`pnpm exec biome check --write ${lintable.join(' ')}\` fixes the formatting):`,
        lint.out.split('\n').slice(-30).join('\n')
      )
      return EXIT.refused
    }
  }
  // The kit tests this change brings into the app's gate: run now, not found by `finish`.
  if (
    !testRunMayStart(wt, changed, { allowDefault: Boolean(parsed.flags[ALLOW_DEFAULT_PORT]), io })
  )
    return EXIT.refused
  const tests = runItemTests(wt, changed)
  if (tests.ran.length) {
    io.log(
      `${id}: the kit tests this change brings into the gate:`,
      ...tests.reasons.map(r => `  ${r}`),
      ...tests.ran.map(r => `  ${r.ok ? 'passed' : 'FAILED'}: ${r.label}`)
    )
  }
  // A run that fails only because another open item's file does not load is that item's.
  if (tests.failed.length && testsFailing === undefined) {
    const closing = new Set([id, ...alsoOpen])
    const reasons = tests.failed.map(r => loadFailureReason(wt, state.items, r, closing))
    if (reasons.every(Boolean)) {
      testsFailing = [...new Set(reasons)].join('; ')
      io.log(`${id}: the failing kit tests are attributed to another open item: ${testsFailing}`)
    }
  }
  if (tests.failed.length && testsFailing === undefined) {
    // The details on stdout with the run's report, the verdict alone and last on stderr: either
    // stream through a pipe reads on its own (#375).
    io.log(...tests.failed.map(failedRunText))
    io.warn(
      `replant done: ${id}: refused, nothing committed: kit tests this change brings into the gate fail (above). Carry each failure's intent (into this package's edit, a waiver the suite allows, the regenerated roles table), or, when a failure waits on another open item's change, close with --tests-failing "<that item and why>". The api suites need the shared test database up (any earlier full \`pnpm test\` starts or reuses it). The whole output: ${writeTestLog(state, wt, tests.failed)}`
    )
    return EXIT.refused
  }
  const failing =
    tests.failed.length && testsFailing !== undefined
      ? { labels: tests.failed.map(r => r.label), reason: testsFailing }
      : null
  const dropped = madeIn
    ? []
    : droppedImportItems(
        state.items,
        deletedOf(wt, changed),
        new Set([id, ...alsoOpen]),
        heldIn(wt, changed)
      ).map(i => i.id)
  const ids = [id, ...alsoOpen, ...dropped]
  const version = state.release.version
  let sha = null
  if (changed.length && !madeIn) {
    const message = closeMessage({
      version,
      item,
      also: alsoOpen,
      dropped,
      note,
      rung,
      nothing: Boolean(parsed.flags.nothing),
      doors: doors.changed,
      failing,
    })
    // Only this close's files: another item's work in progress stays in the worktree.
    gitOut(wt, ['reset', '-q'])
    gitOut(wt, ['add', '-A', '--', ...changed], { env: { GIT_LITERAL_PATHSPECS: '1' } })
    commitCarrying(wt, version, message, m =>
      gitOut(wt, ['commit', '--no-verify', '-q', '-F', '-'], { input: m })
    )
    sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
    state.head = sha
  } else {
    // Nothing to commit: a record each, which the next commit carries (`closed.mjs`).
    addClosed(
      wt,
      version,
      ids.map(i =>
        closedRecord({
          id: i,
          note,
          rung,
          nothing: Boolean(parsed.flags.nothing),
          testsFailing: failing?.reason.trim(),
          madeIn: madeIn?.sha,
          with: i === id ? null : id,
        })
      )
    )
  }
  for (const i of ids) {
    const it = state.items.find(x => x.id === i)
    Object.assign(it, { state: 'done', note: note.trim(), ...(rung ? { rung } : {}) })
    if (sha) it.commit = sha
    else delete it.commit
    if (madeIn) it.madeIn = madeIn.sha
    if (failing) it.testsFailing = testsFailing.trim()
    else delete it.testsFailing
    delete it.reason
  }
  const rederived = sha ? await rederive(state, wt, changed) : []
  writeState(state)
  const how = sha
    ? `done in ${sha.slice(0, 12)}${dropped.length ? ` (${dropped.length} import item(s) closed with the file(s) it deletes)` : ''} (${changed.length} file(s))`
    : `done, no commit (${madeIn ? `its change is in ${madeIn.sha.slice(0, 12)}` : ignoredPlaced.length ? `${ignoredPlaced.join(', ')}: ignored by git, never committed` : 'nothing changed'}): recorded in ${path.relative(wt, closedPathOf(wt, version))}, which the next commit carries`
  io.log(
    `${ids.join(', ')}: ${how}. ${orderedOpen(state.items).length} open item(s) left: \`next\`.`,
    ...(alsoDone.length ? [`Already done, left as they are: ${alsoDone.join(', ')}.`] : []),
    ...(scoped.left.length && !madeIn
      ? [
          `Left uncommitted, not this close's (${scope.length ? 'outside --scope' : "another open item's files"}): ${scoped.left.slice(0, 8).join(', ')}${scoped.left.length > 8 ? ', …' : ''}.`,
        ]
      : []),
    ...rederivedLines(rederived)
  )
  return EXIT.ok
}

/**
 * The plugin packages that import a package this close changed, typechecked again
 * (`rederiveDependents`): an importer's own error shows only once its dependency's is fixed.
 * The ids of the `plugin-check` items it opened. Only when the change touches a plugin package.
 */
async function rederive(state, wt, changed) {
  if (!changed.some(p => p.startsWith('packages/plugin-'))) return []
  const { rederiveDependents } = await import('./plugins.mjs')
  return rederiveDependents(state, wt, changed)
}

const rederivedLines = ids =>
  ids.length
    ? [
        `The packages that import the changed plugin package typechecked again: ${ids.length} plugin-check item(s) opened for their own errors (${ids.join(', ')}).`,
      ]
    : []

/** A decision's fields, as the batch file may spell them. */
const DECISION_KEYS = new Set([
  'id',
  'note',
  'rung',
  'nothing',
  'tests-failing',
  'testsFailing',
  'also',
  'files',
])

/**
 * The decisions of a batch file, checked for shape: `{ decisions }` or `{ problem }`. Each is
 * `{ id, note, rung?, nothing, testsFailing?, also: [], files: [] }`.
 */
export function readDecisions(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { problem: `the batch file is not JSON: ${err.message}` }
  }
  if (!Array.isArray(raw) || raw.length === 0)
    return { problem: 'the batch file holds a non-empty JSON array of decisions' }
  const decisions = []
  const line = v => typeof v === 'string' && v.trim().length >= 8 && !/[\r\n]/.test(v)
  for (const [n, d] of raw.entries()) {
    const at = `decision ${n + 1}${d?.id ? ` (${d.id})` : ''}`
    if (!d || typeof d !== 'object' || typeof d.id !== 'string')
      return { problem: `${at}: an object with an "id"` }
    const unknown = Object.keys(d).filter(k => !DECISION_KEYS.has(k))
    if (unknown.length)
      return {
        problem: `${at}: unknown field(s) ${unknown.join(', ')} (deferred and owner are one \`done\` each)`,
      }
    if (!line(d.note)) return { problem: `${at}: "note" is one line of at least a few words` }
    if (d.rung !== undefined && !RUNG_VALUES.includes(d.rung))
      return { problem: `${at}: "rung" is one of ${RUNG_VALUES.join(', ')}` }
    if (d.nothing !== undefined && typeof d.nothing !== 'boolean')
      return { problem: `${at}: "nothing" is true or false` }
    const failing = d['tests-failing'] ?? d.testsFailing
    if (failing !== undefined && !line(failing))
      return { problem: `${at}: "tests-failing" is one line of at least a few words` }
    for (const k of ['also', 'files']) {
      if (d[k] !== undefined && !(Array.isArray(d[k]) && d[k].every(x => typeof x === 'string')))
        return { problem: `${at}: "${k}" is an array of strings` }
    }
    decisions.push({
      id: d.id,
      note: d.note.trim(),
      rung: d.rung,
      nothing: Boolean(d.nothing),
      testsFailing: failing?.trim(),
      also: d.also ?? [],
      files: (d.files ?? []).map(f => f.replace(/^\.\//, '')),
    })
  }
  return { decisions }
}

/**
 * Which decision each changed file belongs to: `{ byDecision: Map<id, files>, problems }`. A file
 * a decision names in `files` is that one's; otherwise the one decision whose item (or `also`
 * item) has it among its own paths or its import's targets. None, or two, is a problem: every
 * change belongs to exactly one item, as one `done` requires.
 */
export function assignFiles(decisions, items, changed) {
  const byId = new Map(items.map(i => [i.id, i]))
  const claims = decisions.map(d => {
    // A folder in "files" wider than the item's (`wideFolders`, refused by `closeProblem`)
    // claims nothing.
    const files = d.files ?? []
    const first = byId.get(d.id)
    const wide = new Set(first ? wideFolders(first, files) : files.filter(f => f.endsWith('/')))
    const own = new Set(files.filter(f => !wide.has(f)))
    for (const id of [d.id, ...d.also]) {
      const item = byId.get(id)
      if (!item) continue
      for (const p of [...ownPaths(item), ...importTargets(item)]) own.add(p)
    }
    // A folder among the paths (`packages/plugin-<id>/`, a plugin check's; the database item's
    // `apps/web/migrations`, with no trailing slash) holds what is under it, when no decision
    // names the file itself.
    // A plugin-lint item's package folder (an older state's, or Biome named no file) is no
    // catch-all: its change is in the files Biome reported, and any other file of the package
    // is named by the decision whose change it is.
    const lintDirs = new Set(
      [d.id, ...d.also]
        .map(id => byId.get(id))
        .filter(i => i?.kind === 'plugin-lint')
        .flatMap(i => (i.paths ?? []).filter(p => /^packages\/plugin-[^/]+\/?$/.test(p)))
    )
    const dirs = [...own].filter(p => !lintDirs.has(p) || files.includes(p))
    return { d, named: new Set(files), own, dirs }
  })
  const byDecision = new Map(decisions.map(d => [d.id, []]))
  const problems = []
  for (const file of changed) {
    const named = claims.filter(c => c.named.has(file))
    const exact = named.length ? named : claims.filter(c => c.own.has(file))
    const claimed = exact.length
      ? exact
      : claims.filter(c => c.dirs.some(dir => pathCovers(dir, file)))
    // A `nothing` decision owns no change: a file it shares with one that changes something (an
    // import item closed with --nothing on the file a former-kit decision deletes) is the other's.
    const acting = claimed.filter(c => !c.d.nothing)
    const owners = acting.length ? acting : claimed
    if (owners.length === 1) byDecision.get(owners[0].d.id).push(file)
    else if (owners.length === 0)
      problems.push(
        `${file} belongs to no decision: name it in the "files" of the one whose change it is (any decision may), or undo it`
      )
    else
      problems.push(
        `${file} belongs to ${owners.map(c => c.d.id).join(' and ')}: close them as one decision ("also"), or name it in the "files" of the one whose change it is`
      )
  }
  return { byDecision, problems }
}

/** The decisions a failing check's output points at: those whose files or tests it names. */
function blame(decisions, out, of, file = null) {
  // One failing file: the decisions whose selection holds it (a folder covers the files in it).
  if (file) {
    const at = `/${file}`
    const named = decisions.filter(d =>
      of(d).some(f => at.endsWith(`/${f}`) || at.includes(`/${f}/`) || `/${f}`.endsWith(at))
    )
    if (named.length) return named
  }
  const named = decisions.filter(d => of(d).some(f => out.includes(f)))
  return named.length ? named : decisions.filter(d => of(d).length)
}

/** `done --batch <file>`: many closes, one check of each kind, one commit per decision. */
export async function doneBatch(wtArg, file, io, { allowDefault = false, scope = [] } = {}) {
  if (!existsSync(file)) {
    io.warn(`replant done: no batch file ${file}`)
    return EXIT.usage
  }
  const read = readDecisions(readFileSync(file, 'utf8'))
  if (read.problem) {
    io.warn(`replant done: ${read.problem}`)
    return EXIT.usage
  }
  const { decisions } = read
  const loaded = loadLoop(wtArg, { intake: false })
  if (loaded.problem) {
    io.warn(`replant done: ${loaded.problem}`)
    return EXIT.refused
  }
  const { state, wt } = loaded
  const problems = []
  const kitTestCopy = kitTestCopies(state.items, readInventory(state).report)
  const seen = new Set()
  for (const d of decisions) {
    for (const id of [d.id, ...d.also]) {
      if (seen.has(id)) problems.push(`${id} is in the batch twice`)
      seen.add(id)
    }
    const item = state.items.find(i => i.id === d.id)
    if (!item) problems.push(`${d.id}: no such item (\`status\` lists them)`)
    else if (item.state !== 'todo' && item.state !== 'doing')
      problems.push(`${d.id}: is not open (${item.state})`)
  }
  if (problems.length) {
    io.warn(
      'replant done: the batch is refused, nothing committed:',
      ...problems.map(p => `  ${p}`)
    )
    return EXIT.refused
  }
  const itemOf = id => state.items.find(i => i.id === id)
  // An `also` item done already (a test copy the tests step closed) is accepted and left as it is.
  const alsoDone = []
  for (const d of decisions) {
    d.alsoAll = d.also
    d.also = d.also.filter(a => itemOf(a)?.state !== 'done')
    alsoDone.push(...d.alsoAll.filter(a => !d.also.includes(a)))
  }

  // Every changed file to exactly one decision; then each decision checked as one `done` is.
  // The units' public functions are the tool's to write (below), never a decision's. Another
  // open item's files (parallel work) and, with --scope, every file outside it are left alone.
  const scoped = scopeChanges(
    state.items,
    decisions.flatMap(d => [d.id, ...d.also]),
    changedPaths(wt).filter(p => p !== UNIT_DOORS.file),
    { files: decisions.flatMap(d => d.files), scope }
  )
  let changed = scoped.mine
  const assigned = assignFiles(decisions, state.items, changed)
  problems.push(...assigned.problems)
  const filesOf = d => assigned.byDecision.get(d.id) ?? []
  for (const d of decisions) {
    const item = itemOf(d.id)
    const mine = filesOf(d)
    const ignoredPlaced = (item.paths ?? []).filter(
      p => existsSync(path.join(wt, p)) && git(wt, ['check-ignore', '-q', '--', p]).ok
    )
    const linked = linkedItems(state, item, { done: true }).map(i => i.id)
    for (const a of d.alsoAll) {
      const p = alsoProblem(item, itemOf(a) ?? null, { linked, changed: mine })
      if (p) problems.push(`${d.id}: also ${a} ${p}`)
    }
    const p = closeProblem(item, {
      changed: mine.length || d.nothing ? mine : ignoredPlaced,
      nothing: d.nothing,
      rung: d.rung,
      files: d.files,
      deleted: deletedOf(wt, mine),
      kitTestCopy,
    })
    if (p) problems.push(`${d.id}: ${p}`)
    for (const it of [...(d.nothing ? [] : [item]), ...d.also.map(itemOf).filter(Boolean)]) {
      const left = groupProblem(state, wt, it)
      if (left) problems.push(`${d.id}: ${left}`)
    }
  }
  if (problems.length) {
    io.warn(
      'replant done: the batch is refused, nothing committed:',
      ...problems.map(p => `  ${p}`)
    )
    return EXIT.refused
  }

  // The units' public functions follow the union of the changes: they go with the last decision
  // that changes something (each commit before it may hold an older list; the batch is one step).
  const doors = regenerateUnitDoors(wt)
  if (doors.problem) {
    io.warn(
      `replant done: ${UNIT_DOORS.file} not regenerated (the source does not read yet: ${doors.problem}); a later close writes it`
    )
  }
  const carrier = [...decisions].reverse().find(d => !d.nothing)
  doors.changed = changedPaths(wt).includes(UNIT_DOORS.file)
  if (doors.changed) {
    if (carrier) {
      if (!filesOf(carrier).includes(UNIT_DOORS.file)) filesOf(carrier).push(UNIT_DOORS.file)
    } else gitOut(wt, ['checkout', '--', UNIT_DOORS.file])
  }
  changed = decisions.flatMap(filesOf)

  // One Biome run over the union (the whole tree when a decision's item asks), one run of the kit
  // tests the union touches.
  const lintable = lintPaths(
    wt,
    decisions.map(d => itemOf(d.id)),
    changed
  )
  if (lintable.length) {
    const biome = path.join(wt, 'node_modules', '.bin', 'biome')
    const lint = existsSync(biome)
      ? run(wt, biome, gateBiomeArgs(wt, lintable))
      : { ok: false, out: 'no Biome in the worktree: run `pnpm install` there' }
    if (!lint.ok) {
      const whose = blame(decisions, lint.out, d =>
        filesOf(d).filter(p => LINTABLE.test(p) && existsSync(path.join(wt, p)))
      )
      io.warn(
        `replant done: the batch is refused, nothing committed: Biome finds problems in the changed files of ${whose.map(d => d.id).join(', ')} (\`pnpm exec biome check --write ${lintable.join(' ')}\` fixes the formatting):`,
        lint.out.split('\n').slice(-30).join('\n')
      )
      return EXIT.refused
    }
  }
  if (!testRunMayStart(wt, changed, { allowDefault, io })) return EXIT.refused
  const tests = runItemTests(wt, changed)
  if (tests.ran.length) {
    io.log(
      'The kit tests this batch brings into the gate:',
      ...tests.reasons.map(r => `  ${r}`),
      ...tests.ran.map(r => `  ${r.ok ? 'passed' : 'FAILED'}: ${r.label}`)
    )
  }
  const failingOf = new Map()
  if (tests.failed.length) {
    const selection = new Map(
      decisions.map(d => {
        const t = itemTests(wt, filesOf(d))
        return [d.id, [...t.web, ...t.apps]]
      })
    )
    const closingNow = new Set(decisions.flatMap(d => [d.id, ...d.also]))
    const loadReasons = new Map()
    const covered = coverFailures(decisions, tests.failed, (r, file) => {
      const blamed = blame(decisions, r.out, x => selection.get(x.id), file)
      // A run that fails only because another open item's file does not load is that item's.
      if (!loadReasons.has(r)) {
        const reason = loadFailureReason(wt, state.items, r, closingNow)
        loadReasons.set(r, reason)
        if (reason)
          io.log(`The failing run ${r.label} is attributed to another open item: ${reason}`)
      }
      const reason = loadReasons.get(r)
      if (!reason) return blamed
      return blamed.map(d => (d.testsFailing ? d : { ...d, testsFailing: reason }))
    })
    if (covered.refused.length) {
      io.log(...tests.failed.map(failedRunText))
      io.warn(
        `replant done: the batch is refused, nothing committed: kit tests it brings into the gate fail (above), from the changes of ${covered.refused.map(d => d.id).join(', ')}. Carry each failure's intent, or, when it waits on another open item's change, give one decision of those it is attributed to "tests-failing": "<that item and why>" (it covers the others). The whole output: ${writeTestLog(state, wt, tests.failed)}`
      )
      return EXIT.refused
    }
    for (const [id, f] of covered.failingOf) failingOf.set(id, f)
  }

  // One commit for every decision that changed files, a `Replant-Item` per item; the decisions
  // that changed none ride in it as records (`closed.mjs`), or, when no decision changed a file,
  // wait in closed.json for the next commit. Never an empty commit.
  gitOut(wt, ['reset', '-q'])
  const version = state.release.version
  const closing = new Set(decisions.flatMap(d => [d.id, ...d.also]))
  const acting = []
  const records = []
  for (const d of decisions) {
    const mine = filesOf(d)
    const dropped = droppedImportItems(
      state.items,
      deletedOf(wt, mine),
      closing,
      heldIn(wt, changed)
    ).map(i => i.id)
    for (const i of dropped) closing.add(i)
    const failing = failingOf.get(d.id) ?? null
    const own = [d.id, ...d.also, ...dropped].map(i =>
      closedRecord({
        id: i,
        note: d.note,
        rung: d.rung,
        nothing: d.nothing,
        testsFailing: failing?.reason,
        files: mine.length,
        with: i === d.id ? null : d.id,
      })
    )
    records.push(...own)
    if (mine.length) acting.push({ d, mine, dropped, failing, own })
  }
  let sha = null
  if (acting.length) {
    const files = [...new Set(acting.flatMap(a => a.mine))]
    gitOut(wt, ['add', '-A', '--', ...files], { env: { GIT_LITERAL_PATHSPECS: '1' } })
    const message =
      acting.length === 1
        ? foldClosed(
            closeMessage({
              version,
              item: itemOf(acting[0].d.id),
              also: acting[0].d.also,
              dropped: acting[0].dropped,
              note: acting[0].d.note,
              rung: acting[0].d.rung,
              nothing: acting[0].d.nothing,
              doors: doors.changed,
              failing: acting[0].failing,
            }),
            records.filter(r => !acting[0].own.includes(r))
          )
        : batchMessage({ version, records, doors: doors.changed, failingOf })
    commitCarrying(wt, version, message, m =>
      gitOut(wt, ['commit', '--no-verify', '-q', '-F', '-'], { input: m })
    )
    sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
    state.head = sha
  } else addClosed(wt, version, records)
  for (const r of records) {
    const it = itemOf(r.id)
    Object.assign(it, { state: 'done', note: r.note, ...(r.rung ? { rung: r.rung } : {}) })
    if (sha) it.commit = sha
    else delete it.commit
    if (r.testsFailing) it.testsFailing = r.testsFailing
    else delete it.testsFailing
    delete it.reason
  }
  const rederived = sha ? await rederive(state, wt, changed) : []
  writeState(state)
  io.log(
    sha
      ? `${decisions.length} decision(s) closed in one commit, ${sha.slice(0, 12)} (${acting.length} with a change, ${changed.length} file(s)):`
      : `${decisions.length} decision(s) closed, no commit (nothing changed): recorded in ${path.relative(wt, closedPathOf(wt, version))}, which the next commit carries:`,
    ...records.map(r => `  ${closedLine(r).slice(2)}`),
    ...(alsoDone.length ? [`Already done, left as they are: ${alsoDone.join(', ')}.`] : []),
    ...(scoped.left.length
      ? [
          `Left uncommitted, not the batch's (${scope.length ? 'outside --scope' : "another open item's files"}): ${scoped.left.slice(0, 8).join(', ')}${scoped.left.length > 8 ? ', …' : ''}.`,
        ]
      : []),
    `${orderedOpen(state.items).length} open item(s) left: \`next\`.`,
    ...rederivedLines(rederived)
  )
  return EXIT.ok
}
