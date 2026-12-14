/**
 * The upgrade's plan: every decision `pnpm kit:upgrade` makes, made before anything is written.
 * `planUpgrade` reads the app, the release it is on (the base) and the release it goes to (the
 * target), both already fetched and verified (`./release-tree.mjs`), and returns the exact bytes of
 * every file it would write and every path it would delete, the records it would rewrite and the
 * report's sections. It writes nothing outside `.upgrade/<version>/` (the formatter's scratch
 * space and the diffs the report points at). `./upgrade-run.mjs` carries a plan out.
 *
 * **Plugin packages** (`packages/plugin-*` the app installed, each held to its own release
 * manifest and its lock row under `plugins`): never written, and the lock's `plugins` half is
 * carried as it is. Each one is checked against the target release first (`./plugin-compat.mjs`);
 * one that uses a kit member the target removed or broke is an item in the report, naming the
 * members.
 *
 * **Kit packages** (`packages/kit-*`): merged per file (`./package-merge.mjs`). A file the app has
 * not changed (it hashes as the base release lists it) is replaced by the target's; one it changed
 * is merged three ways (base, the app's, the target's) and the clean result written; a conflict
 * keeps the app's file, records it under the lock's `held` with the release it was merged from,
 * and writes the conflict and the kit's diff beside the report. A held file merges from its
 * recorded base at every later upgrade until it takes a release cleanly. A package the target
 * adds arrives; one it removes goes, file by file, keeping what the app changed.
 *
 * **Scaffold** (every other file the release ships, less what `isScaffoldPath` and the release's
 * `kitOnly` leave out). A file is the kit's when the base release's file rendered into the app (the
 * rename's translation and its per-file edits, then the app's formatter) gives its bytes: that is
 * the file the rename (or the last upgrade) made, whatever hash the lock holds for it. Then, and
 * only then, the target's file rendered the same way replaces it. A file that already is the
 * target's, rendered, is current: nothing to write, no item. Either way the lock's hash is written
 * again, so a hash recorded at an older release does not outlive the upgrade. The lock's hash
 * (as born, or as the last upgrade wrote it) still says a file is untouched where it is not the
 * kit's: a file the rename wrote itself (`brand.ts`, `SECURITY.md`, a root `package.json` the app
 * has numbered) is untouched, but not the kit's. A file the app changed is left alone and the
 * kit's diff, rendered into the app's names, is written beside the report; so is a file the rename
 * wrote itself. A file the app deleted stays deleted. A file new in the target is added, unless it
 * belongs to an example or feature the app removed, or the app has a file of its own there.
 *
 * Scaffold is never merged: a file is replaced whole or left alone. Package files are.
 */

import { spawnSync } from 'node:child_process'
import {
  accessSync,
  existsSync,
  constants as fsConstants,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import {
  BIOME_CONFIG,
  kitTestsCommand,
  TYPECHECK_PROGRAMS,
  testTiers,
  writtenFormEdits,
} from '../gate/test-tiers.mjs'
import { formatJson } from '../repository/json-format.mjs'
import { isKitRepository } from '../repository/kit-repository.mjs'
import { repoPathProblem } from '../repository/repo-paths.mjs'
import {
  applyReplacements,
  deriveNames,
  isBinary,
  isExcluded,
  KIT,
} from '../setup/internal/rename-lib.mjs'
import { ANCHORED_EDITS } from './anchored-edits.mjs'
import { skillAdditionsFor } from './guidance-split.mjs'
import {
  APP_OWNED_PATHS,
  compareVersions,
  kitOnlyGlobs,
  matchesAny,
  parseNote,
  sectionOf,
  stripKitOnlyHooks,
  stripKitOnlyWiring,
} from './internal/upgrade-lib.mjs'
import {
  KIT_CHECKS_FILE,
  movedTest,
  movedTestWhy,
  ownExemptions,
  withKitChecks,
} from './moved-tests.mjs'
import { decidePackageFiles } from './package-merge.mjs'
import { comparePluginWithKit } from './plugin-compat.mjs'
import {
  buildLock,
  byteOrder,
  classifyPluginFolders,
  formatLock,
  isScaffoldPath,
  KIT_MANIFEST,
  KIT_MANIFEST_FORMAT,
  kitPluginRemoved,
  lockPluginRow,
  PACKAGES_DIR,
  packageKindOf,
  pluginIdOf,
  pluginPackageId,
  RELEASE_MANIFEST,
  readKitManifest,
  readLock,
  scaffoldHash,
  sealedPackageOf,
} from './release-manifest.mjs'
import { runsCodeEntry } from './runs-code.mjs'
import { createFilePatch } from './unified-diff.mjs'

/** The plan's and the JSON report's own format; it rises only when a field changes meaning. */
export const PLAN_FORMAT = 1

/** The root `package.json` files the rename strips of kit-only scripts. */
const PACKAGE_JSONS = Object.freeze(['package.json', 'apps/web/package.json'])
const CLAUDE_SETTINGS = '.claude/settings.json'
/** The files whose package-test entries the test tiers rewrite. */
const TIERS_FILES = Object.freeze([...TYPECHECK_PROGRAMS.map(p => p.config), BIOME_CONFIG])

/** Keys the rename drops from a copy: only the kit's own checks read them. */
const KIT_ONLY_KEYS = Object.freeze(['retiredSurfaces'])
/**
 * Keys no 1.x tool reads, which an upgrade removes from the app's manifest with their `$` notes:
 * the ownership record and its dependency overrides (an app edits a package file directly, and
 * the upgrade merges it), and two lists only the 0.x upgrader read.
 */
export const RETIRED_KEYS = Object.freeze(['ownership', 'overrides', 'neverPort', 'manual'])
/**
 * The `.rocketflare.json` keys that are the app's own: an upgrade never takes the release's value.
 * `kit` is the app's too, except `version` and `commit`, which the upgrade sets.
 */
const APP_KEYS = Object.freeze([
  'format',
  'app',
  'kit',
  'defaultPlugins',
  'secrets',
  'allowedSecretNames',
  'history',
  'kitOnlyScripts',
  'localEdits',
  'guard',
  'surfaces',
  'replanted',
])

const latin1 = buf => Buffer.from(buf).toString('latin1')
const sameBytes = (a, b) => a != null && b != null && Buffer.compare(a, b) === 0
const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ------------------------------------------------------------------ reading trees

/** `{ kind: 'file'|'symlink', bytes }` for a path under `dir`, or null (missing, or a directory). */
export function readEntry(dir, rel) {
  let st
  try {
    st = lstatSync(path.join(dir, rel))
  } catch {
    return null
  }
  if (st.isSymbolicLink()) {
    return { kind: 'symlink', bytes: Buffer.from(readlinkSync(path.join(dir, rel)), 'utf8') }
  }
  if (st.isDirectory()) return { kind: 'directory', bytes: Buffer.alloc(0) }
  if (!st.isFile()) return null
  return {
    kind: st.mode & 0o111 ? 'exec' : 'file',
    bytes: readFileSync(path.join(dir, rel)),
  }
}

function readJsonAt(dir, rel) {
  try {
    return JSON.parse(readFileSync(path.join(dir, rel), 'utf8'))
  } catch {
    return null
  }
}

/** The scaffold files of a release tree: `Set<path>`. */
function scaffoldOf(tree) {
  return new Set(tree.files.filter(rel => isScaffoldPath(rel) && !matchesAny(rel, tree.kitOnly)))
}

// ------------------------------------------------------------------ rendering

/** The written form of one tiers file for `tiers` over `treeDir`, or the text when it has none. */
function tiersForm(rel, text, treeDir, tiers, hasTests = undefined) {
  if (!TIERS_FILES.includes(rel)) return text
  let edits
  try {
    edits = writtenFormEdits(treeDir, tiers, { read: r => (r === rel ? text : null), hasTests })
  } catch {
    return text // not JSON the tool can read: left as it is, and compared as it is
  }
  return edits.find(e => e.file === rel)?.text ?? text
}

/** `package.json`'s top-level version set to `version`, the rest of the file as it is. */
function withRootVersion(text, version) {
  if (!version) return text
  return text.replace(/^(\s*"version"\s*:\s*")[^"]*"/m, (_, head) => `${head}${version}"`)
}

/**
 * The release's file as the rename would have made it in this app, before the formatter:
 * translated into the app's names unless the rename leaves it alone, then the rename's own edits
 * of that file. `{ kind, bytes, format }`: `format` when the formatter should see it.
 */
function renderEntry(rel, entry, side) {
  if (entry.kind === 'symlink') return { kind: 'symlink', bytes: entry.bytes, format: false }
  if (isBinary(entry.bytes)) return { kind: entry.kind, bytes: entry.bytes, format: false }
  let text = entry.bytes.toString('utf8')
  if (!isExcluded(rel)) text = applyReplacements(text, side.names).text
  if (PACKAGE_JSONS.includes(rel)) {
    try {
      text = stripKitOnlyWiring(text, side.kitOnly).text
    } catch {}
  }
  if (rel === 'package.json') text = withRootVersion(text, side.appVersion)
  if (rel === CLAUDE_SETTINGS) {
    try {
      text = stripKitOnlyHooks(text, side.kitOnly).text
    } catch {}
  }
  text = tiersForm(rel, text, side.dir, side.tiers)
  return { kind: entry.kind, bytes: Buffer.from(text, 'utf8'), format: true }
}

/**
 * The app's formatter as the rename ran it (`biome check --write`, the app's `biome.json`), over a
 * scratch copy of the files under `stageDir`: `(files: Map<rel, string>, label) => Map<rel, string>`.
 * Biome reads the configuration it finds there; the files keep their repository paths, so the
 * configuration's path rules apply as in the app. Version control is off in the scratch folder.
 * `bin` is the app's own Biome unless a test names another.
 */
export function biomeFormatter(
  root,
  stageDir,
  { bin = path.join(root, 'node_modules', '.bin', 'biome') } = {}
) {
  return (files, label) => {
    const out = new Map(files)
    if (files.size === 0) return out
    if (!existsSync(bin)) {
      throw new Error(
        'the formatter is not installed (node_modules/.bin/biome): run `pnpm install` first'
      )
    }
    const dir = path.join(stageDir, label)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    // The app's configuration at the scratch root; a rendered `biome.json` is staged one level
    // down so it never stands in for the configuration.
    writeFileSync(path.join(dir, BIOME_CONFIG), readFileSync(path.join(root, BIOME_CONFIG)))
    const at = rel => (rel === BIOME_CONFIG ? `.rendered/${BIOME_CONFIG}` : rel)
    for (const [rel, text] of files) {
      const problem = repoPathProblem(at(rel))
      if (problem) throw new Error(`cannot stage ${rel}: it ${problem}`)
      mkdirSync(path.dirname(path.join(dir, at(rel))), { recursive: true })
      writeFileSync(path.join(dir, at(rel)), text)
    }
    const r = spawnSync(
      bin,
      ['check', '--write', '--vcs-enabled=false', '--no-errors-on-unmatched', '.'],
      { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
    if (r.status === null) throw new Error(`the formatter did not run: ${r.error?.message ?? ''}`)
    for (const rel of files.keys()) out.set(rel, readFileSync(path.join(dir, at(rel)), 'utf8'))
    return out
  }
}

/** The formatter tests use when they need none: every file as it is. */
export const identityFormatter = files => new Map(files)

/**
 * Render a set of release files into the app, formatting them in one batch:
 * `Map<rel, { kind, bytes }>`.
 */
function renderAll(entries, side, format, label) {
  const out = new Map()
  const texts = new Map()
  for (const [rel, entry] of entries) {
    const r = renderEntry(rel, entry, side)
    out.set(rel, { kind: r.kind, bytes: r.bytes })
    if (r.format) texts.set(rel, r.bytes.toString('utf8'))
  }
  const formatted = format(texts, label)
  for (const [rel, text] of formatted) {
    out.set(rel, { kind: out.get(rel).kind, bytes: Buffer.from(text, 'utf8') })
  }
  return out
}

// ------------------------------------------------------------------ the app

/**
 * Everything the plan reads from the app: `{ kitManifest, names, lock, appVersion }`, or
 * `{ error }`.
 */
export function appState(root) {
  const kitManifest = readKitManifest(root)
  if (!kitManifest) return { error: `${KIT_MANIFEST} is missing or unreadable` }
  if (isKitRepository(kitManifest)) {
    return {
      error:
        'this is the kit repository (`.rocketflare.json` `app` is null): it has nothing to upgrade',
    }
  }
  const app = kitManifest.app
  let names
  try {
    names = deriveNames(app.slug, app.display, { domain: app.domain })
  } catch (err) {
    return { error: `${KIT_MANIFEST} \`app\` cannot be read: ${err.message}` }
  }
  const lock = readLock(root)
  if ('error' in lock) {
    return {
      error:
        lock.error === 'missing'
          ? '.rocketflare.lock.json is missing, so nothing tells a scaffold file the app changed from one it did not. A copy gets it from the rename; `node packages/kit-tools/bin/rename.mjs --lock` writes it once for a copy renamed with --skip-install.'
          : lock.message,
    }
  }
  const pkg = readJsonAt(root, 'package.json')
  return {
    kitManifest,
    names,
    lock: lock.lock,
    appVersion: typeof pkg?.version === 'string' ? pkg.version : null,
  }
}

