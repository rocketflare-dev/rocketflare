/**
 * The item loop's library: what is left to do in a replant worktree, in the order it is done, and
 * everything the agent needs for the one item it works on. `next.mjs` prints it, `next-done.mjs`
 * closes an item, `finish.mjs` ends the loop. Kit repository only (`kitOnly`).
 *
 * **Where the items come from.** The state file holds what the commands recorded (`carry`'s
 * leftovers, `guidance`, `tests`, `refresh`). Two sources are not in it until the loop takes them
 * in (`intake`): the inventory's `edited` files (every kit file the copy changed that no carry
 * covered: the sealed and scaffold edits, the real work) and the import rewriter's
 * `rewrite.json` (each import it could not settle). Their ids are kept (`edited-<hex>`, the
 * rewriter's `<kind>-<hex>`), so the tests' links (`source.linked`) and the trailers agree.
 *
 * **The order** (`GROUPS`), and why. An item never waits on one after it:
 *
 *  1. `phase`: the deterministic steps not done yet (carry, guidance, tests, rewrite, in that
 *     order). They make the items; nothing is worked by hand until they ran. Guidance and tests
 *     read a clean tree and carry the copy's own tests as written, and the rewriter rewrites what
 *     they carried, so the rewrite comes last and its writes are committed as an item of its own.
 *  2. `carry`: what a mechanical carry left (a config key both sides changed, the regenerated
 *     worker types, the untracked `.dev.vars`): the tree installs and typechecks only once these
 *     are settled, and every later item is proved by a typecheck or a test.
 *  3. `import`: the own code's imports the rewriter could not settle, each preceded by the sealed
 *     edit it depends on (a name the copy added to a kit file: the edit's rung-3 move makes the
 *     app module the import then names). One import that does not resolve fails every test file
 *     whose module graph reaches it, so until these are settled no later item can be proved by a
 *     test. (Found in the rehearsal: with `orders` importing a moved name, `plugins.test.ts` could
 *     not load.)
 *  4. `scaffold`: the copy's edits to scaffold files, each with a three-way proposal. These are the
 *     app's own files in 1.0; the seams the sealed edits move to (`api/index.ts`, `ui/nav.ts`,
 *     `src/kit.ts`) are scaffold too, so they are settled first.
 *  5. `sealed`: the copy's other edits to kit code now in a sealed package, by the ladder, package
 *     by package in the packages' own order (contracts before core before ai…), then edits to
 *     files 1.0 retired.
 *  6. `test`, then `guidance`: they follow the code they describe.
 *  7. `main`: `main`'s commits since the branch point (`refresh`), on top of the replanted code.
 *  8. `other`: any kind this list does not know (a later slice's), shown with its fields.
 *  9. `database`: `db:generate` last when an open item edits a kit table (a column the app added
 *     or changed: the schema the app composes is not final until that item), or a published
 *     plugin's (a `plugin-edit` of its schema, a `plugin-tables` finding). Otherwise it is
 *     worked right after `carry` (`databaseEarly`): the kit tables are 1.0's and the own tables are
 *     carried, so the migration is already known, and every later `done` runs its kit tests on
 *     1.0's schema instead of the carried 0.x one (the pilot's first kit-core patch failed ~300
 *     tests on `actor_kind` before it).
 *
 * One exception runs across the groups: a plugin item that leaves a package whose modules do not
 * load (`breaksModuleLoad`: an import `plugin convert` left out of the package, a 0.x module the
 * rewrite could not settle, a tree not converted yet) is served before the first item whose
 * `done` runs tests (`runsTests`, by the paths `done` selects tests by, for every kind: so a theme
 * carry leftover, whose `done` runs the theme floors, is ranked after the database item and the
 * unloadable plugin items come before it). Vite's package-boundary transform throws on such a file, so
 * every test whose module graph reaches the app's units fails until it is settled (two
 * rehearsals: every ui and api test of every earlier `done`).
 *
 * Within a group: path order. An item `doing` is always shown first (resume).
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { KIT } from '../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import { KIT_PACKAGES } from '../lib/kit-packages.mjs'
import { threeWay } from './carry-lib.mjs'
import { applyClosed, closedOf, readClosed } from './closed.mjs'
import { git, gitOut, quote, TRAILER } from './common.mjs'
import { readBlobs } from './git-read.mjs'
import { pathSelectsTests } from './item-tests.mjs'
import { inventoryPathOf, kitSide } from './sort-context.mjs'
import { mergeItems, replantHistory, stateDirOf, writeState } from './state.mjs'
import { loadWorktreeState } from './status.mjs'

/** The groups, in the order the loop works them (the file comment says why). */
/** The one item for the copy's own files at a former kit path. */
export const FORMER_KIT_ITEM = 'former-kit'

