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
 * carried as it is. Each one not ejected is checked against the target release first
 * (`./plugin-compat.mjs`); one that uses a kit member the target removed or broke refuses the
 * upgrade, naming the members, before anything else is planned.
 *
 * **Kit packages** (`packages/kit-*`): merged per file (`./package-merge.mjs`). A file the app has
 * not changed (it hashes as the base release lists it) is replaced by the target's; one it changed
 * is merged three ways (base, the app's, the target's) and the clean result written; a conflict
 * keeps the app's file, records it under the lock's `held` with the release it was merged from,
 * and writes the conflict and the kit's diff beside the report. A held file merges from its
 * recorded base at every later upgrade until it takes a release cleanly. A patched package whose
 * patch still applies has it carried as before; one whose patch does not apply is merged the same
 * way (the patch file is left as it is). An ejected package is the app's: never touched, the kit's
 * own diff written. A copied-out file's original is compared, and a change is reported with its
 * diff. A package the target adds arrives; one it removes goes, file by file, keeping what the app
 * changed.
 *
 * **Scaffold** (every other file the release ships, less what `isScaffoldPath` and the release's
 * `kitOnly` leave out). A file is untouched when its bytes still hash as the lock recorded (as born,
 * or as the last upgrade wrote it). It is the kit's file when, besides, the base release's file
 * rendered into the app (the rename's translation and its per-file edits, then the app's formatter)
 * gives those same bytes: that is the file the rename made. Then, and only then, the target's file
 * rendered the same way replaces it. A file the app changed is left alone and the kit's diff,
 * rendered into the app's names, is written beside the report; so is a file the rename wrote
 * itself (`brand.ts`, `SECURITY.md`, a root `package.json` the app has numbered): untouched, but not
 * the kit's. A file the app deleted stays deleted. A file new in the target is added, unless it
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
  TYPECHECK_PROGRAMS,
  testTiers,
  writtenFormEdits,
} from '../gate/test-tiers.mjs'
import { formatJson } from '../repository/json-format.mjs'
import { repoPathProblem } from '../repository/repo-paths.mjs'
import {
  applyReplacements,
  deriveNames,
  isBinary,
  isExcluded,
} from '../setup/internal/rename-lib.mjs'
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
import { readOwnership } from './ownership.mjs'
import { decidePackageFiles } from './package-merge.mjs'
import { comparePluginWithKit } from './plugin-compat.mjs'
import {
  buildLock,
  byteOrder,
  classifyPluginFolders,
  formatLock,
  hashBytes,
  isScaffoldPath,
  KIT_MANIFEST,
  KIT_MANIFEST_FORMAT,
  kitPluginRemoved,
  lockPluginRow,
  PACKAGES_DIR,
  PATCHES_DIR,
  packageDigest,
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
import { applyFilePatchAcross, createFilePatch, formatPatch, parsePatch } from './unified-diff.mjs'

/** The plan's and the JSON report's own format; it rises only when a field changes meaning. */
export const PLAN_FORMAT = 1

/** The root `package.json` files the rename strips of kit-only scripts. */
const PACKAGE_JSONS = Object.freeze(['package.json', 'apps/web/package.json'])
const CLAUDE_SETTINGS = '.claude/settings.json'
/** The files whose package-test entries `kit:own` and the test tiers rewrite. */
const TIERS_FILES = Object.freeze([...TYPECHECK_PROGRAMS.map(p => p.config), BIOME_CONFIG])

/**
 * The `.rocketflare.json` keys that are the app's own: an upgrade never takes the release's value.
 * `kit` is the app's too, except `version` and `commit`, which the upgrade sets.
 */
/** Keys the rename drops from a copy: only the kit's own checks read them. */
const KIT_ONLY_KEYS = Object.freeze(['retiredSurfaces'])
const APP_KEYS = Object.freeze([
  'format',
  'app',
  'kit',
  'ownership',
  'overrides',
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
const fromLatin1 = text => Buffer.from(text, 'latin1')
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
 * Everything the plan reads from the app: `{ kitManifest, names, ownership, lock, lockText,
 * appVersion }`, or `{ error }`.
 */
export function appState(root) {
  const kitManifest = readKitManifest(root)
  if (!kitManifest) return { error: `${KIT_MANIFEST} is missing or unreadable` }
  if (kitManifest.app == null) {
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
      patched: [],
      ejected: [],
      merged: [],
      held: [],
      deletedByApp: [],
      keptRemovedByKit: [],
      appFileThere: [],
      warnings: [],
    },
    // The lock's `held` as the upgrade leaves it: each package file the app keeps against a
    // conflict, with the release it was merged from (`./package-merge.mjs`).
    held: {},
    // What is left for a person or an agent, in order (`planItems`): the report JSON's contract.
    items: [],
    plugins: [],
    copyOuts: [],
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
    },
    manifestKeys: { updated: [], kept: [] },
    regenerated: [],
    dependencies: { packages: [], overrides: [], packageJson: [] },
    // `generated` and `destructive` are filled by `--apply` from the migration `drizzle-kit
    // generate` wrote; `prompts` names a generate that stopped to ask (a rename it cannot decide).
    database: {
      supplements: [],
      warnings: [],
      migrations: [],
      generated: [],
      destructive: [],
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
  const ownership = readOwnership(kitManifest, { packages: [...kitIds, ...pluginIds] })
  if (ownership.problems.length > 0) {
    return refuse(
      plan,
      'ownership',
      '`.rocketflare.json` `ownership` or `overrides` is malformed',
      ownership.problems
    )
  }
  // The base renders as the app was born: owning no package. The target as the app is now.
  const asApp = { app: {}, ownership: {} }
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
    ownership,
    compare: input.comparePlugin ?? comparePluginWithKit,
  })
  if (plan.refusals.length > 0) return finish(plan, 'refused')
  const lockPackages = {}
  planPackages(plan, {
    root,
    base,
    target,
    ownership,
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
  planRunsCode(plan, seen)
  planManifest(plan, { base, target, kitManifest, today })
  planReport(plan, { root, base, target, ownership })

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
 * plugin package's bytes and its lock row as they are. A plugin the app ejected is the app's to
 * keep fitting (`ejected`, not compared). A plugin that uses a kit member the target removed or
 * broke is an item in the report (`incompatible`, the members and the ways named): the agent
 * applying the upgrade fixes it or upgrades the plugin; one that cannot be compared is a warning.
 * A target release that ships a kit package under an installed plugin's folder name refuses: the
 * two would be one folder, and the upgrade cannot write one without the other.
 */
function planPlugins(plan, { root, target, pluginIds, lock, ownership, compare }) {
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
    if (ownership.packages[id]?.mode === 'eject') {
      entry.status = 'ejected'
      entry.reason = "ejected: the app's own, so its fit with the release is the app's to keep"
      continue
    }
    const fit = compare(
      {
        id: pluginId,
        package: id,
        version,
        uses: pluginJson.uses && typeof pluginJson.uses === 'object' ? pluginJson.uses : null,
        hashes:
          pluginJson.hashes && typeof pluginJson.hashes === 'object' ? pluginJson.hashes : null,
        hashesFrom: typeof pluginJson.hashesFrom === 'string' ? pluginJson.hashesFrom : null,
      },
      { version: target.version, dir: target.dir }
    )
    entry.status = fit.status
    entry.members = fit.members ?? []
    entry.reason = fit.reason ?? null
    const broken = entry.members.filter(m => m.change === 'removed' || m.change === 'breaking')
    if (fit.status === 'incompatible' || broken.length > 0) {
      entry.status = 'incompatible'
      entry.ways = [
        `pnpm plugin upgrade ${pluginId}   (to a release of it that fits ${target.version}; \`pnpm plugin list --available\` lists them)`,
        `pnpm kit:own ${id} eject --reason "…"   (the package becomes the app's, and keeping it fitting the kit is the app's work)`,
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
  { root, base, target, ownership, lockPackages, kitManifest, lock, heldBase, scratch }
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
    if (
      kitPluginRemoved(kitManifest, id) &&
      !existsSync(path.join(root, PACKAGES_DIR, id)) &&
      !ownership.packages[id]
    )
      continue
    const prefix = `${PACKAGES_DIR}/${id}/`
    const inBase = base.manifest.packages[id]
    const inTarget = target.manifest.packages[id]
    const record = ownership.packages[id]
    const mode = record?.mode ?? 'sealed'
    const heldHere = heldUnder(lock.held, prefix)
    const targetFiles = inTarget?.files ?? {}
    const baseFiles = inBase?.files ?? {}
    const changed = Object.keys(targetFiles).filter(f => baseFiles[f] !== targetFiles[f])
    const gone = Object.keys(baseFiles).filter(f => !(f in targetFiles))
    if (mode === 'eject') {
      // The app's: never touched. A release that drops it leaves it the app's all the same.
      Object.assign(plan.held, heldHere)
      if (inTarget) lockPackages[id] = { shipped: inTarget.digest }
      const diff = packageDiff(id, base, target, [...changed, ...gone])
      const rel = `diffs/${id}.diff`
      if (diff) plan.diffs.push({ path: rel, text: diff })
      plan.packages.ejected.push({
        id,
        changed: changed.length + gone.length,
        diff: diff ? rel : null,
        ...(inTarget ? {} : { removedByRelease: true }),
      })
      continue
    }
    if (inTarget) lockPackages[id] = { shipped: inTarget.digest }
    const patchFile = path.join(root, PATCHES_DIR, `${id}.patch`)
    if (mode === 'patch' && inTarget && existsSync(patchFile)) {
      // The patch carried across, as before; one that no longer applies falls to the merge.
      const trial = { from: plan.from, refusals: [] }
      const patched = patchTarget(trial, { root, id, base, target })
      if (patched) {
        Object.assign(plan.held, heldHere)
        for (const [file, entry] of patched.files) {
          const rel = `${prefix}${file}`
          const now = readEntry(root, rel)
          if (!now || !sameBytes(now.bytes, entry.bytes) || now.kind !== entry.kind) {
            write(plan, rel, entry, 'packages')
          }
        }
        for (const file of patched.deletes) {
          write(plan, `${prefix}${file}`, { kind: 'delete' }, 'packages')
        }
        lockPackages[id].patched = patched.digest
        const resaved = patched.patchText !== patched.previousText
        if (resaved) {
          write(
            plan,
            `${PATCHES_DIR}/${id}.patch`,
            { kind: 'file', bytes: fromLatin1(patched.patchText) },
            'packages'
          )
        }
        plan.packages.patched.push({
          id,
          files: patched.parts,
          drift: patched.drift,
          resaved,
          changed: changed.length + gone.length,
        })
        continue
      }
      plan.packages.warnings.push({
        id,
        warning: `${PATCHES_DIR}/${id}.patch does not apply to release ${target.version}'s ${id}, so its files were merged one by one instead; the patch file is left as it was and no longer describes the package`,
        details: trial.refusals.flatMap(r => r.details ?? []),
      })
    } else if (mode === 'patch' && inTarget) {
      // Opened for a patch with nothing saved: merged like any other package.
      plan.packages.patched.push({
        id,
        files: [],
        drift: [],
        resaved: false,
        unsaved: true,
        changed: changed.length + gone.length,
      })
    }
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
  // Copied-out files: the package moves on; the app's copy does not.
  for (const [key, record] of Object.entries(ownership.files)) {
    const [id, ...rest] = key.split('/')
    const file = rest.join('/')
    const before = base.manifest.packages[id]?.files[file] ?? null
    const after = target.manifest.packages[id]?.files[file] ?? null
    if (before === after) continue
    const rel = `${PACKAGES_DIR}/${id}/${file}`
    const diffPath = `diffs/copy-out/${id}/${file}.diff`
    const diff = createFilePatch(
      rel,
      before === null ? null : latin1(readFileSync(path.join(base.dir, rel))),
      after === null ? null : latin1(readFileSync(path.join(target.dir, rel)))
    )
    plan.diffs.push({ path: diffPath, text: diff })
    plan.copyOuts.push({
      key,
      to: record.to,
      change: after === null ? 'removed' : 'changed',
      diff: diffPath,
    })
  }
}

/** A target file as a write: its bytes and git mode. */
function targetEntry(target, rel) {
  const entry = readEntry(target.dir, rel)
  const kind = target.modes?.[rel] ?? entry.kind
  return { kind: kind === 'exec' ? 'exec' : kind, bytes: entry.bytes }
}

/** The kit's diff for one package from base to target, over `files`. Empty when none changed. */
function packageDiff(id, base, target, files) {
  const parts = []
  for (const file of [...new Set(files)].sort(byteOrder)) {
    const rel = `${PACKAGES_DIR}/${id}/${file}`
    const before = readEntry(base.dir, rel)
    const after = readEntry(target.dir, rel)
    parts.push(
      createFilePatch(rel, before ? latin1(before.bytes) : null, after ? latin1(after.bytes) : null)
    )
  }
  return formatPatch(parts)
}

/**
 * The target's files of a patched package with the app's patch applied: `{ files: Map<file,
 * entry>, deletes, digest, patchText, previousText, parts, drift }`, or null with a refusal
 * recorded. Every part of the patch must apply; one that does not refuses the upgrade.
 *
 * The one implementation for both kinds of sealed package: `pnpm plugin upgrade` carries a patch
 * on a plugin package (`plugin-<id>`) through it too. `base` and `target` are release trees in the
 * app's layout (`<dir>/packages/<id>/…`), each with its release manifest (`manifest.packages[id]`)
 * and `version`; `plan` needs `from` and `refusals`.
 */
export function patchTarget(plan, { root, id, base, target }) {
  const patchRel = `${PATCHES_DIR}/${id}.patch`
  const prefix = `${PACKAGES_DIR}/${id}/`
  const shipped = target.manifest.packages[id].files
  const files = new Map()
  for (const file of Object.keys(shipped)) files.set(file, targetEntry(target, `${prefix}${file}`))
  const previousText = latin1(readFileSync(path.join(root, patchRel)))
  const parsed = parsePatch(previousText)
  const refuseWith = (reason, details) => {
    plan.refusals.push({
      code: 'patch-does-not-apply',
      id,
      patch: patchRel,
      files: 'error' in parsed ? [] : parsed.files.map(p => p.newPath ?? p.oldPath),
      reason,
      details,
      ways: [
        `pnpm kit:own ${id} release --apply   (give the patch back: the package is the release's again; after the upgrade, make the edit again and \`pnpm kit:own ${id} patch --save --apply\`)`,
        `pnpm kit:own ${id} eject --reason "…" --apply   (keep the package as it is, as the app's own; the upgrade then leaves it alone and writes the kit's diff)`,
        `or stay on ${plan.from} until a release this patch applies to, or that makes it unnecessary`,
      ],
    })
    return null
  }
  if ('error' in parsed) return refuseWith(`${patchRel} cannot be read: ${parsed.error}`, [])
  const failures = []
  const parts = []
  const drift = []
  const touched = new Map()
  for (const part of parsed.files) {
    const rel = part.newPath ?? part.oldPath
    if (
      !rel.startsWith(prefix) ||
      (part.oldPath && part.newPath && part.oldPath !== part.newPath)
    ) {
      failures.push(`${rel}: a patch part outside ${prefix}, or a rename`)
      continue
    }
    const file = rel.slice(prefix.length)
    const current = touched.has(file)
      ? touched.get(file)
      : files.has(file)
        ? latin1(files.get(file).bytes)
        : null
    if (part.oldPath === null && current !== null) {
      failures.push(`${rel}: the patch adds this file, and release ${target.version} ships one`)
      continue
    }
    if (part.oldPath !== null && current === null) {
      failures.push(`${rel}: release ${target.version} no longer ships this file`)
      continue
    }
    // The patch applies to the base release's file exactly (kit:verify said so); the hunks follow
    // the release's own edits from there.
    const baseRel = path.join(base.dir, `${prefix}${file}`)
    const baseText =
      part.oldPath === null || touched.has(file) || !existsSync(baseRel)
        ? (current ?? '')
        : latin1(readFileSync(baseRel))
    const applied = applyFilePatchAcross(baseText, current ?? '', part)
    if ('error' in applied) {
      failures.push(
        `${rel}: ${applied.error}`,
        ...applied.failed.map(
          f => `  hunk ${f.hunk} ${f.header} (line ${f.at} in release ${base.version})`
        )
      )
      continue
    }
    if (applied.offsets.some(o => o !== 0)) drift.push({ file: rel, offsets: applied.offsets })
    touched.set(file, part.newPath === null ? null : applied.text)
    if (!parts.includes(rel)) parts.push(rel)
  }
  if (failures.length > 0) {
    return refuseWith(
      `the patch ${patchRel} does not apply to release ${target.version}'s ${id}, so nothing was written`,
      failures
    )
  }
  const out = {
    files: new Map(),
    deletes: [],
    digest: null,
    patchText: '',
    previousText,
    parts,
    drift,
  }
  const after = {}
  for (const [file, entry] of files) {
    if (touched.has(file)) continue
    out.files.set(file, entry)
    after[file] = hashBytes(entry.bytes)
  }
  const newParts = new Map()
  for (const [file, text] of touched) {
    const original = files.has(file) ? latin1(files.get(file).bytes) : null
    if (text !== null) {
      out.files.set(file, { kind: files.get(file)?.kind ?? 'file', bytes: fromLatin1(text) })
      after[file] = hashBytes(fromLatin1(text))
    }
    newParts.set(file, createFilePatch(`${prefix}${file}`, original, text))
  }
  // The app's files of the package now: the base's, plus what the old patch added, less what it
  // deleted. Any of them the patched target does not have goes.
  const appFiles = new Set(Object.keys(base.manifest.packages[id]?.files ?? {}))
  for (const part of parsed.files) {
    const rel = part.newPath ?? part.oldPath
    const file = rel.slice(prefix.length)
    if (part.oldPath === null) appFiles.add(file)
    if (part.newPath === null) appFiles.delete(file)
  }
  for (const file of appFiles) if (!out.files.has(file)) out.deletes.push(file)
  out.digest = packageDigest(after)
  // The parts in the order the old patch had them, so a re-save with nothing moved is the same bytes.
  const order = []
  for (const part of parsed.files) {
    const file = (part.newPath ?? part.oldPath).slice(prefix.length)
    if (!order.includes(file)) order.push(file)
  }
  out.patchText = formatPatch(order.map(file => newParts.get(file) ?? ''))
  return out
}

// ------------------------------------------------------------------ scaffold

const WORKSPACE_FILE = 'pnpm-workspace.yaml'
/** Where `drizzle-kit generate` writes the app's migrations (`apps/web/drizzle.config.ts`). */
export const MIGRATIONS_DIR = 'apps/web/migrations'

/** The package name an override selector pins: `name`, `name@range`, `parent>name`, `@s/n@r`. */
function overrideName(selector) {
  const last = selector.split('>').at(-1) ?? selector
  const at = last.lastIndexOf('@')
  return at > 0 ? last.slice(0, at) : last
}

/** `[start, end)` line indices of the top-level `overrides:` block's entries, or null. */
function overridesBlock(lines) {
  const head = lines.findIndex(l => /^overrides:\s*$/.test(l))
  if (head === -1) return null
  let end = head + 1
  while (end < lines.length && /^\s+\S/.test(lines[end])) end += 1
  return { head, start: head + 1, end }
}

/** The selector of one override entry line, quotes removed, or null. */
function entrySelector(line) {
  const m = /^\s+(['"]?)(.+?)\1\s*:/.exec(line)
  return m ? m[2] : null
}

/** The `overrides:` entry lines (with their newline) that pin one of `names`. */
export function overrideLines(text, names) {
  if (names.length === 0) return []
  const lines = text.split('\n')
  const block = overridesBlock(lines)
  if (!block) return []
  return lines
    .slice(block.start, block.end)
    .filter(l => names.includes(overrideName(entrySelector(l) ?? '')))
    .map(l => `${l}\n`)
}

/** The workspace file without the override entries pinning `names` (and no empty block left). */
export function withoutOverrides(text, names) {
  if (names.length === 0) return text
  const lines = text.split('\n')
  const block = overridesBlock(lines)
  if (!block) return text
  const kept = lines
    .slice(block.start, block.end)
    .filter(l => !names.includes(overrideName(entrySelector(l) ?? '')))
  const entries = kept.filter(l => entrySelector(l) !== null)
  const head = entries.length === 0 ? [] : [lines[block.head], ...kept]
  return [...lines.slice(0, block.head), ...head, ...lines.slice(block.end)].join('\n')
}

/** The workspace file with `entries` in its `overrides:` block, replacing the same selectors. */
export function withOverrides(text, entries) {
  if (entries.length === 0) return text
  const selectors = entries.map(e => entrySelector(e))
  const lines = text.split('\n')
  const block = overridesBlock(lines)
  const added = entries.map(e => e.replace(/\n$/, ''))
  if (!block) {
    const body = text.endsWith('\n') ? text : `${text}\n`
    return `${body}overrides:\n${added.join('\n')}\n`
  }
  const kept = lines
    .slice(block.start, block.end)
    .filter(l => !selectors.includes(entrySelector(l)))
  return [...lines.slice(0, block.start), ...kept, ...added, ...lines.slice(block.end)].join('\n')
}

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
  // The app's files are compared on the form the rename gave them: a tiers file as the app owning
  // no package (what `kit:own` writes into it is the tool's, not the app's), and the workspace file
  // without the dependency overrides the app recorded in `.rocketflare.json` `overrides`.
  const overrideNames = Object.keys(kitManifest.overrides ?? {})
  const nextTiers = testTiers(target.dir, { manifest: asApp, env: {} })
  const formOf = (dir, tiers) => (rel, entry) => {
    if (!entry || entry.kind === 'symlink' || entry.kind === 'directory') return entry
    let text = null
    if (TIERS_FILES.includes(rel)) text = tiersForm(rel, entry.bytes.toString('utf8'), dir, tiers)
    if (rel === WORKSPACE_FILE) text = withoutOverrides(entry.bytes.toString('utf8'), overrideNames)
    return text === null ? entry : { kind: entry.kind, bytes: Buffer.from(text, 'utf8') }
  }
  const normalised = formOf(base.dir, base.tiers)
  const nextNormalised = formOf(target.dir, nextTiers)
  const hashOf = (rel, entry) => scaffoldHash(rel, entry.bytes)
  // The app's recorded overrides, carried into a workspace file the upgrade replaces.
  const appWorkspace = readEntry(root, WORKSPACE_FILE)
  const carried = appWorkspace
    ? overrideLines(appWorkspace.bytes.toString('utf8'), overrideNames)
    : []
  const withCarried = (rel, entry) => {
    if (rel !== WORKSPACE_FILE || carried.length === 0) return entry
    plan.dependencies.overridesCarried = carried.map(l => l.trim())
    return {
      kind: entry.kind,
      bytes: Buffer.from(withOverrides(entry.bytes.toString('utf8'), carried), 'utf8'),
    }
  }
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
    const untouched = !variant && appNorm != null && scaffold[rel] === hashOf(rel, appNorm)
    decisions.push({ rel, kitBefore, kitAfter, app, appNorm, untouched, variant })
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

  for (const d of decisions) {
    const { rel, kitBefore, kitAfter, appNorm, untouched, variant } = d
    let { app } = d
    const before = kitBefore ? renderedBase.get(rel) : null
    const after = kitAfter ? renderedTarget.get(rel) : null
    const isKits = untouched && before && sameBytes(before.bytes, appNorm.bytes)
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
        plan.scaffold.removed.push({ path: rel })
      } else {
        plan.scaffold.keptRemovedByKit.push({ path: rel, diff: kitDiff() })
      }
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
        why: APP_OWNED_PATHS.includes(rel) ? "the app's own unit list" : "the app's agent guidance",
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
    const written = withCarried(rel, after)
    seen.get(rel).after = written.bytes
    scaffold[rel] = hashOf(rel, nextNormalised(rel, written))
    // The release changed the kit's file, and rendered into this app it is still the same bytes
    // (a root `package.json` whose only change was the kit's version): nothing to write.
    if (sameBytes(written.bytes, app.bytes) && written.kind === app.kind) continue
    write(plan, rel, written, 'scaffold')
    plan.scaffold.replaced.push({ path: rel })
  }
  const wasUntouched = rel => {
    const app = readEntry(root, rel)
    const appNorm = app && app.kind !== 'directory' ? normalised(rel, app) : null
    return appNorm != null && lock.scaffold?.[rel] === hashOf(rel, appNorm)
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
  const A = base.treeManifest ?? {}
  const B = target.treeManifest ?? {}
  // The kit's own keys: the release's value where the app still holds the base's.
  for (const key of [...new Set([...Object.keys(A), ...Object.keys(B)])]) {
    const bare = key.startsWith('$') ? key.slice(1) : key
    if (APP_KEYS.includes(bare) || KIT_ONLY_KEYS.includes(bare)) continue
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

function planReport(plan, { root, base, target, ownership }) {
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
  for (const [name, record] of Object.entries(ownership.overrides ?? {})) {
    const tested = [
      ...new Set(
        Object.values(target.manifest.packages)
          .map(p => p.dependencies?.[name] ?? p.devDependencies?.[name])
          .filter(Boolean)
      ),
    ]
    plan.dependencies.overrides.push({
      name,
      version: record.version,
      release: tested,
      caughtUp: tested.length > 0 && tested.every(v => v === record.version),
    })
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
  // SQL supplements: where they changed, and where one sits in a package the app patched.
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
      const mode = ownership.packages[id]?.mode
      if (mode === 'patch' || mode === 'eject') {
        plan.database.warnings.push(
          `${rel} declares SQL supplements and ${id} is ${mode === 'patch' ? 'patched' : 'ejected'}: \`pnpm db:migrate\` applies them from the app's copy, so check they still create what the release's tables need`
        )
      }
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
    const howToApply = sectionOf(parsed.body, '## How to apply') ?? ''
    plan.notes.push({
      version,
      path: file,
      breaking: data.breaking === true,
      manual: data.manual === true,
      migrations: Array.isArray(data.migrations) ? data.migrations : [],
      howToApply,
      steps: noteSteps(howToApply, taken),
      conflicts: sectionOf(parsed.body, '## Conflicts to expect') ?? '',
    })
    for (const m of Array.isArray(data.migrations) ? data.migrations : []) {
      plan.database.migrations.push({ version, migration: m })
    }
  }
  plan.notes.sort((a, b) => compareVersions(a.version, b.version))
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
 * file it replaced or added, or a kit package (or a file of one) it replaced, merged, added or
 * carried a patch across. An ejected package, a file the app kept, anything else: not taken.
 */
function takenPaths(plan) {
  const files = new Set([...plan.scaffold.replaced, ...plan.scaffold.added].map(f => f.path))
  const pkgs = new Set(
    [...plan.packages.swapped, ...plan.packages.added, ...plan.packages.patched].map(p => p.id)
  )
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
      state = /^take\b/i.test(text.trim()) ? 'none' : 'done'
    }
    return { text, state, paths }
  })
}

// ------------------------------------------------------------------ what is left

/**
 * What the upgrade leaves for a person or an agent, in order: the package files it held (a
 * conflict) and those held before it that stay held, then the installed plugins that do not fit
 * the release, then the generated migration's destructive statements and a question
 * `drizzle-kit generate` stopped on (filled by `--apply`), then every other package file it kept, then the scaffold files it left alone with
 * the kit's diff, then the rest (copied-out originals, ejected packages, porting-note steps,
 * dependencies, migrations). Each item: `{ kind, files, diff?, conflict?, … }`, its paths under the
 * report's folder. The report JSON's `items` is this list: the contract with the agent.
 */
export function planItems(plan) {
  const items = []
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
  for (const [rel, record] of Object.entries(plan.held ?? {})) {
    if (conflicts.has(rel)) continue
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
  for (const q of plan.database.prompts ?? []) {
    items.push({ kind: 'migration-prompt', files: [MIGRATIONS_DIR], question: q })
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
  for (const c of plan.copyOuts)
    items.push({ kind: 'copy-out', files: [c.to], change: c.change, diff: c.diff })
  for (const e of p.ejected) {
    if (e.diff) items.push({ kind: 'ejected', files: [`${PACKAGES_DIR}/${e.id}`], diff: e.diff })
  }
  for (const n of plan.notes) {
    for (const step of (n.steps ?? []).filter(x => x.state === 'todo')) {
      items.push({ kind: 'porting-note', files: [n.path], version: n.version, step: step.text })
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
            cmd: 'biome',
            args: ['check', '--write'],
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
      why: 'the tsconfig and Biome entries for the packages the app owns',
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
        w.section === 'scaffold' &&
        (w.kind === 'file' || w.kind === 'exec') &&
        FORMATTED.test(w.path) &&
        !TIERS_FILES.includes(w.path) &&
        w.path !== WORKSPACE_FILE &&
        !isBinary(w.bytes ?? Buffer.alloc(0))
    )
    .map(w => w.path)
    .sort(byteOrder)
}