// ------------------------------------------------------------------ the plan

/**
 * The plan for taking the app at `root` from `base` to `target`.
 *
 * @param {{
 *   root: string,
 *   base: { dir: string, files: string[], modes?: Record<string, string>, version: string, commit: string },
 *   target: { dir: string, files: string[], modes?: Record<string, string>, version: string, commit: string },
 *   workDir: string,
 *   format?: (files: Map<string, string>, label: string) => Map<string, string>,
 *   today?: string,
 *   comparePlugin?: typeof comparePluginWithKit,
 *   heldBase?: (version: string, rel: string) => { entry: any } | { error: string },
 * }} input `comparePlugin` judges an installed plugin against the target (a test injects one);
 *   `heldBase` reads a held file at the release it was held at (from the kit's mirror)
 */
export function planUpgrade(input) {
  const { root, workDir } = input
  const today = input.today ?? new Date().toISOString().slice(0, 10)
  const format = input.format ?? biomeFormatter(root, path.join(workDir, 'stage'))
  const state = appState(root)
  const plan = {
    format: PLAN_FORMAT,
    status: 'plan',
    from: input.base.version,
    to: input.target.version,
    commit: input.target.commit,
    fromCommit: input.base.commit ?? null,
    // Where the releases were read: `kit.repo`, or a `--repo` given for this run only.
    source: input.source ?? null,
    refusals: [],
    runsCode: [],
    writes: [],
    diffs: [],
    packages: {
      swapped: [],
      added: [],
      removed: [],
      merged: [],
      held: [],
      deletedByApp: [],
      keptRemovedByKit: [],
      appFileThere: [],
      heldBaseMissing: [],
      // Clean merges checked by line count alone (`./package-merge.mjs` `mergeBreaks`), and why.
      lineCountOnly: [],
      warnings: [],
    },
    // The lock's `held` as the upgrade leaves it: each package file the app keeps against a
    // conflict, with the release it was merged from (`./package-merge.mjs`).
    held: {},
    // What is left for a person or an agent, in order (`planItems`): the report JSON's contract.
    items: [],
    plugins: [],
    scaffold: {
      replaced: [],
      added: [],
      removed: [],
      changedByApp: [],
      ownSinceBirth: [],
      deletedByApp: [],
      skippedSurface: [],
      appFileThere: [],
      keptRemovedByKit: [],
      // Porting-note steps the upgrade made in a file it leaves to the app (`./anchored-edits.mjs`).
      patched: [],
    },
    // Each anchored edit this upgrade crosses: done (`settled`) or left to a person, per file.
    anchoredEdits: [],
    // A moved test's exemptions carried into the app's `kit-checks.ts` (`./moved-tests.mjs`), and
    // those it could not read, for a person: listed first among the items.
    kitChecks: { moved: [], byHand: [] },
    manifestKeys: { updated: [], kept: [] },
    regenerated: [],
    dependencies: { packages: [], packageJson: [] },
    // `generated`, `destructive` and `review` are filled by `--apply` from the migration
    // `drizzle-kit generate` wrote; `prompts` names a generate that stopped to ask (a rename it cannot decide).
    database: {
      supplements: [],
      warnings: [],
      migrations: [],
      generated: [],
      destructive: [],
      review: [],
      prompts: [],
    },
    exportChanges: [],
    notes: [],
    commands: [],
  }
  if ('error' in state) return refuse(plan, 'app', state.error)
  const { kitManifest, names, lock } = state

  const sideOf = (t, tiers) => {
    const treeManifest = readJsonAt(t.dir, KIT_MANIFEST)
    const kitOnly = kitOnlyGlobs(treeManifest)
    return { ...t, kitOnly, names, appVersion: state.appVersion, tiers, treeManifest }
  }
  const baseManifest = readJsonAt(input.base.dir, RELEASE_MANIFEST)
  const targetManifest = readJsonAt(input.target.dir, RELEASE_MANIFEST)
  const targetManifestText = readFileSync(path.join(input.target.dir, RELEASE_MANIFEST), 'utf8')
  if (!baseManifest || !targetManifest)
    return refuse(plan, 'release', 'a release manifest cannot be read')

  // The app's installed plugin packages: a folder sealed by a lock row or its own manifest, and a
  // row whose folder is gone (kit:verify, a precondition, has refused that already).
  const kitIds = Object.keys(baseManifest.packages)
  const pluginIds = [
    ...new Set([
      ...classifyPluginFolders(root, { kitIds, lock }).sealed,
      ...Object.keys(lock.plugins ?? {}).map(pluginPackageId),
    ]),
  ]
    .filter(id => !kitIds.includes(id) && packageKindOf(id) === 'plugin')
    .sort(byteOrder)
  // The base renders as the app was born; the target as the app is now.
  const asApp = { app: {} }
  const base = sideOf(
    { ...input.base, manifest: baseManifest },
    testTiers(input.base.dir, { manifest: asApp, env: {} })
  )
  let targetTiers
  try {
    targetTiers = testTiers(input.target.dir, {
      manifest: kitManifest,
      env: {},
      plugins: pluginIds,
    })
  } catch {
    targetTiers = testTiers(input.target.dir, { manifest: asApp, env: {} })
  }
  const target = sideOf({ ...input.target, manifest: targetManifest }, targetTiers)

  const renamedByCase = caseOnlyRenames(input.base.files, input.target.files)
  if (renamedByCase.length > 0) {
    return refuse(
      plan,
      'case-rename',
      `release ${input.target.version} renames files by case only, which git on a case-insensitive disk (macOS, Windows) records as no change`,
      renamedByCase.map(([from, to]) => `${from} → ${to}`),
      [
        `stay on ${input.base.version} and report it to the kit: a release must not rename a file by case only`,
      ]
    )
  }
  // Installed plugins, against the target, before anything else is planned.
  planPlugins(plan, {
    root,
    target,
    pluginIds,
    lock,
    compare: input.comparePlugin ?? comparePluginWithKit,
  })
  if (plan.refusals.length > 0) return finish(plan, 'refused')
  const lockPackages = {}
  planPackages(plan, {
    root,
    base,
    target,
    lockPackages,
    kitManifest,
    lock,
    heldBase: input.heldBase,
    scratch: path.join(workDir, 'merge'),
  })
  if (plan.refusals.length > 0) return finish(plan, 'refused')
  // The release manifest itself: what `kit:verify` holds the packages to from now on.
  write(
    plan,
    RELEASE_MANIFEST,
    { kind: 'file', bytes: Buffer.from(targetManifestText, 'utf8') },
    'packages'
  )

  const seen = new Map()
  const scaffold = planScaffold(plan, {
    root,
    base,
    target,
    lock,
    format,
    kitManifest,
    asApp,
    seen,
    pluginIds,
  })
  planAnchoredEdits(plan, { root, base, target })
  planRunsCode(plan, seen)
  planManifest(plan, { base, target, kitManifest, today })
  planReport(plan, { root, base, target })

  // The lock as this upgrade leaves the app.
  const nextLock = buildLock({
    manifest: targetManifest,
    manifestText: targetManifestText,
    packages: lockPackages,
    plugins: lock.plugins, // as it is: a kit upgrade never changes a plugin's row
    scaffold,
    held: plan.held,
    extra: lock,
  })
  write(
    plan,
    '.rocketflare.lock.json',
    { kind: 'file', bytes: Buffer.from(formatLock(nextLock)) },
    'lock'
  )

  // Deletions first, then writes: a file the release renames by case only, or turns into a
  // folder (or a folder into a file), is gone before its successor is written.
  plan.writes = [
    ...plan.writes.filter(w => w.kind === 'delete'),
    ...plan.writes.filter(w => w.kind !== 'delete'),
  ]
  // Every path the plan writes or deletes, checked once more on the disk as it is now, with the
  // plan's own deletions done.
  const deleting = new Set(plan.writes.filter(w => w.kind === 'delete').map(w => w.path))
  for (const w of plan.writes) {
    const problem =
      writeProblem(root, w.path, { deleting: w.kind === 'delete' ? null : deleting }) ??
      notWritable(root, w.path)
    if (problem)
      plan.refusals.push({ code: 'path', reason: `${w.path} ${problem}`, details: [], ways: [] })
  }
  const hidden = ignoredWrites(
    root,
    plan.writes.filter(w => w.kind !== 'delete').map(w => w.path)
  )
  if (hidden.length > 0) {
    plan.refusals.push({
      code: 'ignored-path',
      reason:
        "the release writes files this app's .gitignore ignores, so git would neither show them nor undo them",
      details: hidden,
      ways: [
        'un-ignore each one (a `!<path>` line in .gitignore), commit, and run the upgrade again',
      ],
    })
  }
  if (plan.refusals.length > 0) return finish(plan, 'refused')

  plan.commands = upgradeCommands(plan)
  plan.items = planItems(plan)
  return finish(plan, 'plan')
}