export const GROUPS = Object.freeze([
  'phase',
  'carry',
  'import',
  'scaffold',
  'sealed',
  'test',
  'guidance',
  'main',
  'other',
  'database',
])

/** The ladder for an edit to sealed code, in order (`.claude/skills/rf-replant/loop.md`). */
export const RUNGS = Object.freeze(['obsolete', 'seam', 'move', 'edit'])

/** The deterministic steps the loop checks before any item, in order. */
export const PHASE_STEPS = Object.freeze(['carry', 'guidance', 'tests', 'rewrite'])

/** The carry seams, in order (`carry.mjs` `SEAMS`), each done when `carry:<seam>` is. */
export const CARRY_SEAMS = Object.freeze([
  'migrations',
  'tomls',
  'dev-vars',
  'config',
  'release',
  'brand',
  'theme',
  'runtime-names',
  'hooks',
  'ci',
  'assembly',
  'provenance',
  'own',
])

/** The database item `carry` always leaves; worked last. */
export const DATABASE_ITEM = 'carry:migrations:generate'

/** Extra trailers of the loop: an item set aside, or waiting on the app's owner. */
export const LOOP_TRAILER = Object.freeze({
  deferred: 'Replant-Deferred',
  owner: 'Replant-Owner',
  rung: 'Replant-Rung',
  testsFailing: 'Replant-Tests-Failing',
  /** An item the tool closed by rule (`auto-close.mjs`): `<id> — <rule>: <reason>`. */
  auto: 'Replant-Auto',
})

/** The rewriter's items file, beside the state. */
export const rewriteFileOf = state =>
  path.join(stateDirOf(state.worktree, state.release.version), 'rewrite.json')

/**
 * Where a path of the copy's main lives on the replant branch now: itself while it exists; else
 * where the rewriter moved it (`rewrite.json`), then followed through the branch's renames since
 * the plant (a `git mv` by an item). Null when it is nowhere (deleted, or never carried).
 */
export function currentHome(state, wt, p) {
  if (existsSync(path.join(wt, p))) return p
  let cur = p
  try {
    const plan = JSON.parse(readFileSync(rewriteFileOf(state), 'utf8'))
    cur = (plan.files ?? []).find(f => f.from === p && f.path)?.path ?? p
  } catch {}
  const plant = state.phases?.find(x => x.id === 'plant')?.commit
  if (plant) {
    const r = git(wt, [
      'log',
      '--reverse',
      '--format=',
      '--name-status',
      '-M',
      '--diff-filter=R',
      `${plant}..HEAD`,
    ])
    for (const line of r.ok ? r.out.split('\n') : []) {
      const [status, from, to] = line.split('\t')
      if (status?.startsWith('R') && from === cur && to) cur = to
    }
  }
  return existsSync(path.join(wt, cur)) ? cur : null
}

/** The proposals folder, beside the state. */
export const proposalsDirOf = state =>
  path.join(stateDirOf(state.worktree, state.release.version), 'proposals')

/** The group an item is worked in. */
export function groupOf(item) {
  const k = item.kind ?? ''
  if (k === 'phase') return 'phase'
  if (item.id === DATABASE_ITEM) return 'database'
  if (k === 'carry-leftover' || k === 'former-kit') return 'carry'
  if (k === 'edit-scaffold') return 'scaffold'
  if (k === 'edit-sealed' || k === 'edit-gone') return 'sealed'
  if (k.startsWith('import-')) return 'import'
  if (k.startsWith('test-')) return 'test'
  if (k.startsWith('guidance-')) return 'guidance'
  if (k.startsWith('main-')) return 'main'
  return 'other'
}

const PACKAGE_ORDER = new Map(KIT_PACKAGES.map((p, i) => [p.id, i]))

/** The sort key within a group: package order for sealed edits, then the path, then the id. */
function sortKey(item) {
  const pkg = item.source?.home?.package
  const rank = pkg !== undefined && PACKAGE_ORDER.has(pkg) ? PACKAGE_ORDER.get(pkg) : 99
  // A gone edit after the sealed ones; the former-kit item after the carries' leftovers.
  const kindRank = item.kind === 'edit-gone' || item.kind === 'former-kit' ? 1 : 0
  const step = item.kind === 'phase' ? PHASE_STEPS.indexOf(item.source?.step) : 0
  return [step, kindRank, rank, item.paths?.[0] ?? '', item.id]
}

function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1
    if (a[i] > b[i]) return 1
  }
  return 0
}