/** `[from, to]` for each path of `after` that is new and differs from a path `before` loses only by case. */
export function caseOnlyRenames(before, after) {
  const fold = p => p.normalize('NFC').toLowerCase()
  const kept = new Set(after)
  const gone = new Map(before.filter(p => !kept.has(p)).map(p => [fold(p), p]))
  const had = new Set(before)
  return after.filter(p => !had.has(p) && gone.has(fold(p))).map(p => [gone.get(fold(p)), p])
}

function finish(plan, status) {
  plan.status = status
  if (status === 'refused') {
    plan.writes = []
    plan.commands = []
    plan.runsCode = []
  }
  return plan
}

function refuse(plan, code, reason, details = [], ways = []) {
  plan.refusals.push({ code, reason, details, ways })
  return finish(plan, 'refused')
}

/** Record a write (or `kind: 'delete'`) of `rel`. */
function write(plan, rel, entry, section) {
  plan.writes.push({ path: rel, kind: entry.kind, bytes: entry.bytes ?? null, section })
}

/**
 * Why `rel` may not be written or deleted under `root`, or null: the path rule (no `..`, no `.git`,
 * not absolute), a symlink on the way to it, a file where a folder must be, or a folder where the
 * file goes. The file itself may be a symlink: the apply step removes it before it writes, so a
 * write never follows one. `deleting`, for a write, is the set of paths the plan deletes first: a
 * file among them is no obstacle on the way, and neither is a folder they empty.
 *
 * @param {string} root
 * @param {string} rel
 * @param {{ deleting?: Set<string> | null }} [options]
 */
export function writeProblem(root, rel, { deleting = null } = {}) {
  const problem = repoPathProblem(rel)
  if (problem) return problem
  const goes = at => deleting != null && (deleting.has(at) || deleting.has(onDiskPath(root, at)))
  const parts = rel.split('/')
  for (let i = 1; i < parts.length; i += 1) {
    const at = parts.slice(0, i).join('/')
    let st
    try {
      st = lstatSync(path.join(root, at))
    } catch {
      return null
    }
    if (goes(at)) return null
    if (st.isSymbolicLink()) return `passes through the symlink ${at}`
    if (!st.isDirectory()) return `needs ${at} to be a folder, and the app has a file there`
  }
  try {
    const st = lstatSync(path.join(root, rel))
    if (st.isDirectory() && !st.isSymbolicLink() && !(deleting && emptiedBy(root, rel, deleting))) {
      return 'is a folder in the app'
    }
  } catch {}
  return null
}

/** Why the folder that holds `rel` (its nearest existing one) cannot be written, or null. */
export function notWritable(root, rel) {
  let dir = path.dirname(rel)
  while (dir !== '.' && !existsSync(path.join(root, dir))) dir = path.dirname(dir)
  try {
    accessSync(path.join(root, dir), fsConstants.W_OK)
    return null
  } catch {
    return `cannot be written: the folder ${dir === '.' ? 'at the root' : dir} is read-only`
  }
}

/**
 * The path `rel` resolves to on disk, spelled as the disk spells it (`README.md` for `Readme.md`
 * on a case-insensitive filesystem), or null when nothing is there.
 */
export function onDiskPath(root, rel) {
  const out = []
  for (const segment of rel.split('/')) {
    const dir = path.join(root, ...out)
    let names
    try {
      names = readdirSync(dir)
    } catch {
      return null
    }
    if (names.includes(segment)) {
      out.push(segment)
      continue
    }
    try {
      lstatSync(path.join(dir, segment))
    } catch {
      return null
    }
    const fold = n => n.normalize('NFC').toLowerCase()
    const found = names.find(n => fold(n) === fold(segment))
    if (found === undefined) return null
    out.push(found)
  }
  return out.join('/')
}

/** True when every file under the folder `rel` (ignored ones included) is in `deleting`. */
function emptiedBy(root, rel, deleting) {
  const walk = dir => {
    for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const at = `${dir}/${e.name}`
      if (e.isDirectory()) {
        if (!walk(at)) return false
      } else if (!deleting.has(at)) return false
    }
    return true
  }
  try {
    return walk(rel)
  } catch {
    return false
  }
}

/**
 * The paths among `rels` that git does not track and the app's ignore rules ignore: a file written
 * there would be invisible to `git status` and survive `git clean -fd`.
 */
export function ignoredWrites(root, rels) {
  if (rels.length === 0) return []
  const tracked = spawnSync('git', ['-c', 'core.quotePath=false', 'ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (tracked.status !== 0) return []
  const known = new Set(tracked.stdout.split('\0').filter(Boolean))
  const candidates = rels.filter(rel => !known.has(rel))
  if (candidates.length === 0) return []
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'check-ignore', '-z', '--stdin'], {
    cwd: root,
    input: `${candidates.join('\0')}\0`,
    encoding: 'utf8',
  })
  return (r.stdout ?? '').split('\0').filter(Boolean).sort(byteOrder)
}

// ------------------------------------------------------------------ plugin packages

/**
 * Each installed plugin package against the target release. Never a write: a kit upgrade leaves a
 * plugin package's bytes and its lock row as they are. A plugin that uses a kit member the target removed or
 * broke is an item in the report (`incompatible`, the members and the ways named): the agent
 * applying the upgrade fixes it or upgrades the plugin; one that cannot be compared is a warning.
 * A target release that ships a kit package under an installed plugin's folder name refuses: the
 * two would be one folder, and the upgrade cannot write one without the other.
 */
function planPlugins(plan, { root, target, pluginIds, lock, compare }) {
  for (const id of pluginIds) {
    const pluginId = pluginIdOf(id)
    const row = lockPluginRow(lock, id)
    const pluginJson = readJsonAt(root, `${PACKAGES_DIR}/${id}/plugin.json`) ?? {}
    const version =
      readJsonAt(root, `${PACKAGES_DIR}/${id}/release.json`)?.plugin?.version ??
      row?.version ??
      null
    const entry = { id: pluginId, package: id, version, status: null, members: [], reason: null }
    plan.plugins.push(entry)
    if (target.manifest.packages[id]) {
      entry.status = 'incompatible'
      entry.reason = `release ${target.version} ships a kit package at ${PACKAGES_DIR}/${id}`
      plan.refusals.push({
        code: 'plugin-clash',
        reason: `release ${target.version} ships ${PACKAGES_DIR}/${id}, the folder of the installed plugin ${pluginId}`,
        details: [],
        ways: [
          `pnpm plugin remove ${pluginId}   (the release's own ${id} then arrives with the upgrade)`,
        ],
      })
      continue
    }
    const fit = compare(
      {
        id: pluginId,
        package: id,
        version,
        uses: pluginJson.uses && typeof pluginJson.uses === 'object' ? pluginJson.uses : null,
        kit: typeof pluginJson.kit === 'string' ? pluginJson.kit : null,
      },
      { version: target.version, dir: target.dir }
    )
    entry.status = fit.status
    entry.members = fit.members ?? []
    entry.reason = fit.reason ?? null
    const broken = entry.members.filter(m => m.change === 'removed' || m.change === 'outside-range')
    if (fit.status === 'incompatible' || broken.length > 0) {
      entry.status = 'incompatible'
      entry.ways = [
        `pnpm plugin upgrade ${pluginId}   (to a release of it that fits ${target.version}; \`pnpm plugin list --available\` lists them)`,
        `edit ${PACKAGES_DIR}/${id} so it fits ${target.version} (an edit is the app's, and the plugin's next upgrade merges it)`,
        `pnpm plugin remove ${pluginId}`,
      ]
    }
  }
}

// ------------------------------------------------------------------ kit packages

/** The held records (`lock.held`) under `prefix`, and the rest. */
function heldUnder(held, prefix) {
  const here = {}
  for (const [rel, record] of Object.entries(held ?? {})) {
    if (rel.startsWith(prefix) && record && typeof record.base === 'string') here[rel] = record
  }
  return here
}