/** A kit table's schema at the pin, or in a 1.0 package. */
const KIT_SCHEMA = [
  /^apps\/web\/src\/db\/schema\/(?!.*\.md$)/,
  /^packages\/kit-[^/]+\/src\/(?:.*\/)?schema(?:\/[^/]+)?\.ts$/,
]

/** A published plugin's table schema: in the copy's tree, or in its 1.0 package. */
const PLUGIN_SCHEMA = [
  /^apps\/web\/src\/plugins\/[^/]+\/db\/schema\//,
  /^packages\/plugin-[^/]+\/src\/schema(?:\/[^/]+)?\.ts$/,
]

/**
 * Whether an item is an edit to a table's schema the database item must wait for: a column the
 * app added to or changed on a kit table, or on a published plugin's (re-made on its package by a
 * `plugin-edit`; `plugin-tables` is the plugin step's own finding that the package's tables are
 * not the ones the copy's migrations made). Generated before these, the migration drops the app's
 * columns and tables.
 */
export function editsKitTable(item) {
  if (item.kind === 'plugin-tables') return true
  const paths = [
    ...(item.paths ?? []),
    item.source?.home?.path,
    item.source?.detail?.home?.path,
  ].filter(Boolean)
  if (item.kind === 'plugin-edit') return paths.some(p => PLUGIN_SCHEMA.some(re => re.test(p)))
  if (!item.kind?.startsWith('edit-')) return false
  return paths.some(p => KIT_SCHEMA.some(re => re.test(p)))
}

/**
 * Whether the database item is worked early (right after the carry leftovers): no open item edits
 * a kit table, so the migration `db:generate` makes now is the one the app ends with.
 * `{ early, blockers }`, `blockers` the open kit-table edits' ids.
 */
export function databaseEarly(items) {
  const blockers = items
    .filter(i => (i.state === 'todo' || i.state === 'doing') && editsKitTable(i))
    .map(i => i.id)
  return { early: blockers.length === 0, blockers }
}

/** Plugin items whose open state leaves a package that does not load (see the file comment). */
const LOAD_BREAKING = new Set([
  'plugin-convert-left',
  'plugin-rewrite',
  'plugin-convert',
  'plugin-add',
  'plugin-unresolved',
])

/**
 * Whether an open item leaves modules that do not load: a `plugin-convert-left` (but a self-path,
 * which only points a path elsewhere), a `plugin-rewrite`, a plugin not converted or added yet.
 */
export function breaksModuleLoad(item) {
  if (!LOAD_BREAKING.has(item.kind)) return false
  if (item.kind === 'plugin-convert-left' && item.source?.detail?.left?.kind === 'self-path')
    return false
  return true
}

/**
 * Whether an item's `done` runs kit tests, from the paths it names, by the rule `done` selects
 * them by (`pathSelectsTests`: a package file, a role file, a scaffold route, a stylesheet of the
 * app), whatever the item's kind.
 */
export function runsTests(item) {
  if (item.kind === 'edit-sealed') return true
  const paths = [
    ...(item.paths ?? []),
    item.source?.home?.path,
    item.source?.detail?.home?.path,
  ].filter(Boolean)
  return paths.some(pathSelectsTests)
}

/** The open items (todo and doing) of `state`, in the loop's order; `doing` first. */
export function orderedOpen(items) {
  const open = items.filter(i => i.state === 'todo' || i.state === 'doing')
  // A sealed edit an open import depends on is worked in the import group, just before it.
  const definedIn = new Set(
    open
      .filter(i => i.kind?.startsWith('import-'))
      .map(i => i.source?.definedIn)
      .filter(Boolean)
  )
  const placed = item =>
    item.kind?.startsWith('edit-') && definedIn.has(item.paths?.[0]) ? 'import' : groupOf(item)
  const key = item => {
    const k = sortKey(item)
    if (placed(item) !== 'import') return k
    // Imports sorted by the file they define in: the edit (0) first, then its imports (1).
    const anchor = item.kind?.startsWith('edit-') ? item.paths[0] : (item.source?.definedIn ?? '~')
    return [anchor, item.kind?.startsWith('edit-') ? 0 : 1, ...k]
  }
  const { early } = databaseEarly(items)
  // Early, the database item sits between the carry leftovers and the imports; a carry leftover
  // whose `done` runs tests (a stylesheet's, the theme floors) after it, so the unloadable plugin
  // items, placed before the first such item below, come after the database item and before it.
  const rank = item => {
    const group = placed(item)
    if (early && group === 'database') return GROUPS.indexOf('carry') + 0.5
    if (group === 'carry' && runsTests(item)) return GROUPS.indexOf('carry') + 0.75
    return GROUPS.indexOf(group)
  }
  const sorted = open.sort((a, b) => {
    if ((a.state === 'doing') !== (b.state === 'doing')) return a.state === 'doing' ? -1 : 1
    const g = rank(a) - rank(b)
    if (g !== 0) return g
    return compareKeys(key(a), key(b))
  })
  // The items that break module loading go before the first item whose `done` runs tests (after
  // the item `doing`, which keeps its place).
  const blockers = sorted.filter(i => i.state !== 'doing' && breaksModuleLoad(i))
  if (blockers.length === 0) return sorted
  const rest = sorted.filter(i => !blockers.includes(i))
  const at = rest.findIndex(i => i.state !== 'doing' && runsTests(i))
  const cut = at === -1 ? rest.length : at
  return [...rest.slice(0, cut), ...blockers, ...rest.slice(cut)]
}