/** A release's file of a package as an entry (its git mode from the tree), or null. */
function releaseEntry(side, files, rel, file) {
  if (!files || !(file in files)) return null
  const entry = readEntry(side.dir, rel)
  if (!entry) return null
  const kind = side.modes?.[rel] ?? entry.kind
  return { kind: kind === 'exec' ? 'exec' : kind, bytes: entry.bytes }
}

function planPackages(
  plan,
  { root, base, target, lockPackages, kitManifest, lock, heldBase, scratch }
) {
  const ids = [
    ...new Set([...Object.keys(base.manifest.packages), ...Object.keys(target.manifest.packages)]),
  ].sort(byteOrder)
  // Held files outside the kit's packages (an installed plugin's) are carried as they are.
  const kitPrefixes = ids.map(id => `${PACKAGES_DIR}/${id}/`)
  for (const [rel, record] of Object.entries(lock.held ?? {})) {
    if (!kitPrefixes.some(p => rel.startsWith(p))) plan.held[rel] = record
  }
  for (const id of ids) {
    // The kit's own plugin package (the vendored example) goes and stays gone with its plugin.
    if (kitPluginRemoved(kitManifest, id) && !existsSync(path.join(root, PACKAGES_DIR, id)))
      continue
    const prefix = `${PACKAGES_DIR}/${id}/`
    const inBase = base.manifest.packages[id]
    const inTarget = target.manifest.packages[id]
    const heldHere = heldUnder(lock.held, prefix)
    const targetFiles = inTarget?.files ?? {}
    const baseFiles = inBase?.files ?? {}
    const changed = Object.keys(targetFiles).filter(f => baseFiles[f] !== targetFiles[f])
    const gone = Object.keys(baseFiles).filter(f => !(f in targetFiles))
    if (inTarget) lockPackages[id] = { shipped: inTarget.digest }
    const decided = decidePackageFiles({
      prefix,
      files: [
        ...Object.keys(baseFiles),
        ...Object.keys(targetFiles),
        ...Object.keys(heldHere).map(rel => rel.slice(prefix.length)),
      ],
      base: {
        version: base.version,
        hash: f => baseFiles[f] ?? null,
        read: f => releaseEntry(base, baseFiles, `${prefix}${f}`, f),
      },
      target: {
        version: target.version,
        hash: f => targetFiles[f] ?? null,
        read: f => releaseEntry(target, targetFiles, `${prefix}${f}`, f),
      },
      app: f => readEntry(root, `${prefix}${f}`),
      held: heldHere,
      heldBase,
      scratch,
    })
    for (const w of decided.writes) write(plan, w.path, w.entry, 'packages')
    for (const rel of decided.deletes) write(plan, rel, { kind: 'delete' }, 'packages')
    Object.assign(plan.held, decided.held)
    plan.diffs.push(...decided.diffs)
    const tag = xs => xs.map(x => ({ id, ...x }))
    plan.packages.merged.push(...tag(decided.merged))
    plan.packages.held.push(...tag(decided.conflicts))
    plan.packages.deletedByApp.push(...tag(decided.deletedByApp))
    plan.packages.keptRemovedByKit.push(...tag(decided.keptRemovedByKit))
    plan.packages.appFileThere.push(...tag(decided.appFileThere))
    plan.packages.heldBaseMissing.push(...tag(decided.heldBaseMissing))
    plan.packages.lineCountOnly.push(...tag(decided.lineCountOnly))
    for (const n of decided.notes)
      plan.packages.warnings.push({ id, warning: `${n.path}: ${n.note}`, details: [] })
    if (!inTarget) {
      plan.packages.removed.push({ id, kept: decided.keptRemovedByKit.length })
      continue
    }
    if (!inBase) plan.packages.added.push({ id, files: Object.keys(targetFiles).length })
    else if (decided.writes.length + decided.deletes.length + decided.conflicts.length > 0) {
      plan.packages.swapped.push({
        id,
        changed: changed.length,
        removed: gone.length,
        merged: decided.merged.length,
        held: decided.conflicts.length,
      })
    }
  }
}

// ------------------------------------------------------------------ scaffold

const WORKSPACE_FILE = 'pnpm-workspace.yaml'
/** Where `drizzle-kit generate` writes the app's migrations (`apps/web/drizzle.config.ts`). */
export const MIGRATIONS_DIR = 'apps/web/migrations'

/**
 * Decide every scaffold file and return the lock's scaffold half as the upgrade leaves it.
 */
function planScaffold(
  plan,
  { root, base, target, lock, format, kitManifest, asApp, seen, pluginIds = [] }
) {
  const baseFiles = scaffoldOf(base)
  const targetFiles = scaffoldOf(target)
  const scaffold = { ...(lock.scaffold ?? {}) }
  // The app's files are compared on the form the rename gave them: a tiers file as the app with no
  // installed plugin package (what the test tiers write into it is the tool's, not the app's).
  const nextTiers = testTiers(target.dir, { manifest: asApp, env: {} })
  const formOf = (dir, tiers) => (rel, entry) => {
    if (!entry || entry.kind === 'symlink' || entry.kind === 'directory') return entry
    let text = null
    if (TIERS_FILES.includes(rel)) text = tiersForm(rel, entry.bytes.toString('utf8'), dir, tiers)
    return text === null ? entry : { kind: entry.kind, bytes: Buffer.from(text, 'utf8') }
  }
  const normalised = formOf(base.dir, base.tiers)
  const nextNormalised = formOf(target.dir, nextTiers)
  const hashOf = (rel, entry) => scaffoldHash(rel, entry.bytes)
  const surfaces = removedSurfaces(root, base, target)
  // The app's own guidance files (the target release's list): created when missing, never changed.
  const appGuidance = rel => matchesAny(rel, target.treeManifest?.guidance?.app ?? [])

  // First pass: what changed in the kit, and the app's state of each.
  const decisions = []
  for (const rel of [...new Set([...baseFiles, ...targetFiles])].sort(byteOrder)) {
    const kitBefore = baseFiles.has(rel) ? readEntry(base.dir, rel) : null
    const kitAfter = targetFiles.has(rel) ? readEntry(target.dir, rel) : null
    if (
      kitBefore &&
      kitAfter &&
      sameBytes(kitBefore.bytes, kitAfter.bytes) &&
      kitBefore.kind === kitAfter.kind
    ) {
      continue
    }
    const app = readEntry(root, rel)
    // On a case-insensitive disk `rel` may reach a file the app holds under another spelling.
    const spelled = app ? onDiskPath(root, rel) : null
    const variant = spelled !== null && spelled !== rel ? spelled : null
    const appNorm = app && app.kind !== 'directory' ? normalised(rel, app) : null
    // The lock's hash says untouched; so does the base release's file rendered into the app, below,
    // whatever the lock says (a hash recorded at an older release goes stale while the file stays
    // the kit's).
    const lockSays = !variant && appNorm != null && scaffold[rel] === hashOf(rel, appNorm)
    decisions.push({ rel, kitBefore, kitAfter, app, appNorm, lockSays, variant })
  }
  // Files the release removes are decided first, so a file new in the release can take the place
  // of one it removes (a rename by case only, a folder that becomes a file).
  decisions.sort((a, b) => Number(Boolean(a.kitAfter)) - Number(Boolean(b.kitAfter)))
  const deleting = new Set(plan.writes.filter(w => w.kind === 'delete').map(w => w.path))
  // Render what is needed: the base side of every file whose app copy may be the kit's, and the
  // target side of every file the kit has after.
  const needBase = new Map()
  const needTarget = new Map()
  for (const d of decisions) {
    if (d.kitBefore && d.app) needBase.set(d.rel, d.kitBefore)
    if (d.kitAfter) needTarget.set(d.rel, d.kitAfter)
  }
  const renderedBase = renderAll(needBase, base, format, 'base')
  const renderedTarget = renderAll(needTarget, target, format, 'target')
  /** The files judged the kit's (the base's or the target's, rendered), whatever the lock said. */
  const judgedKits = new Set()

  for (const d of decisions) {
    const { rel, kitBefore, kitAfter, appNorm, lockSays, variant } = d
    let { app } = d
    const before = kitBefore ? renderedBase.get(rel) : null
    const after = kitAfter ? renderedTarget.get(rel) : null
    // The kit's file: the base release's, rendered into the app's names, byte for byte. That is
    // the record; the lock's hash only stands in when the base cannot be rendered. A file the lock
    // calls untouched that is not the base's is one the rename wrote itself (`brand.ts`).
    const isKits =
      !variant && appNorm != null && before != null && sameBytes(before.bytes, appNorm.bytes)
    const untouched = lockSays || isKits
    if (isKits) judgedKits.add(rel)
    // The kit's file before and after, in the app's names, for the files that run code.
    seen.set(rel, {
      before: before?.bytes ?? kitBefore?.bytes ?? null,
      after: after?.bytes ?? null,
    })
    const diffPath = `diffs/scaffold/${rel}.diff`
    const kitDiff = () => {
      const text = createFilePatch(
        rel,
        before ? latin1(before.bytes) : kitBefore ? latin1(kitBefore.bytes) : null,
        after ? latin1(after.bytes) : null
      )
      plan.diffs.push({ path: diffPath, text })
      return diffPath
    }
    if (!kitBefore) {
      // New in the target. What the plan itself deletes first is not in its way.
      if (app && variant && deleting.has(variant)) app = null
      if (app && app.kind === 'directory' && emptiedBy(root, rel, deleting)) app = null
      if (
        app &&
        !variant &&
        app.kind !== 'directory' &&
        after &&
        sameBytes(app.bytes, after.bytes)
      ) {
        scaffold[rel] = hashOf(rel, nextNormalised(rel, app))
        continue
      }
      // An app-owned file the app already wrote (its prompt text, before the kit shipped the
      // file): the app's, as if the kit had always had it; the release's file is the diff.
      if (app && !variant && app.kind !== 'directory' && APP_OWNED_PATHS.includes(rel)) {
        plan.scaffold.ownSinceBirth.push({
          path: rel,
          diff: kitDiff(),
          why: "the app's own file, which the release now ships too",
        })
        continue
      }
      if (app) {
        const keep = `diffs/scaffold/${rel}.new`
        plan.diffs.push({ path: keep, bytes: after.bytes })
        plan.scaffold.appFileThere.push({ path: rel, kit: keep })
        continue
      }
      const surface = surfaces.find(s => s.matches(rel))
      if (surface) {
        plan.scaffold.skippedSurface.push({ path: rel, surface: surface.id })
        continue
      }
      write(plan, rel, after, 'scaffold')
      scaffold[rel] = hashOf(rel, nextNormalised(rel, after))
      plan.scaffold.added.push({ path: rel })
      continue
    }
    if (!kitAfter) {
      // The target no longer ships it.
      if (!app) {
        delete scaffold[rel]
        continue
      }
      if (isKits && !APP_OWNED_PATHS.includes(rel) && !appGuidance(rel)) {
        write(plan, rel, { kind: 'delete' }, 'scaffold')
        deleting.add(rel)
        delete scaffold[rel]
        const why = movedTestWhy(rel, { kept: false })
        plan.scaffold.removed.push({ path: rel, ...(why && { why }) })
      } else {
        const why = movedTestWhy(rel, { kept: true })
        plan.scaffold.keptRemovedByKit.push({ path: rel, diff: kitDiff(), ...(why && { why }) })
      }
      continue
    }
    // Already the release's file, rendered into this app (the app took the change by hand, or its
    // lock's hash is stale): nothing to write and nothing to carry over; the lock records it.
    if (
      app &&
      !variant &&
      app.kind !== 'directory' &&
      after &&
      sameBytes(app.bytes, after.bytes) &&
      app.kind === after.kind
    ) {
      scaffold[rel] = hashOf(rel, nextNormalised(rel, app))
      judgedKits.add(rel)
      continue
    }
    // Changed in the target, but rendered into this app the release's file is the base's (a root
    // `package.json` whose only change was the kit's version line, which the app numbers itself):
    // there is nothing to carry over, so a file the app changed is not listed with an empty diff.
    if (
      app &&
      !(untouched && isKits) &&
      before &&
      after &&
      sameBytes(before.bytes, after.bytes) &&
      before.kind === after.kind
    ) {
      continue
    }
    // Changed in the target.
    if (!app) {
      plan.scaffold.deletedByApp.push({ path: rel, diff: kitDiff() })
      continue
    }
    if (app.kind === 'directory') {
      plan.scaffold.changedByApp.push({ path: rel, diff: kitDiff(), why: 'a folder in the app' })
      continue
    }
    if (variant) {
      plan.scaffold.changedByApp.push({
        path: rel,
        diff: kitDiff(),
        why: `the app spells it ${variant}`,
      })
      continue
    }
    if (APP_OWNED_PATHS.includes(rel) || appGuidance(rel)) {
      plan.scaffold.ownSinceBirth.push({
        path: rel,
        diff: kitDiff(),
        why: APP_OWNED_PATHS.includes(rel)
          ? "the app's own assembly or unit list"
          : "the app's agent guidance",
      })
      continue
    }
    if (!untouched) {
      // A kit skill the app edited: its additions have a home the skill reads.
      const skillHome = skillAdditionsFor(rel)
      plan.scaffold.changedByApp.push({
        path: rel,
        diff: kitDiff(),
        ...(skillHome && {
          why: `move the app's lines to ${skillHome}, which the skill reads, then take the release's file`,
        }),
      })
      continue
    }
    if (!isKits) {
      plan.scaffold.ownSinceBirth.push({ path: rel, diff: kitDiff() })
      continue
    }
    const written = after
    seen.get(rel).after = written.bytes
    scaffold[rel] = hashOf(rel, nextNormalised(rel, written))
    // The release changed the kit's file, and rendered into this app it is still the same bytes
    // (a root `package.json` whose only change was the kit's version): nothing to write.
    if (sameBytes(written.bytes, app.bytes) && written.kind === app.kind) continue
    write(plan, rel, written, 'scaffold')
    plan.scaffold.replaced.push({ path: rel })
  }
  planKitChecksMoves(plan, { root, base, target, scaffold })
  const wasUntouched = rel => {
    const app = readEntry(root, rel)
    const appNorm = app && app.kind !== 'directory' ? normalised(rel, app) : null
    return judgedKits.has(rel) || (appNorm != null && lock.scaffold?.[rel] === hashOf(rel, appNorm))
  }
  for (const rel of planTiersForm(plan, { root, target, kitManifest, pluginIds })) {
    // The tool's entries are not the app's change: a file untouched before stays untouched.
    const planned = plan.writes.find(w => w.path === rel)
    if (plan.scaffold.replaced.some(r => r.path === rel) || wasUntouched(rel)) {
      scaffold[rel] = hashOf(rel, nextNormalised(rel, { kind: 'file', bytes: planned.bytes }))
    }
  }
  return scaffold
}

/**
 * The anchored edits (`./anchored-edits.mjs`) of the releases this upgrade crosses, made in the
 * app's files where their anchors are the kit's lines. A file the plan writes whole already has the
 * release's change; a file the app lacks, or whose lines differ, leaves the edit to a person. A
 * scaffold file listed as the app's, whose whole kit change the edits make (the base release's file
 * edited is the release's), is no longer listed: nothing is left to carry over.
 */
function planAnchoredEdits(plan, { root, base, target }) {
  const recut = base.version === target.version
  const crossed = ANCHORED_EDITS.filter(e => {
    const after = compareVersions(e.version, base.version)
    return (recut ? after >= 0 : after > 0) && compareVersions(e.version, target.version) <= 0
  })
  if (crossed.length === 0) return
  const written = rel => plan.writes.find(w => w.path === rel && w.kind !== 'delete')
  const textAfter = rel => {
    const w = written(rel)
    if (w) return w.bytes ? w.bytes.toString('utf8') : null
    const e = readEntry(root, rel)
    return e && e.kind !== 'directory' && e.kind !== 'symlink' ? e.bytes.toString('utf8') : null
  }
  const appPrompts = /\bexport\s+const\s+appPrompts\b/.test(
    textAfter('apps/web/src/app-prompts.ts') ?? ''
  )
  const edited = new Map()
  for (const edit of crossed) {
    const files = []
    for (const rel of edit.files) {
      if (written(rel) && !edited.has(rel)) {
        files.push({ path: rel, state: 'taken' })
        continue
      }
      const entry = readEntry(root, rel)
      if (!entry || entry.kind === 'directory' || entry.kind === 'symlink') {
        files.push({ path: rel, state: 'differs', why: 'the app has no such file' })
        continue
      }
      const text = edited.get(rel)?.text ?? entry.bytes.toString('utf8')
      const r = edit.apply(text, { appPrompts })
      if (r.state === 'applied') {
        edited.set(rel, { text: r.text, kind: entry.kind })
        plan.scaffold.patched.push({
          path: rel,
          version: edit.version,
          edit: edit.id,
          what: edit.what,
        })
      }
      files.push({ path: rel, state: r.state, ...(r.why ? { why: r.why } : {}) })
    }
    plan.anchoredEdits.push({
      id: edit.id,
      version: edit.version,
      what: edit.what,
      settled: files.every(f => f.state !== 'differs'),
      files,
    })
  }
  for (const [rel, { text, kind }] of edited) {
    write(plan, rel, { kind, bytes: Buffer.from(text, 'utf8') }, 'patched')
    // The kit's whole change to the file, made by the edits: nothing left to carry by hand.
    const before = readEntry(base.dir, rel)
    const after = readEntry(target.dir, rel)
    if (!before || !after) continue
    let kitText = before.bytes.toString('utf8')
    for (const edit of crossed.filter(e => e.files.includes(rel))) {
      const r = edit.apply(kitText, { appPrompts: true })
      if (r.state === 'applied') kitText = r.text
    }
    if (kitText !== after.bytes.toString('utf8')) continue
    for (const cls of ['changedByApp', 'ownSinceBirth']) {
      const gone = plan.scaffold[cls].filter(f => f.path === rel)
      if (gone.length === 0) continue
      plan.scaffold[cls] = plan.scaffold[cls].filter(f => f.path !== rel)
      const diffs = new Set(gone.map(f => f.diff))
      plan.diffs = plan.diffs.filter(d => !diffs.has(d.path))
    }
  }
}

/**
 * A moved test the app edited and kept (`./moved-tests.mjs`) whose allow-list a kit check now reads
 * from `kit-checks.ts`: the entries the app added to it (those the base release's file did not
 * hold) are written into the app's `kit-checks.ts` under the check's key, the release's file when
 * this upgrade adds it, the app's otherwise. Recorded in `plan.kitChecks`; one it cannot read as
 * plain entries, a key the release does not know, or a `kit-checks.ts` with nowhere to write is
 * left for a person (`byHand`). The file then holds the app's entries, so the lock stops calling it
 * the kit's.
 */
function planKitChecksMoves(plan, { root, base, target, scaffold }) {
  const text = (dir, rel) => {
    const entry = readEntry(dir, rel)
    return entry && entry.kind !== 'directory' ? entry.bytes.toString('utf8') : null
  }
  const keys = text(target.dir, 'packages/kit-contracts/src/checks.ts') ?? ''
  const moves = []
  for (const kept of plan.scaffold.keptRemovedByKit) {
    const row = movedTest(kept.path)
    if (!row?.input) continue
    const appCopy = text(root, kept.path)
    if (appCopy == null) continue
    const own = ownExemptions(row, appCopy, text(base.dir, kept.path))
    if (!own) continue
    if ('error' in own) {
      plan.kitChecks.byHand.push({ from: kept.path, key: own.key, why: own.error })
      continue
    }
    if (own.entries.length === 0) continue
    if (!keys.includes(`'${own.key}'`)) {
      plan.kitChecks.byHand.push({
        from: kept.path,
        key: own.key,
        why: `release ${target.version} has no \`${own.key}\` key in kit-contracts' checks`,
      })
      continue
    }
    moves.push({ key: own.key, from: kept.path, entries: own.entries })
  }
  if (moves.length === 0) return
  const planned = plan.writes.find(w => w.path === KIT_CHECKS_FILE && w.kind !== 'delete')
  const current = planned ? planned.bytes.toString('utf8') : text(root, KIT_CHECKS_FILE)
  const written =
    current == null ? { error: `there is no ${KIT_CHECKS_FILE}` } : withKitChecks(current, moves)
  if ('error' in written) {
    for (const m of moves)
      plan.kitChecks.byHand.push({ from: m.from, key: m.key, why: written.error })
    return
  }
  if (planned) planned.bytes = Buffer.from(written.text, 'utf8')
  else
    write(
      plan,
      KIT_CHECKS_FILE,
      { kind: 'file', bytes: Buffer.from(written.text, 'utf8') },
      'scaffold'
    )
  delete scaffold[KIT_CHECKS_FILE]
  for (const m of moves) {
    plan.kitChecks.moved.push({
      from: m.from,
      to: KIT_CHECKS_FILE,
      key: m.key,
      entries: m.entries.map(e => e.name),
    })
  }
}