/**
 * The bodies of the commits that set an item aside, in ONE git call: a call per commit made every
 * `next` and `done` cost a process per earlier deferral, quadratic over a loop.
 */
function asideBodies(wt, commits) {
  const shas = commits
    .filter(c => (c.trailers[LOOP_TRAILER.deferred] ?? c.trailers[LOOP_TRAILER.owner])?.length)
    .map(c => c.sha)
  const bodies = new Map()
  if (shas.length === 0) return bodies
  const out = gitOut(wt, ['show', '-s', '--format=%H%x1f%b%x1e', ...shas])
  for (const record of out.split('\x1e')) {
    const [sha, body] = record.replace(/^\n/, '').split('\x1f')
    if (sha && body !== undefined) bodies.set(sha, body)
  }
  return bodies
}

/**
 * The loop's own trailers read back from the branch: `{ id → { state, commit, reason?, rung? } }`,
 * the latest commit naming an item winning. `Replant-Item` closes an item; `Replant-Deferred` and
 * `Replant-Owner` set it aside (the reason is the commit's body). `status` (state.mjs) knows only
 * `Replant-Item`, so the loop applies these after it.
 */
export function loopHistory(wt, ref = 'HEAD') {
  const { commits } = replantHistory(wt, ref)
  const out = {}
  const bodies = asideBodies(wt, commits)
  for (const c of commits) {
    const commitRung = c.trailers[LOOP_TRAILER.rung]?.[0] ?? null
    // A record a commit carries (`closed.mjs`) says its own rung: it was closed apart from the
    // commit's own decision.
    const records = closedOf(c.trailers)
    for (const id of c.trailers[TRAILER.item] ?? []) {
      const rung = records[id] ? (records[id].rung ?? null) : commitRung
      out[id] = { state: 'done', commit: c.sha, ...(rung ? { rung } : {}) }
    }
    for (const [key, state] of [
      [LOOP_TRAILER.deferred, 'deferred'],
      [LOOP_TRAILER.owner, 'owner'],
    ]) {
      for (const id of c.trailers[key] ?? []) {
        const body = bodies.get(c.sha) ?? ''
        const reason = /^(?:Reason|Question): (.*)$/m.exec(body)?.[1] ?? null
        out[id] = { state, commit: c.sha, ...(reason ? { reason } : {}) }
      }
    }
  }
  return out
}

/**
 * The worktree's state with the loop's trailers applied and its sources taken in:
 * `{ state, wt, notes, inventory, problem? }`. Writes the state when it changed.
 */
export function loadLoop(wtPath, { intake: doIntake = true } = {}) {
  const loaded = loadWorktreeState(wtPath)
  if (loaded.problem) return { problem: loaded.problem }
  const { state, wt, notes, head } = loaded
  let changed = false
  for (const [id, h] of Object.entries(loopHistory(wt, head ?? 'HEAD'))) {
    const item = state.items.find(i => i.id === id)
    if (!item) continue
    // A done item taken back (`next --reopen`): its earlier commit no longer closes it.
    if (item.reopened?.includes(h.commit)) continue
    if (item.state !== h.state || item.commit !== h.commit) {
      Object.assign(item, h)
      changed = true
    }
  }
  // The closes no commit carries yet come after the branch's (`closed.mjs`).
  if (applyClosed(state, readClosed(wt, state.release.version)).length) changed = true
  let inventory = null
  if (doIntake) {
    const taken = intake(state)
    if (taken.problem) return { problem: taken.problem }
    inventory = taken.inventory
    if (taken.added.length) changed = true
  }
  if (changed) writeState(state)
  return { state, wt, notes, inventory }
}

/** The inventory's JSON for this replant, checked against the branch point: `{ report }` or `{ problem }`. */
export function readInventory(state) {
  const file = inventoryPathOf(state)
  if (!existsSync(file)) {
    return {
      problem: `no inventory at ${file}: run \`node ${quote(path.join(state.workbench, 'scripts/replant.mjs'))} inventory ${quote(state.copy.root ?? '<copy>')}\` first`,
    }
  }
  const report = JSON.parse(readFileSync(file, 'utf8'))
  if (state.copy.base && report.copy?.head !== state.copy.base) {
    return {
      problem: `the inventory at ${file} was taken at ${String(report.copy?.head).slice(0, 12)}, and the replant branched from ${state.copy.base.slice(0, 12)}: take it again at that commit`,
    }
  }
  return { report, file, dir: path.dirname(file) }
}

/**
 * The copy's `localEdits` at the branch point, by path: `{ path → { reason, kind } }`. Read from
 * git in the worktree (it shares the copy's objects); empty when there is none to read.
 */
export function recordedEdits(state, report) {
  const file = report?.copy?.provenance
  if (!state.copy?.base || !file) return {}
  const r = git(state.worktree, ['show', `${state.copy.base}:${file}`])
  if (!r.ok) return {}
  try {
    const out = {}
    for (const e of JSON.parse(r.out).localEdits ?? []) {
      if (typeof e?.path === 'string')
        out[e.path] = { reason: e.reason ?? null, kind: e.kind ?? null }
    }
    return out
  } catch {
    return {}
  }
}

/**
 * Take the inventory's edited files and the rewriter's items into the state (new ids only; a known
 * id keeps its state). An edited file a carry covered (a `carry` item of that id) or a carry
 * leftover stands for (`source.inventory`) is not taken: that item is its work. An edited file the
 * copy recorded in `localEdits` carries the recorded reason (`source.recorded`): one item per file,
 * whether or not the copy recorded it (the provenance carry makes no second one).
 */
export function intake(state) {
  const read = readInventory(state)
  if (read.problem) return { problem: read.problem, added: [] }
  const recorded = recordedEdits(state, read.report)
  const known = new Set(state.items.map(i => i.id))
  const carriedBy = new Set(
    state.items.filter(i => i.kind === 'carry-leftover').map(i => i.source?.inventory)
  )
  const items = []
  for (const f of read.report.files) {
    if (f.class !== 'edited' || known.has(f.id) || carriedBy.has(f.id)) continue
    const homeKind = f.home?.kind ?? 'gone'
    const kind =
      homeKind === 'sealed'
        ? 'edit-sealed'
        : homeKind === 'scaffold'
          ? 'edit-scaffold'
          : 'edit-gone'
    items.push({
      id: f.id,
      kind,
      paths: [f.path, ...(f.home?.path && f.home.path !== f.path ? [f.home.path] : [])],
      source: {
        home: f.home ?? null,
        seams: f.seams ?? [],
        area: f.area ?? null,
        edit: f.edit ?? null,
        reappliesWithoutJudgement: Boolean(f.reappliesWithoutJudgement),
        diff: f.diff ? path.join(read.dir, f.diff) : null,
        copyOid: f.evidence?.copyOid ?? null,
        ...(recorded[f.path] ? { recorded: recorded[f.path] } : {}),
      },
    })
  }
  // The copy's own files at a path an earlier kit release had: one item, offered for dropping
  // (carried as the app's meanwhile, so nothing is lost until the agent drops them).
  const former = read.report.files.filter(f => f.class === 'own' && f.formerKit)
  if (former.length && !known.has(FORMER_KIT_ITEM)) {
    const same = former.filter(f => f.formerKit.same)
    items.push({
      id: FORMER_KIT_ITEM,
      kind: 'former-kit',
      paths: former.map(f => f.path),
      reason: `${former.length} file(s) at a path an earlier kit release had and removed before the pin (${same.length} exactly as that release had them): an old upgrade left them. Delete those that are the kit's leftovers (\`git rm\`); keep any the app made its own, with a --note. A dropped file's import items close with --nothing`,
      source: {
        files: former.map(f => ({
          path: f.path,
          release: f.formerKit.release,
          same: f.formerKit.same,
        })),
      },
    })
  }
  const rewriteFile = rewriteFileOf(state)
  if (existsSync(rewriteFile)) {
    const plan = JSON.parse(readFileSync(rewriteFile, 'utf8'))
    for (const r of plan.items ?? []) {
      if (known.has(r.id)) continue
      items.push({
        id: r.id,
        kind: `import-${r.kind}`,
        paths: [r.file, ...(r.definedIn ? [r.definedIn] : []), ...(r.moveTo ? [r.moveTo] : [])],
        source: r,
      })
    }
  }
  const added = mergeItems(state, items)
  const hash = createHash('sha256').update(readFileSync(read.file)).digest('hex').slice(0, 16)
  const takenIn = state.inventory?.hash !== hash
  if (takenIn) state.inventory = { hash }
  return { added: takenIn ? [...added, 'inventory'] : added, inventory: read }
}