/**
 * The report's "Files that run code": every scaffold file the plan replaces, adds or removes, or
 * leaves alone with the kit's diff, that runs code without the app importing it (the rules:
 * `./runs-code.mjs`). A file the app deleted is not listed: nothing of it runs. `seen` maps each
 * file the release changed to the kit's bytes before and after, in the app's names.
 */
function planRunsCode(plan, seen) {
  const s = plan.scaffold
  const classes = [
    ['replaced', s.replaced, 'replaced'],
    ['added', s.added, 'added'],
    ['removed', s.removed, 'removed'],
    ['changedByApp', s.changedByApp, 'leftAlone'],
    ['ownSinceBirth', s.ownSinceBirth, 'leftAlone'],
    ['keptRemovedByKit', s.keptRemovedByKit, 'leftAlone'],
    ['appFileThere', s.appFileThere, 'leftAlone'],
  ]
  const text = bytes => (bytes == null ? null : Buffer.from(bytes).toString('utf8'))
  for (const [scaffold, files, change] of classes) {
    for (const f of files) {
      const kit = seen.get(f.path)
      const entry = runsCodeEntry(f.path, text(kit?.before), text(kit?.after))
      if (!entry) continue
      plan.runsCode.push({
        ...entry,
        change,
        scaffold,
        diff: change === 'leftAlone' ? (f.diff ?? f.kit ?? null) : null,
      })
    }
  }
  plan.runsCode.sort((a, b) => byteOrder(a.path, b.path))
}

/**
 * The tiers files as the upgrade leaves them must name the packages the app owns and skip the
 * rest, the target's new packages included. A file the plan replaced was rendered that way; a file
 * the app kept gets only the tool's entries rewritten, as `test-tiers --write` would.
 */
function planTiersForm(plan, { root, target, kitManifest, pluginIds = [] }) {
  let tiers
  try {
    tiers = testTiers(target.dir, { manifest: kitManifest, env: {}, plugins: pluginIds })
  } catch {
    return []
  }
  // A kit package's tests are in the release; an installed plugin package's in the app.
  const hasTests = (id, kind) =>
    existsSync(
      path.join(pluginIds.includes(id) ? root : target.dir, PACKAGES_DIR, id, 'tests', kind)
    )
  const edited = []
  for (const rel of TIERS_FILES) {
    const planned = plan.writes.find(w => w.path === rel)
    if (planned && planned.kind === 'delete') continue
    const text = planned
      ? planned.bytes.toString('utf8')
      : existsSync(path.join(root, rel))
        ? readFileSync(path.join(root, rel), 'utf8')
        : null
    if (text == null) continue
    const next = tiersForm(rel, text, target.dir, tiers, hasTests)
    if (next === text) continue
    if (planned) planned.bytes = Buffer.from(next, 'utf8')
    else write(plan, rel, { kind: 'file', bytes: Buffer.from(next, 'utf8') }, 'tiers')
    edited.push(rel)
    plan.regenerated.push({
      path: rel,
      by: 'the test tiers: the packages the app owns, the rest skipped',
    })
  }
  return edited
}

/**
 * The parts whose new files an upgrade does not add: an example or feature the base release
 * shipped whose anchor the app no longer has (the app removed it), and an example new in the
 * target (examples reach a fresh copy only; an app takes one by hand). `[{ id, matches(rel) }]`,
 * from the target's surface list (its paths are the ones a new file is checked against).
 */
function removedSurfaces(root, base, target) {
  const baseIds = new Set((base.treeManifest?.surfaces ?? []).map(s => s.id))
  const out = []
  for (const s of target.treeManifest?.surfaces ?? []) {
    if (typeof s.anchor !== 'string') continue
    const arriving = !baseIds.has(s.id)
    if (arriving ? s.kind !== 'example' : existsSync(path.join(root, s.anchor))) continue
    const globs = Array.isArray(s.paths) ? s.paths : []
    out.push({ id: s.id, matches: rel => matchesAny(rel, globs) })
  }
  return out
}

// ------------------------------------------------------------------ .rocketflare.json

function planManifest(plan, { base, target, kitManifest, today }) {
  const next = structuredClone(kitManifest)
  next.format = KIT_MANIFEST_FORMAT
  next.kit = { ...next.kit, version: target.version, commit: target.commit }
  next.history = [
    ...(Array.isArray(next.history) ? next.history : []),
    {
      from: base.commit,
      to: target.commit,
      at: today,
      versions: `${base.version} → ${target.version}`,
    },
  ]
  for (const key of RETIRED_KEYS) {
    if (!(key in next) && !(`$${key}` in next)) continue
    delete next[key]
    delete next[`$${key}`]
    plan.manifestKeys.updated.push(key)
  }
  const A = base.treeManifest ?? {}
  const B = target.treeManifest ?? {}
  // The kit's own keys: the release's value where the app still holds the base's.
  for (const key of [...new Set([...Object.keys(A), ...Object.keys(B)])]) {
    const bare = key.startsWith('$') ? key.slice(1) : key
    if (APP_KEYS.includes(bare) || KIT_ONLY_KEYS.includes(bare) || RETIRED_KEYS.includes(bare))
      continue
    if (deepEqual(A[key], B[key])) continue
    if (!(key in next) && !(key in A)) {
      // Added by the target and absent from the app: a new key arrives.
      next[key] = B[key]
      plan.manifestKeys.updated.push(key)
    } else if (deepEqual(next[key], A[key])) {
      if (key in B) next[key] = B[key]
      else delete next[key]
      plan.manifestKeys.updated.push(key)
    } else plan.manifestKeys.kept.push(key)
  }
  // Surfaces: the kit's examples and features, by id. A plugin the app installed is the app's.
  const baseIds = new Set((A.surfaces ?? []).map(s => s.id))
  const targetById = new Map((B.surfaces ?? []).map(s => [s.id, s]))
  const surfaces = []
  for (const s of next.surfaces ?? []) {
    if (targetById.has(s.id)) surfaces.push(targetById.get(s.id))
    else if (!baseIds.has(s.id)) surfaces.push(s)
  }
  // A surface new in the target arrives with its files, unless it is an example (examples reach a
  // fresh copy only: `removedSurfaces` adds none of its files). One the base had and the app no
  // longer records is one the app removed: it does not come back.
  for (const s of B.surfaces ?? []) {
    if (surfaces.some(o => o.id === s.id) || baseIds.has(s.id) || s.kind === 'example') continue
    surfaces.push(s)
  }
  if (!deepEqual(surfaces, next.surfaces ?? [])) {
    next.surfaces = surfaces
    plan.manifestKeys.updated.push('surfaces')
  }
  write(plan, KIT_MANIFEST, { kind: 'file', bytes: Buffer.from(formatJson(next)) }, 'manifest')
}

// ------------------------------------------------------------------ the report's other sections

function planReport(plan, { root, base, target }) {
  // Dependencies: what each sealed package is tested with, before and after.
  for (const [id, pkg] of Object.entries(target.manifest.packages)) {
    const before = base.manifest.packages[id]?.dependencies ?? {}
    const after = pkg.dependencies ?? {}
    for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(
      byteOrder
    )) {
      if (before[name] === after[name]) continue
      plan.dependencies.packages.push({
        package: id,
        name,
        from: before[name] ?? null,
        to: after[name] ?? null,
      })
    }
  }
  // A workspace package.json the plan does not replace, whose dependencies on kit packages the
  // release changes.
  for (const rel of target.files.filter(
    f => /(^|\/)package\.json$/.test(f) && !sealedPackageOf(f)
  )) {
    if (plan.writes.some(w => w.path === rel)) continue
    const deps = dir => {
      const pkg = readJsonAt(dir, rel)
      return Object.fromEntries(
        ['dependencies', 'devDependencies']
          .flatMap(s => Object.entries(pkg?.[s] ?? {}))
          .filter(([n]) => ['@rocketflare/kit-', '@rocketflare/plugin-'].some(p => n.startsWith(p)))
      )
    }
    const before = deps(base.dir)
    const after = deps(target.dir)
    if (!existsSync(path.join(root, rel))) continue
    for (const name of Object.keys(after)) {
      if (!(name in before))
        plan.dependencies.packageJson.push({ file: rel, add: name, spec: after[name] })
    }
    for (const name of Object.keys(before)) {
      if (!(name in after)) plan.dependencies.packageJson.push({ file: rel, remove: name })
    }
  }
  // SQL supplements: where they changed.
  for (const [id, pkg] of Object.entries(target.manifest.packages)) {
    for (const file of Object.keys(pkg.files)) {
      if (!/\.(m?[jt]s)$/.test(file)) continue
      const rel = `${PACKAGES_DIR}/${id}/${file}`
      const text = readFileSync(path.join(target.dir, rel), 'utf8')
      if (
        !/\bsqlSupplements\s*\(/.test(text) ||
        file.includes('/tests/') ||
        file.startsWith('tests/')
      )
        continue
      if (/export function sqlSupplements/.test(text)) continue
      const changed = base.manifest.packages[id]?.files[file] !== pkg.files[file]
      if (changed) plan.database.supplements.push({ path: rel })
    }
  }
  // Export changes per package, from the release's ledger (`docs/ledger/<package>.json`).
  for (const id of Object.keys(target.manifest.packages).sort(byteOrder)) {
    const rows = dir => readJsonAt(dir, `docs/ledger/${id}.json`)?.rows ?? null
    const before = rows(base.dir)
    const after = rows(target.dir)
    if (!before || !after) continue
    const publicRow = r => r?.tier === 'public'
    const added = Object.keys(after).filter(k => publicRow(after[k]) && !publicRow(before[k]))
    const removed = Object.keys(before).filter(k => publicRow(before[k]) && !publicRow(after[k]))
    const changed = Object.keys(after).filter(
      k => publicRow(after[k]) && publicRow(before[k]) && after[k].hash !== before[k].hash
    )
    if (added.length + removed.length + changed.length === 0) continue
    plan.exportChanges.push({
      package: id,
      added: added.sort(),
      removed: removed.sort(),
      changed: changed.sort(),
    })
  }
  // The porting notes between the two releases: what a person must do.
  const taken = takenPaths(plan)
  for (const { version, path: file, parsed } of notesInRange(base, target)) {
    const data = parsed.data
    const howToApply = inAppNames(sectionOf(parsed.body, '## How to apply') ?? '', target.names)
    plan.notes.push({
      version,
      path: file,
      breaking: data.breaking === true,
      manual: data.manual === true,
      migrations: Array.isArray(data.migrations) ? data.migrations : [],
      howToApply,
      steps: withAnchoredEdits(noteSteps(howToApply, taken), version, plan.anchoredEdits),
      conflicts: inAppNames(sectionOf(parsed.body, '## Conflicts to expect') ?? '', target.names),
    })
    for (const m of Array.isArray(data.migrations) ? data.migrations : []) {
      plan.database.migrations.push({ version, migration: m })
    }
  }
  plan.notes.sort((a, b) => compareVersions(a.version, b.version))
}