/** Uncommitted paths of the worktree, untracked included (`.upgrade/` and the skill are ignored). */
export function changedPaths(wt) {
  const r = git(wt, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  const out = []
  const parts = r.out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i]
    if (!rec) continue
    out.push(rec.slice(3))
    // A rename or copy: its source path follows. A `git mv` is a change to both paths (an item
    // whose path was moved changed it).
    if (rec[0] === 'R' || rec[0] === 'C') {
      i += 1
      if (parts[i]) out.push(parts[i])
    }
  }
  return out
}

/**
 * The deterministic steps not done yet, as phase items (`{ id: 'phase:<step>', … }`), first one
 * only matters. `run(step)` answers whether a step still has something to write (it runs that
 * step's plan): only asked for a step not recorded done in `state.loop.phases`.
 */
export async function pendingPhases(state, wt, { planHasWrites }) {
  state.loop ??= { phases: {} }
  state.loop.phases ??= {}
  const done = new Set(state.items.filter(i => i.state === 'done').map(i => i.id))
  const out = []
  const seamsLeft = CARRY_SEAMS.filter(s => !done.has(`carry:${s}`))
  if (seamsLeft.length) {
    out.push(
      phaseItem('carry', `the mechanical carries not committed yet: ${seamsLeft.join(', ')}`)
    )
    return out
  }
  const dirty = changedPaths(wt)
  const rewriteDone = done.has('phase:rewrite')
  for (const step of ['guidance', 'tests']) {
    if (state.loop.phases[step] === 'done' || rewriteDone) continue
    if (dirty.length) break
    if (await planHasWrites(step)) {
      out.push(phaseItem(step, `\`${step}\` has files to write`))
      return out
    }
    state.loop.phases[step] = 'done'
  }
  if (!(rewriteDone || state.loop.phases.rewrite === 'done')) {
    const r = await rewritePhase(state, dirty, planHasWrites)
    if (r) {
      out.push(r)
      return out
    }
  }
  // The copy's plugins, after the rewrite: each one carried in its own commit (`plugins`).
  if (state.loop.phases.plugins === 'done' || done.has('phase:plugins')) return out
  if (dirty.length) return out
  if (await planHasWrites('plugins')) {
    out.push(
      phaseItem('plugins', "the copy's installed plugins are not carried into the 1.x tree yet")
    )
    return out
  }
  state.loop.phases.plugins = 'done'
  return out
}

/** The rewrite's phase item, or null once it has nothing left (then recorded done). */
async function rewritePhase(state, dirty, planHasWrites) {
  const rewriteFile = rewriteFileOf(state)
  if (dirty.length && existsSync(rewriteFile)) {
    return phaseItem(
      'rewrite',
      'the rewriter wrote into the worktree: review its changes, then close this item to commit them',
      { applied: true }
    )
  }
  if (await planHasWrites('rewrite')) {
    return phaseItem('rewrite', "the own code's imports are not rewritten yet")
  }
  // Nothing to write and nothing written: the rewrite is a no-op for this copy.
  state.loop.phases.rewrite = 'done'
  return null
}

function phaseItem(step, why, extra = {}) {
  return {
    id: `phase:${step}`,
    kind: 'phase',
    paths: [],
    state: 'todo',
    source: { step, why, ...extra },
  }
}

/** The texts of a scaffold edit: base (the kit at the pin), ours (the copy's), theirs (1.0's). */
export async function scaffoldProposal(state, item, inventory) {
  const home = item.source?.home?.path
  const old = item.paths[0]
  if (!home) return null
  const wt = state.worktree
  const theirsFile = path.join(wt, home)
  const theirs = existsSync(theirsFile) ? readFileSync(theirsFile, 'utf8') : ''
  const oid = item.source?.copyOid
  const ours = oid ? (readBlobs(wt, [oid]).get(oid)?.toString('utf8') ?? null) : null
  if (ours === null) return null
  const scope = text => text.replaceAll(`@${state.copy.app.slug}/`, `@${KIT.slug}/`)
  const kitChange = item.source.home.kitChange ?? { added: 0, removed: 0 }
  let text
  let conflicts = 0
  let how
  if (kitChange.added === 0 && kitChange.removed === 0) {
    text = scope(ours)
    how = "the kit did not change this file between the pin and 1.x: the copy's file, whole"
  } else {
    const kit = await kitSide(inventory.report)
    try {
      const base = kit.pinText(old)
      const merged = threeWay({ base: scope(base ?? ''), ours: scope(ours), theirs })
      text = merged.text
      conflicts = merged.conflicts
      how =
        conflicts === 0
          ? 'a clean three-way merge (base: the kit at the pin; ours: the copy; theirs: 1.x)'
          : `a three-way merge with ${conflicts} conflict(s) marked <<<<<<< ||||||| ======= >>>>>>>: re-apply the copy's intent by hand there`
    } finally {
      kit.close()
    }
  }
  const rel = path.join(proposalsDirOf(state), home)
  return { file: rel, text, conflicts, how, target: home }
}

/** The lines of a unified diff file, trimmed to `max` lines. */
export function readDiff(file, max = 200) {
  if (!file || !existsSync(file)) return { lines: [], total: 0 }
  const lines = readFileSync(file, 'utf8').replace(/\n$/, '').split('\n')
  return { lines: lines.slice(0, max), total: lines.length }
}

/**
 * Rung 1's evidence, mechanically: how many of the copy's added lines the 1.0 file already has,
 * and how many of its removed lines it no longer has (whitespace-trimmed, blank lines ignored).
 */
export function obsoleteEvidence(diffFile, tenFile) {
  if (!diffFile || !existsSync(diffFile) || !tenFile || !existsSync(tenFile)) return null
  const ten = new Set(
    readFileSync(tenFile, 'utf8')
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
  )
  const added = []
  const removed = []
  for (const l of readFileSync(diffFile, 'utf8').split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---')) continue
    const t = l.slice(1).trim()
    // Blank lines and lone punctuation (`}`, `})`) match any file: no evidence either way.
    if (!t || /^[\s{}()[\];,]*$/.test(t)) continue
    if (l[0] === '+') added.push(t)
    else if (l[0] === '-') removed.push(t)
  }
  const addedIn = added.filter(t => ten.has(t)).length
  const removedGone = removed.filter(t => !ten.has(t)).length
  return {
    added: added.length,
    addedIn,
    removed: removed.length,
    removedGone,
    likely:
      added.length + removed.length > 0 &&
      addedIn === added.length &&
      removedGone === removed.length,
  }
}

/**
 * The 1.0 seams an edit to a 0.x kit file most likely belongs to, by the file's 0.x path and the
 * inventory's seam tags. Each: `{ seam, where, doc }`. The full list, with how to use each, is
 * `.claude/skills/rf-replant/seams.md`; this table only points at the likely rows.
 */