/**
 * A porting note's text with each package name in this app's names, as the rename writes them in
 * the app (`@rocketflare/web` → `@<slug>/web`; the kit's packages keep theirs): a step that says
 * `pnpm --filter @rocketflare/web …` would match no package in the app. Only the package names: the
 * note's prose about the kit stays the kit's.
 */
export function inAppNames(text, names) {
  if (!names || !text) return text
  return text.replace(
    new RegExp(`@${KIT.slug}/[\\w.-]+`, 'g'),
    ref => applyReplacements(ref, names).text
  )
}

/**
 * The porting notes of the releases this upgrade crosses, from the target's tree: every
 * `docs/upgrades/X.Y.Z.md` after the base up to the target, oldest first. A release cut again
 * under the same version (the base and the target are one version at two commits) crosses its own
 * note. `[{ version, path, text, parsed }]`.
 */
export function notesInRange(base, target) {
  const recut = base.version === target.version
  const out = []
  for (const file of target.files.filter(f => /^docs\/upgrades\/\d+\.\d+\.\d+\.md$/.test(f))) {
    const version = file.slice('docs/upgrades/'.length, -'.md'.length)
    const afterBase = recut
      ? compareVersions(version, base.version) >= 0
      : compareVersions(version, base.version) > 0
    if (!afterBase || compareVersions(version, target.version) > 0) continue
    const text = readFileSync(path.join(target.dir, file), 'utf8')
    const parsed = parseNote(text)
    if (parsed) out.push({ version, path: file, text, parsed })
  }
  return out.sort((a, b) => compareVersions(a.version, b.version))
}

/** A step that opens by asking for nothing: the note says so in words. */
const NOTHING_STEP =
  /^(?:nothing(?: is)? (?:required|to do)|no action(?: is)? (?:required|needed)|none)\b/i
/** A later sentence that asks for something after all ("… Run `pnpm plugin check` after it."). */
const IMPERATIVE =
  /^(?:run|read|add|set|take|move|replace|remove|delete|pass|call|import|update|change|check|put|use|drop|write|make|give|rename|keep|turn|open|edit)\b/i

/** True when a step asks for nothing: it opens so, and no sentence after asks for something. */
function asksNothing(text) {
  const sentences = text.trim().split(/(?<=[.!?])\s+/)
  return NOTHING_STEP.test(sentences[0]) && !sentences.slice(1).some(x => IMPERATIVE.test(x))
}

/**
 * What this upgrade took whole: `(rel) => boolean` over a path a porting note names — a scaffold
 * file it replaced or added, or a kit package (or a file of one) it replaced, merged or added. A
 * file the app kept, anything else: not taken.
 */
function takenPaths(plan) {
  const files = new Set([...plan.scaffold.replaced, ...plan.scaffold.added].map(f => f.path))
  const pkgs = new Set([...plan.packages.swapped, ...plan.packages.added].map(p => p.id))
  // A package file the app kept (a conflict, or one it changed that the release removed): not
  // taken, nor is the package or folder that holds it.
  const p = plan.packages
  const kept = [...p.held, ...p.keptRemovedByKit, ...p.deletedByApp, ...p.appFileThere].map(
    f => f.path
  )
  return rel => {
    const clean = rel.replace(/\/+$/, '')
    if (files.has(clean)) return true
    if (kept.some(k => k === clean || k.startsWith(`${clean}/`))) return false
    const m = clean.match(/^packages\/([^/]+)(?:\/|$)/)
    return Boolean(m && pkgs.has(m[1]))
  }
}

/** `a/{b,c}.ts` → `a/b.ts`, `a/c.ts` (one level of braces, as the notes write them). */
function expandBraces(token) {
  const m = token.match(/^(.*?)\{([^{}]*)\}(.*)$/)
  if (!m) return [token]
  return m[2].split(',').flatMap(part => expandBraces(`${m[1]}${part.trim()}${m[3]}`))
}

/** The repository paths a step names: its code spans that look like one (a `/`, no space or glob). */
export function stepPaths(text) {
  const out = []
  for (const [, span] of text.matchAll(/`([^`\n]+)`/g)) {
    const token = span.trim().replace(/:\d+(?::\d+)?$/, '')
    if (!token.includes('/') || /\s|\*|^[@~/]|^\.\.?\/|:\/\/|^-/.test(token)) continue
    if (!/^[\w./{},-]+$/.test(token)) continue
    out.push(...expandBraces(token))
  }
  return [...new Set(out)]
}

/**
 * A note's "How to apply" as steps, each with what this upgrade makes of it:
 *
 * - `none`: the step asks for nothing ("Nothing is required"), or it only says to take what the
 *   upgrade took ("Take the kit packages (`packages/kit-core`)", every path it names taken);
 * - `done`: every path it names is a file this upgrade replaced or added whole, so the release's
 *   version, which already carries the change, is in place (`invite.ts`: pass …);
 * - `todo`: anything else, a step naming no path among them.
 *
 * `taken(rel)` says whether the upgrade took a path whole. `[{ text, state, paths }]`.
 */
/**
 * A step a written file cannot do, whatever files it names: one about a deployed system (deploy,
 * provision, production, staging, a dashboard, data residency or jurisdiction), or one that holds
 * only for some apps ("An app that edited…", "If the app…"), which a person judges. Read outside
 * code spans, so a path or a script name (`wrangler.staging.toml`, `deploy:staging`) does not count.
 * "If the upgrade left X alone" is not one: whether it did is what the taken files say.
 */
const PERSON_STEP = [
  /\b(?:deploy(?:s|ed|ing|ment|ments)?|provision(?:s|ed|ing)?|production|staging|jurisdiction|residency|dashboard)\b/i,
  /\ban app (?:that|which|whose|already)\b/i,
  /\bif (?:the|this|your) app\b/i,
]
export function personStep(text) {
  const prose = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ')
  return PERSON_STEP.some(re => re.test(prose))
}

export function noteSteps(howToApply, taken) {
  const items = []
  let current = null
  for (const line of (howToApply ?? '').split('\n')) {
    const marker = line.match(/^(?:\d+[.)]|[-*])\s+/)
    if (marker) {
      current = { lines: [line.slice(marker[0].length)] }
      items.push(current)
    } else if (current) current.lines.push(line)
    else if (line.trim() !== '') {
      current = { lines: [line.trim()] }
      items.push(current)
    }
  }
  return items.map(({ lines }) => {
    const text = lines.join('\n').trimEnd()
    const paths = stepPaths(text)
    let state = 'todo'
    if (asksNothing(text)) state = 'none'
    else if (paths.length > 0 && paths.every(taken)) {
      state = /^take\b/i.test(text.trim()) ? 'none' : personStep(text) ? 'todo' : 'done'
    }
    return { text, state, paths }
  })
}

/**
 * A note's steps with each one an anchored edit settled marked done (`by: 'edit'`), and each one
 * an edit could not make left to a person with why (`left`), whatever its paths said.
 */
export function withAnchoredEdits(steps, version, edits = []) {
  const mine = (edits ?? []).filter(e => e.version === version)
  if (mine.length === 0) return steps
  const byId = new Map(ANCHORED_EDITS.map(e => [e.id, e]))
  return steps.map(step => {
    if (step.state === 'none') return step
    const edit = mine.find(e => byId.get(e.id)?.step.test(step.text))
    if (!edit) return step
    if (edit.settled) return { ...step, state: 'done', by: 'edit' }
    const left = edit.files.filter(f => f.state === 'differs').map(f => `${f.path}: ${f.why}`)
    return { ...step, state: 'todo', left }
  })
}

// ------------------------------------------------------------------ what is left

/**
 * The kit packages the upgrade merged a release into where the app had edited them (a file merged,
 * held, kept against the release's removal, or the app's own file where the release adds one),
 * sorted: each one's own tests are for `/rf-upgrade` to run (`pnpm test --kit <id>`), since an
 * app's gate never collects them (`../gate/test-tiers.mjs`).
 */
export function packagesToTest(plan) {
  const p = plan.packages
  const removed = new Set((p.removed ?? []).map(r => r.id))
  const ids = [...p.merged, ...p.held, ...p.keptRemovedByKit, ...p.appFileThere].map(f => f.id)
  return [...new Set(ids)].filter(id => id && !removed.has(id)).sort(byteOrder)
}

/**
 * What the upgrade leaves for a person or an agent, in order: the package files it held (a
 * conflict) and those held before it that stay held (`held-base-missing` for one whose release
 * cannot be read, so it was not merged), then the installed plugins that do not fit the release,
 * then the generated migration's destructive statements, its statements to read
 * (`migration-review`), a question `drizzle-kit generate` stopped on, and a `format` step that
 * failed (filled by `--apply`), then every other package file it kept, then the scaffold files it
 * left alone with the kit's diff, then the rest (porting-note steps, dependencies,
 * migrations). Each item: `{ kind, files, diff?, conflict?, … }`, its paths under the
 * report's folder. The report JSON's `items` is this list: the contract with the agent.
 */
export function planItems(plan) {
  const items = []
  // First: a moved test's exemptions, carried into `kit-checks.ts` or left for a person. Until
  // they are there, the kit check that reads them fails.
  for (const m of plan.kitChecks?.moved ?? []) {
    items.push({
      kind: 'kit-checks-moved',
      files: [m.to, m.from],
      key: m.key,
      entries: m.entries,
      why: `the entries ${m.from} added were written into ${m.to} \`${m.key}\`, which the kit check reads; read them, then delete the kept copy once its other cases are moved`,
    })
  }
  for (const m of plan.kitChecks?.byHand ?? []) {
    items.push({
      kind: 'kit-checks-by-hand',
      files: [m.from, KIT_CHECKS_FILE],
      key: m.key,
      why: `move the app's entries in ${m.from} to ${KIT_CHECKS_FILE} \`${m.key}\` by hand (${m.why}): the kit check fails without them`,
    })
  }
  const p = plan.packages
  const conflicts = new Set(p.held.map(c => c.path))
  for (const c of p.held) {
    items.push({
      kind: 'conflict',
      files: [c.path],
      base: c.base,
      why: c.why,
      conflict: c.conflict,
      diff: c.diff,
      ...(c.heldSince ? { heldSince: c.heldSince } : {}),
    })
  }
  const baseMissing = new Map((p.heldBaseMissing ?? []).map(m => [m.path, m]))
  for (const [rel, record] of Object.entries(plan.held ?? {})) {
    if (conflicts.has(rel)) continue
    const missing = baseMissing.get(rel)
    if (missing) {
      // Not merged: the release it is held at cannot be read, so nothing it missed is lost.
      items.push({
        kind: 'held-base-missing',
        files: [rel],
        base: record.base,
        reason: record.reason ?? '',
        error: missing.error,
        ways: [
          `make release ${record.base} readable (fetch its tag into the kit repository the upgrade reads, or pass \`--repo\` a clone that has it) and run the upgrade again: the file is then merged from ${record.base}`,
          `or merge it by hand: ${record.base}'s file against this release's, into the app's; then remove its record from \`.rocketflare.lock.json\` \`held\``,
        ],
      })
      continue
    }
    items.push({ kind: 'held', files: [rel], base: record.base, reason: record.reason ?? '' })
  }
  for (const x of plan.plugins ?? []) {
    if (x.status !== 'incompatible' && x.status !== 'cannot-compare') continue
    items.push({
      kind: 'plugin',
      files: [`${PACKAGES_DIR}/${x.package}`],
      plugin: x.id,
      status: x.status,
      members: x.members ?? [],
      reason: x.reason ?? null,
      ways: x.ways ?? [],
    })
  }
  for (const d of plan.database.destructive ?? []) {
    items.push({
      kind: 'migration-destructive',
      files: [d.path],
      line: d.line,
      statement: d.text,
      what: d.kind,
      why: d.why,
    })
  }
  for (const d of plan.database.review ?? []) {
    items.push({
      kind: 'migration-review',
      files: [d.path],
      line: d.line,
      statement: d.text,
      what: d.kind,
      why: d.why,
    })
  }
  for (const q of plan.database.prompts ?? []) {
    items.push({ kind: 'migration-prompt', files: [MIGRATIONS_DIR], question: q })
  }
  if (plan.formatFailed) {
    items.push({
      kind: 'format-failed',
      files: plan.formatFailed.files,
      error: plan.formatFailed.error,
      command: plan.formatFailed.command,
    })
  }
  for (const w of p.warnings) {
    items.push({
      kind: 'package-warning',
      files: [`${PACKAGES_DIR}/${w.id}`],
      warning: w.warning,
      details: w.details ?? [],
    })
  }
  for (const f of p.keptRemovedByKit)
    items.push({ kind: 'package-kept-removed-by-kit', files: [f.path], diff: f.diff })
  for (const f of p.deletedByApp)
    items.push({ kind: 'package-deleted-by-app', files: [f.path], diff: f.diff })
  for (const f of p.appFileThere)
    items.push({ kind: 'package-app-file-there', files: [f.path], kit: f.kit })
  for (const id of packagesToTest(plan)) {
    items.push({
      kind: 'package-tests',
      files: [`${PACKAGES_DIR}/${id}`],
      package: id,
      command: kitTestsCommand(id),
      why: "the release was merged into the app's edits to this package: run its own tests over this app; judge each failure (the edit's intended change, then pin it in the app's own tests; or a bug), never a gate failure",
    })
  }
  const s = plan.scaffold
  for (const [cls, kind] of [
    ['changedByApp', 'scaffold-changed-by-app'],
    ['ownSinceBirth', 'scaffold-own-since-birth'],
    ['keptRemovedByKit', 'scaffold-kept-removed-by-kit'],
    ['deletedByApp', 'scaffold-deleted-by-app'],
    ['appFileThere', 'scaffold-app-file-there'],
  ]) {
    for (const f of s[cls]) {
      items.push({
        kind,
        files: [f.path],
        ...(f.diff ? { diff: f.diff } : {}),
        ...(f.kit ? { kit: f.kit } : {}),
        ...(f.why ? { why: f.why } : {}),
      })
    }
  }
  for (const n of plan.notes) {
    for (const step of (n.steps ?? []).filter(x => x.state === 'todo')) {
      items.push({
        kind: 'porting-note',
        files: [n.path],
        version: n.version,
        step: step.text,
        ...(step.left ? { left: step.left } : {}),
      })
    }
  }
  for (const d of plan.dependencies.packageJson) {
    items.push({
      kind: 'dependency',
      files: [d.file],
      ...(d.add ? { add: d.add, spec: d.spec } : { remove: d.remove }),
    })
  }
  return items
}

// ------------------------------------------------------------------ the commands after the writes

/**
 * The commands an applied upgrade runs after it has written the files, in order, each with why.
 * Every one is offline and touches no database: `db:generate`'s own scratch check (which creates
 * a database) is not run; the report names it as the next step. The gate is not among them: the
 * upgrade is done when the items it leaves are settled and the gate passes, which is the agent's
 * work (`/rf-upgrade`), not the tool's.
 */
export function upgradeCommands(plan) {
  const name = `kit-${plan.to.replaceAll('.', '-')}`
  const formatted = formattedAfterInstall(plan)
  return [
    {
      id: 'install',
      cmd: 'pnpm',
      args: ['install', '--no-frozen-lockfile'],
      why: 'the packages and their dependencies as the release has them',
    },
    ...(formatted.length > 0
      ? [
          {
            id: 'format',
            // Run in-process (`internal`); the command is what a person runs to finish it:
            // Biome over these files, then their lock hashes taken again.
            cmd: 'node',
            args: ['packages/kit-tools/bin/upgrade.mjs', '--format-written', ...formatted],
            files: formatted,
            internal: true,
            why: `the ${formatted.length} scaffold file${formatted.length === 1 ? '' : 's'} the upgrade wrote, formatted by the Biome and biome.json the install left (the release's), and recorded in the lock as formatted`,
          },
        ]
      : []),
    {
      id: 'plugin-api-doc',
      cmd: 'node',
      args: ['packages/kit-tools/bin/plugin-api-doc.mjs'],
      why: 'the plugin API reference',
      regenerates: ['docs/plugin-api.md', 'docs/plugin-surface.json'],
    },
    {
      id: 'unit-doors',
      cmd: 'node',
      args: ['packages/kit-tools/bin/unit-doors.mjs'],
      why: "the units' public functions",
      regenerates: ['apps/web/src/units/public-functions.json'],
    },
    {
      id: 'types',
      cmd: 'pnpm',
      args: ['types'],
      why: "the Worker's binding types",
      regenerates: ['apps/web/worker-configuration.d.ts'],
    },
    {
      id: 'db-generate',
      cmd: 'pnpm',
      args: ['--filter', './apps/web', 'exec', 'drizzle-kit', 'generate', '--name', name],
      capture: true,
      why: 'a migration when the release changed a table (no database is touched; run with no terminal, so a question it would ask is an item, and the new migration is read for destructive SQL)',
    },
    {
      id: 'test-tiers',
      cmd: 'node',
      args: ['packages/kit-tools/bin/test-tiers.mjs', '--write'],
      why: 'the tsconfig and Biome entries for the installed plugin packages',
    },
  ]
}

/** What Biome formats: its languages, by extension. */
const FORMATTED = /\.(?:[cm]?[jt]sx?|jsonc?|css|graphql|gql)$/

/**
 * The scaffold files the plan writes that the release's Biome formats after the install: each
 * text file replaced or added, but the tiers files and the workspace file, whose lock hash is
 * taken of a normalised form (`planScaffold`) and which the release writes as it formats them.
 */
function formattedAfterInstall(plan) {
  return (plan.writes ?? [])
    .filter(
      w =>
        (w.section === 'scaffold' || w.section === 'patched') &&
        (w.kind === 'file' || w.kind === 'exec') &&
        FORMATTED.test(w.path) &&
        !TIERS_FILES.includes(w.path) &&
        w.path !== WORKSPACE_FILE &&
        !isBinary(w.bytes ?? Buffer.alloc(0))
    )
    .map(w => w.path)
    .sort(byteOrder)
}