export const SEAM_HINTS = Object.freeze([
  {
    test: p => /middleware\/security-headers\.ts$/.test(p),
    seam: 'response headers',
    where:
      "`APP_RESPONSE_HEADERS` in apps/web/src/api/index.ts (any header), a unit's `responseHeaders`, or `NO_INDEX` in both tomls (X-Robots-Tag)",
    doc: 'docs/CONCEPTS.md §3 "Response headers"',
  },
  {
    test: p => /middleware\/security-headers\.ts$/.test(p),
    seam: 'CSP sources',
    where:
      "`APP_CSP_SOURCES` in apps/web/src/api/csp-sources.ts, or a unit's `cspSources` (https origins by directive: scriptSrc, frameSrc, connectSrc…)",
    doc: 'docs/CONCEPTS.md §3 "Security headers and the CSP"',
  },
  {
    test: p => /useNavBadges\.ts$/.test(p),
    seam: 'nav badges',
    where: '`navBadges` on a unit, or `createKitUi({ navBadges })` in apps/web/src/ui/kit.ts',
    doc: 'docs/CONCEPTS.md §16 "Nav seams"',
  },
  {
    test: p => /SideNav\.tsx$|nav-config\.ts$|\/nav\.ts$/.test(p),
    seam: 'the side nav',
    where:
      "apps/web/src/ui/nav.ts (`NAV`: groups, `section`, `action`, `rows`, `activeOn`/`notActiveOn`, `badgeKey`/`badgeTone`), or a unit's `nav`",
    doc: 'docs/CONCEPTS.md §16 "Nav seams"',
  },
  {
    test: p => /UserMenu\.tsx$/.test(p),
    seam: 'user-menu links',
    where: '`userMenu` on a unit, or `createKitUi({ userMenu })` in apps/web/src/ui/kit.ts',
    doc: 'docs/CONCEPTS.md §16 "User-menu links"',
  },
  {
    test: p => /permissions\/|roles|MEMBERSHIP_ROLES|role-labels/.test(p),
    seam: 'roles as cells',
    where:
      "`withCells` / `withProperties` on `roles` in apps/web/src/kit.ts; a new role in `APP_ROLES` (packages/shared/src/units.ts); a domain's `grants`",
    doc: '.claude/skills/rf-how-do-i/roles.md',
  },
  {
    test: p => /useAppInfo|login-panel|dev-accounts|LogoMark|LoginArt|AuthCard/.test(p),
    seam: 'brand',
    where:
      "apps/web/src/brand.ts (`BRAND`) and apps/web/src/ui/brand/ (`BrandMark`, `LoginArt`, `loginPanelArt`); the sign-in card's frame or header: `brand.AuthFrame` in apps/web/src/ui/brand/index.ts, a component built with the public `KitAuthFrame` (`@rocketflare/kit-ui/components/identity/AuthCard`), `ThemeToggle` (`@rocketflare/kit-ui/components/shell/ThemeToggle`) and `useAppInfo` (`@rocketflare/kit-ui/hooks/useAppInfo`), or `authHeaderTagline`",
    doc: 'docs/CONCEPTS.md §7',
  },
  {
    test: p => /theme-tokens\.css$|theme\.css$/.test(p),
    seam: 'theme tokens',
    where: 'apps/web/src/shared/theme-tokens.css and apps/web/src/ui/theme.css (fixed theme names)',
    doc: 'docs/CONCEPTS.md §7 "Design tokens"',
  },
  {
    test: p => /retrieval|knowledge\/search|search-documents/.test(p),
    seam: 'the knowledge filter',
    where:
      '`knowledgeSearchTool(ctx, { name, description, filters })` or `searchKnowledge(ctx, { filters })` (`sourcePrefixes`)',
    doc: 'docs/CONCEPTS.md §9',
  },
  {
    test: p => /apps\/cli\/src\/config\.ts$|utils\/core\/hash\.ts$/.test(p),
    seam: 'runtime names',
    where: '`NAMES` in apps/cli/src/cli.ts; `BRAND.slug` in apps/web/src/brand.ts',
    doc: '.claude/skills/rf-adapt/adapting.md §1',
  },
  {
    test: p => /services\/agents\/registry|prompts/.test(p),
    seam: 'agents and prompts',
    where:
      "apps/web/src/api/services/agents/registry.ts (`CORE_AGENTS`, `AGENT_PROMPTS`), or a unit's `agents` / `prompts`",
    doc: '.claude/skills/rf-how-do-i/slice.md',
  },
  {
    test: p => /jobs|scheduled|cron|queues\/handlers|tools\/|event/.test(p),
    seam: 'unit slots',
    where:
      "a domain's `defineDomain` slots (`jobHandlers`, `scheduledTasks`, `tools`, `eventHandlers`, `emailHandlers`, `knowledgeSources`, `uploadTargets`…) in apps/web/src/<domain>/index.ts",
    doc: 'docs/CONCEPTS.md §20',
  },
  {
    test: p => /config\.ts$/.test(p),
    seam: 'config vars',
    where:
      "the tomls' `[vars]` read by `loadConfig` (apps/web/src/config.ts), or a unit's `config` shape",
    doc: 'docs/DEPLOY.md',
  },
])

/** The seam hints for an item: by its 0.x path, then by the inventory's seam tags. */
export function seamHints(item) {
  const p = item.paths?.[0] ?? ''
  const found = SEAM_HINTS.filter(h => h.test(p))
  const tags = item.source?.seams ?? []
  if (tags.includes('response-headers') && !found.some(h => h.seam === 'response headers')) {
    found.unshift(SEAM_HINTS[0])
  }
  return found.map(({ seam, where, doc }) => ({ seam, where, doc }))
}

/** Test files of a package that import a module by its path: the narrowest tests for an edit. */
export function nearestTests(wt, home, max = 3) {
  if (!home?.package || !home.path) return []
  const prefix = `packages/${home.package}/src/`
  if (!home.path.startsWith(prefix)) return []
  const sub = home.path.slice(prefix.length).replace(/\.(tsx?|mjs|js)$/, '')
  const r = git(wt, ['grep', '-l', '-F', `${sub}'`, '--', `packages/${home.package}/tests`])
  return r.ok
    ? r.out
        .split('\n')
        .filter(f => /\.test\.tsx?$/.test(f))
        .slice(0, max)
    : []
}

/**
 * Other open items settled with `item` (tests that travel with its edit; imports of its names);
 * with `done`, those already closed too (a test copy the tests step found mechanical).
 */
export function linkedItems(state, item, { done = false } = {}) {
  if (!item.kind?.startsWith('edit-')) return []
  return state.items.filter(
    i =>
      i.id !== item.id &&
      (i.state === 'todo' || i.state === 'doing' || (done && i.state === 'done')) &&
      ((i.source?.linked ?? []).includes(item.id) || i.source?.definedIn === item.paths[0])
  )
}
