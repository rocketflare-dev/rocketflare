/**
 * The upgrade's plan: every decision `pnpm kit:upgrade` makes, made before anything is written.
 * `planUpgrade` reads the app, the release it is on (the base) and the release it goes to (the
 * target), both already fetched and verified (`./release-tree.mjs`), and returns the exact bytes of
 * every file it would write and every path it would delete, the records it would rewrite and the
 * report's sections. It writes nothing outside `.upgrade/<version>/` (the formatter's scratch
 * space and the diffs the report points at). `./upgrade-run.mjs` carries a plan out.
 *
 * **No record.** What the app changed is told by comparing it with the release it is on
 * (`.rocketflare.json` `kit.version`, fetched and verified), never by a lock: differences resolve
 * at upgrade time, against that base. The one exception is the upgrade from a release that wrote
 * `.rocketflare.lock.json` (1.0–1.5): it reads that file's `held` records once, merges each held
 * file from its recorded base (`./legacy-lock.mjs`), and deletes the file ("Retired records").
 *
 * **Plugin packages** (`packages/plugin-*` the app installed, each held to its own release
 * manifest): never written. Each one is checked against the target release first
 * (`./plugin-compat.mjs`); one that uses a kit member the target removed or broke is an item in the
 * report, naming the members.
 *
 * **Kit packages** (`packages/kit-*`): merged per file (`./package-merge.mjs`). A file the app has
 * not changed (it hashes as the base release lists it) is replaced by the target's; one it changed
 * is merged three ways (base, the app's, the target's) and the clean result written. A text
 * conflict is written with its markers (`conflict`), to resolve before the gate; a conflict that
 * cannot be written so keeps the app's file (`conflict-kept`), the kit's side beside the report.
 * A package the target adds arrives; one it removes goes, file by file, keeping what the app
 * changed.
 *
 * **Scaffold** (every other file the release ships, less what `isScaffoldPath` and the release's
 * `kitOnly` leave out). A file is the kit's when the base release's file rendered into the app (the
 * rename's translation and its per-file edits, then the app's formatter) gives its bytes: that is
 * the file the rename (or the last upgrade) made. Then, and only then, the target's file rendered
 * the same way replaces it. A file that already is the target's, rendered, is current: nothing to
 * write, no item. Any other file the app changed (one the rename wrote itself, `brand.ts`,
 * a root `package.json` the app has numbered, included) is merged three ways: the
 * base release rendered, the app's file, the target rendered. A clean merge that `mergeBreaks`
 * finds nothing wrong with is written (`merged`, the kit's diff beside the report); otherwise the
 * app's file stays as it is, never with markers, and the kit's change is a suggestion
 * (`suggestions/<path>.diff`, and `.conflict` with the merge) for a person. A file the app owns
 * (`APP_OWNED_PATHS`, the app's guidance) is never written. A file the app deleted stays deleted.
 * A file new in the target is added, unless it belongs to an example or feature the app removed,
 * or the app has a file of its own there.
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
import { DATA_STEPS } from '../database/data-steps.mjs'
import {
  BIOME_CONFIG,
  kitTestsCommand,
  TYPECHECK_PROGRAMS,
  testTiers,
  writtenFormEdits,
} from '../gate/test-tiers.mjs'
import { ledgerDirOf } from '../plugins/internal/kit-names.mjs'
import {
  hasKitListsFile,
  KIT_LIST_KEYS,
  KIT_LISTS_FILE,
  readKitLists,
  readTreeManifest,
} from '../repository/internal/kit-lists.mjs'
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
  underGlob,
} from './internal/upgrade-lib.mjs'
import { jsonConflictText, keyPath, mergeJsonByKey } from './json-merge.mjs'
import { LEGACY_LOCK_FILE, readLegacyLock } from './legacy-lock.mjs'
import {
  KIT_CHECKS_FILE,
  movedTest,
  movedTestWhy,
  ownExemptions,
  withKitChecks,
} from './moved-tests.mjs'
import { decidePackageFiles, mergeOrKeep } from './package-merge.mjs'
import { comparePluginWithKit } from './plugin-compat.mjs'
import {
  byteOrder,
  classifyPluginFolders,
  GENERATED_DIRS,
  GENERATED_FILES,
  GENERATED_PACKAGE_FILES,
  hashBytes,
  isScaffoldPath,
  KIT_MANIFEST,
  KIT_MANIFEST_FORMAT,
  kitPluginRemoved,
  MOVED_GENERATED_FILES,
  PACKAGES_DIR,
  PLUGIN_RELEASE_FILE,
  packageKindOf,
  pluginIdOf,
  pluginPackageId,
  RELEASE_MANIFEST,
  readKitManifest,
  sealedPackageOf,
} from './release-manifest.mjs'
import { fetchedPath } from './release-tree.mjs'
import { runsCodeEntry } from './runs-code.mjs'
import { doneTest, splitStepCondition, stepTexts } from './step-conditions.mjs'
import { createFilePatch } from './unified-diff.mjs'

/** The plan's and the JSON report's own format; it rises only when a field changes meaning. */
export const PLAN_FORMAT = 1

/** The `/rf-upgrade` skill in a release tree: the target's is read first (`plan.skill`). */
export const TARGET_SKILL = '.claude/skills/rf-upgrade/SKILL.md'
/** Where the upgrade works, from the app's root (`./release-tree.mjs` `UPGRADE_DIR`). */
const UPGRADE_DIR_REL = '.upgrade'

/**
 * Files the rename writes anew for the app, so the kit's changes to its own are never the app's:
 * the kit's `SECURITY.md` points reporters at the kit. Never compared, and no item.
 */
const REWRITTEN_AT_BIRTH = Object.freeze(['SECURITY.md'])

/** A `package.json` anywhere in the tree: the scaffold merges one by key when its lines conflict. */
const isPackageJson = rel => /(^|\/)package\.json$/.test(rel)

/** The root `package.json` files the rename strips of kit-only scripts. */
const PACKAGE_JSONS = Object.freeze(['package.json', 'apps/web/package.json'])
const CLAUDE_SETTINGS = '.claude/settings.json'
/** The files whose package-test entries the test tiers rewrite. */
const TIERS_FILES = Object.freeze([...TYPECHECK_PROGRAMS.map(p => p.config), BIOME_CONFIG])

/**
 * Keys a 1.0–1.5 rename dropped from a copy (only the kit's own checks read them). From 1.6.0 the
 * key is in `kit.json` with the kit's other lists, and the rename leaves `.rocketflare.json` alone.
 */
const KIT_ONLY_KEYS = Object.freeze(['retiredSurfaces'])
/**
 * The kit's lists, which moved from `.rocketflare.json` to `packages/kit-tools/kit.json` in
 * 1.6.0 (`KIT_LIST_KEYS`): an upgrade to a release that has `kit.json` deletes each from the app's
 * manifest with its `$` note, and lists one the app had changed (`kit-list-edited`).
 */
export const MOVED_KEYS = KIT_LIST_KEYS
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
  // The plugins the app installed (and, to 1.5, the kit's own surfaces, which `kit.json` holds now).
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

function readKitListsOrEmpty(dir) {
  try {
    return readKitLists(dir)
  } catch {
    return {}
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
 * Everything the plan reads from the app: `{ kitManifest, names, legacy, appVersion }`, or
 * `{ error }`. `legacy` is the retired lock's `held` and `plugins` (`./legacy-lock.mjs`), or null
 * when the app has none.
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
  const legacy = readLegacyLock(root)
  if (legacy && 'error' in legacy) {
    return {
      error: `${legacy.error}. This upgrade deletes the retired lock, and reads its \`held\` records once so no file it held loses a change; fix the file (git log -p ${LEGACY_LOCK_FILE}), or settle each held file by hand and delete the lock in a commit first`,
    }
  }
  const pkg = readJsonAt(root, 'package.json')
  return {
    kitManifest,
    names,
    legacy,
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
 *   `heldBase` reads a file at an earlier release (from the kit's mirror): the base of a file the
 *   retired lock held (`./legacy-lock.mjs`)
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
    // The target release's `/rf-upgrade` skill, under the report's folder: read it first.
    skill: null,
    refusals: [],
    runsCode: [],
    writes: [],
    diffs: [],
    packages: {
      swapped: [],
      added: [],
      removed: [],
      merged: [],
      // Files whose merge conflicted (`./package-merge.mjs`): `conflict` (written with markers,
      // resolved before the gate) and `conflict-kept` (the app's file kept, the kit's side beside
      // the report).
      conflicts: [],
      deletedByApp: [],
      keptRemovedByKit: [],
      appFileThere: [],
      // Clean merges checked by line count alone (`./package-merge.mjs` `mergeBreaks`), and why.
      lineCountOnly: [],
      warnings: [],
    },
    // The records an older release kept, which this upgrade retires: the lock it deletes, the
    // package files that lock held (each merged from its recorded base), its plugin rows.
    retired: { lock: false, held: [], plugins: [] },
    // What is left for a person or an agent, in order (`planItems`): the report JSON's contract.
    items: [],
    plugins: [],
    scaffold: {
      replaced: [],
      added: [],
      removed: [],
      // Files the app changed, merged three ways with the kit's change: `{ path, base, diff }`.
      merged: [],
      // Files the app changed whose merge with the kit's change conflicted, or could not be made:
      // the app's file kept, the kit's change beside the report (`suggestions/`).
      suggestions: [],
      // Retired: every file the app changed is merged or a suggestion. Kept empty for readers.
      changedByApp: [],
      ownSinceBirth: [],
      deletedByApp: [],
      skippedSurface: [],
      appFileThere: [],
      keptRemovedByKit: [],
      // Porting-note steps the upgrade made in a file it leaves to the app (`./anchored-edits.mjs`).
      patched: [],
    },
    // The files a porting note's step said to take whole (`resolve: take-kit`): the kit's file
    // written instead of a merge, the app's saved under `released-edits/` beside the report.
    takeKit: [],
    // Each anchored edit this upgrade crosses: done (`settled`) or left to a person, per file.
    anchoredEdits: [],
    // A moved test's exemptions carried into the app's `kit-checks.ts` (`./moved-tests.mjs`), and
    // those it could not read, for a person: listed first among the items.
    kitChecks: { moved: [], byHand: [] },
    manifestKeys: { updated: [], kept: [], moved: [], edited: [] },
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
  // The target release's own guide to its report, which an agent reads before the installed one:
  // a release may change the report's item kinds.
  if (existsSync(path.join(input.target.dir, TARGET_SKILL))) {
    plan.skill = `${UPGRADE_DIR_REL}/${input.target.version}/tree/${TARGET_SKILL}`
  }
  if ('error' in state) return refuse(plan, 'app', state.error)
  const { kitManifest, names, legacy } = state

  // A release tree's manifest with the kit's lists folded in (`kit.json` from 1.6.0, the tree's
  // `.rocketflare.json` before): what every list below reads.
  const sideOf = (t, tiers) => {
    let treeManifest = null
    try {
      treeManifest = readTreeManifest(t.dir)
    } catch {}
    const kitOnly = kitOnlyGlobs(treeManifest)
    const listsInPackage = hasKitListsFile(t.dir)
    return {
      ...t,
      kitOnly,
      names,
      appVersion: state.appVersion,
      tiers,
      treeManifest,
      listsInPackage,
      kitLists: listsInPackage ? readKitListsOrEmpty(t.dir) : null,
    }
  }
  const baseManifest = readJsonAt(input.base.dir, RELEASE_MANIFEST)
  const targetManifest = readJsonAt(input.target.dir, RELEASE_MANIFEST)
  const targetManifestText = readFileSync(path.join(input.target.dir, RELEASE_MANIFEST), 'utf8')
  if (!baseManifest || !targetManifest)
    return refuse(plan, 'release', 'a release manifest cannot be read')

  // The app's installed plugin packages: a folder sealed by its own manifest.
  const kitIds = Object.keys(baseManifest.packages)
  const pluginIds = [...new Set(classifyPluginFolders(root, { kitIds }).sealed)]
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
    compare: input.comparePlugin ?? comparePluginWithKit,
  })
  if (plan.refusals.length > 0) return finish(plan, 'refused')
  // The porting notes' step conditions, read before any file is decided: a step may say to take a
  // file the app edited whole (`resolve: take-kit`).
  const gates = gateNotes({ root, base, target, format })
  planPackages(plan, {
    takeKit: gates.takeKit,
    root,
    base,
    target,
    kitManifest,
    legacyHeld: legacy?.held ?? {},
    heldBase: input.heldBase,
    scratch: path.join(workDir, 'merge'),
  })
  if (plan.refusals.length > 0) return finish(plan, 'refused')
  // The app's release manifest against the base release's own: the fetched release is what every
  // package file was merged from, so an edit to the app's copy is said, and the target's written.
  const appManifestText = readEntry(root, RELEASE_MANIFEST)?.bytes.toString('utf8') ?? null
  const baseManifestText = readFileSync(path.join(input.base.dir, RELEASE_MANIFEST), 'utf8')
  if (appManifestText !== null && appManifestText !== baseManifestText) {
    plan.packages.warnings.push({
      id: 'kit-tools',
      warning: `${RELEASE_MANIFEST} differs from release ${base.version}'s own: the upgrade merged every package file from the release as fetched, and writes release ${target.version}'s manifest over the app's copy. An edit to the manifest is not kept (\`git log -p ${RELEASE_MANIFEST}\` shows it)`,
      details: [],
    })
  }
  // The release manifest itself: what `kit:verify` holds the packages to from now on.
  write(
    plan,
    RELEASE_MANIFEST,
    { kind: 'file', bytes: Buffer.from(targetManifestText, 'utf8') },
    'packages'
  )

  const seen = new Map()
  planScaffold(plan, {
    scratch: path.join(workDir, 'merge', 'scaffold'),
    takeKit: gates.takeKit,
    root,
    base,
    target,
    format,
    kitManifest,
    seen,
    pluginIds,
  })
  planAnchoredEdits(plan, { root, base, target })
  planRunsCode(plan, seen)
  planManifest(plan, { base, target, kitManifest, today })
  planReport(plan, { root, base, target, gates })
  planRetired(plan, { root, legacy, pluginIds })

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
 * plugin package's bytes as they are. A plugin that uses a kit member the target removed or
 * broke is an item in the report (`incompatible`, the members and the ways named): the agent
 * applying the upgrade fixes it or upgrades the plugin; one that cannot be compared is a warning.
 * A target release that ships a kit package under an installed plugin's folder name refuses: the
 * two would be one folder, and the upgrade cannot write one without the other.
 */
function planPlugins(plan, { root, target, pluginIds, compare }) {
  for (const id of pluginIds) {
    const pluginId = pluginIdOf(id)
    const pluginJson = readJsonAt(root, `${PACKAGES_DIR}/${id}/plugin.json`) ?? {}
    const version =
      readJsonAt(root, `${PACKAGES_DIR}/${id}/${PLUGIN_RELEASE_FILE}`)?.plugin?.version ?? null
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

/** A release's file of a package as an entry (its git mode from the tree), or null. */
function releaseEntry(side, files, rel, file) {
  if (!files || !(file in files)) return null
  const entry = readEntry(side.dir, rel)
  if (!entry) return null
  const kind = side.modes?.[rel] ?? entry.kind
  return { kind: kind === 'exec' ? 'exec' : kind, bytes: entry.bytes }
}

/**
 * Take the kit's file whole where a porting note's step says so (`resolve: take-kit`, its
 * `edited` condition true): the target's file written (or the file deleted, where the target has
 * none), never merged or left alone, and the app's version saved beside the report under
 * `released-edits/<path>`. `kit` and `app` are entries or null.
 */
function takeKitFile(plan, rel, { kit, baseHad, app, step, section }) {
  // A file neither release ships is the app's alone: nothing of the kit's to take.
  if (!kit && !baseHad) return false
  const appFile = app && app.kind !== 'directory' ? app : null
  if (kit && !(appFile && sameBytes(appFile.bytes, kit.bytes) && appFile.kind === kit.kind)) {
    write(plan, rel, kit, section)
  } else if (!kit && appFile) write(plan, rel, { kind: 'delete' }, section)
  const saved = appFile ? `${RELEASED_EDITS_DIR}/${rel}` : null
  if (saved) plan.diffs.push({ path: saved, bytes: appFile.bytes })
  plan.takeKit.push({
    path: rel,
    version: step.version,
    note: step.note,
    section,
    change: kit ? 'written' : 'deleted',
    saved,
  })
  return true
}

/**
 * The kit's packages, file by file (`decidePackageFiles`). `legacyHeld` is the retired lock's
 * `held` (`{ [path]: base }`): a file it held at a release older than the base is merged from that
 * release (`heldBase` reads it from the kit's mirror), so no change it missed is lost. One whose
 * release cannot be read refuses the upgrade: merging it from the base would drop those changes
 * for good, and nothing would say so.
 */
function planPackages(
  plan,
  { root, base, target, kitManifest, legacyHeld = {}, heldBase, scratch, takeKit = new Map() }
) {
  const ids = [
    ...new Set([...Object.keys(base.manifest.packages), ...Object.keys(target.manifest.packages)]),
  ].sort(byteOrder)
  // The retired lock's held files, each merged from the release it records (`baseOverride`).
  const overrides = new Map()
  const unreadable = []
  for (const [rel, version] of Object.entries(legacyHeld).sort(([a], [b]) => byteOrder(a, b))) {
    const placed = sealedPackageOf(rel)
    const kit = placed && ids.includes(placed.id)
    plan.retired.held.push({
      path: rel,
      base: version,
      package: placed?.id ?? null,
      kit: Boolean(kit),
      taken: takeKit.has(rel),
    })
    if (!kit || version === base.version || takeKit.has(rel)) continue
    const got = heldBase ? heldBase(version, rel) : { error: 'no reader of earlier releases' }
    if ('error' in got) unreadable.push({ path: rel, base: version, error: got.error })
    else overrides.set(rel, { version, entry: got.entry })
  }
  if (unreadable.length > 0) {
    plan.refusals.push({
      code: 'held-base-missing',
      reason: `${LEGACY_LOCK_FILE} holds ${unreadable.length === 1 ? 'a package file' : `${unreadable.length} package files`} at a release that cannot be read, so ${unreadable.length === 1 ? 'it' : 'they'} cannot be merged from it without dropping every change since: this upgrade retires the lock, and would not offer them again`,
      details: unreadable.map(u => `${u.path}: held at ${u.base} (${u.error})`),
      ways: [
        `pass \`--repo\` a clone of the kit that holds the release tag${unreadable.length === 1 ? '' : 's'} (${[...new Set(unreadable.map(u => u.base))].join(', ')}), and run the upgrade again`,
        `or settle each file by hand (the release's lines taken into the app's file) and delete its record from ${LEGACY_LOCK_FILE} \`held\` in a commit first; the upgrade then merges it from ${base.version}`,
      ],
    })
    return
  }
  for (const id of ids) {
    // The kit's own plugin package (the vendored example) goes and stays gone with its plugin.
    if (kitPluginRemoved(kitManifest, id) && !existsSync(path.join(root, PACKAGES_DIR, id)))
      continue
    const prefix = `${PACKAGES_DIR}/${id}/`
    const inBase = base.manifest.packages[id]
    const inTarget = target.manifest.packages[id]
    const targetFiles = inTarget?.files ?? {}
    const baseFiles = inBase?.files ?? {}
    // The files a porting note says to take whole: never merged (`takeKitFile`).
    const takenWhole = [...takeKit.keys()].filter(rel => rel.startsWith(prefix))
    for (const rel of takenWhole) {
      const f = rel.slice(prefix.length)
      takeKitFile(plan, rel, {
        kit: releaseEntry(target, targetFiles, rel, f),
        baseHad: f in baseFiles,
        app: readEntry(root, rel),
        step: takeKit.get(rel),
        section: 'packages',
      })
    }
    const notTaken = f => !takenWhole.includes(`${prefix}${f}`)
    const overridden = [...overrides.keys()].filter(rel => rel.startsWith(prefix))
    const changed = Object.keys(targetFiles).filter(f => baseFiles[f] !== targetFiles[f])
    const gone = Object.keys(baseFiles).filter(f => !(f in targetFiles))
    const decided = decidePackageFiles({
      prefix,
      files: [
        ...Object.keys(baseFiles),
        ...Object.keys(targetFiles),
        ...overridden.map(rel => rel.slice(prefix.length)),
      ].filter(notTaken),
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
      // A generated file the app's edits changed reads as untouched: taken whole, then rebuilt.
      app: f =>
        GENERATED_PACKAGE_FILES.includes(`${prefix}${f}`) && f in baseFiles
          ? releaseEntry(base, baseFiles, `${prefix}${f}`, f)
          : readEntry(root, `${prefix}${f}`),
      baseOverride: rel => overrides.get(rel) ?? null,
      scratch,
    })
    for (const w of decided.writes) write(plan, w.path, w.entry, 'packages')
    for (const rel of decided.deletes) write(plan, rel, { kind: 'delete' }, 'packages')
    plan.diffs.push(...decided.diffs)
    const tag = xs => xs.map(x => ({ id, ...x }))
    plan.packages.merged.push(...tag(decided.merged))
    plan.packages.conflicts.push(...tag(decided.conflicts))
    plan.packages.deletedByApp.push(...tag(decided.deletedByApp))
    plan.packages.keptRemovedByKit.push(...tag(decided.keptRemovedByKit))
    plan.packages.appFileThere.push(...tag(decided.appFileThere))
    plan.packages.lineCountOnly.push(...tag(decided.lineCountOnly))
    for (const n of decided.notes)
      plan.packages.warnings.push({ id, warning: `${n.path}: ${n.note}`, details: [] })
    if (!inTarget) {
      plan.packages.removed.push({ id, kept: decided.keptRemovedByKit.length })
      continue
    }
    if (!inBase) plan.packages.added.push({ id, files: Object.keys(targetFiles).length })
    else if (
      decided.writes.length + decided.deletes.length + decided.conflicts.length > 0 ||
      takenWhole.length > 0
    ) {
      plan.packages.swapped.push({
        id,
        changed: changed.length,
        removed: gone.length,
        merged: decided.merged.length,
        conflicts: decided.conflicts.length,
      })
    }
  }
}

// ------------------------------------------------------------------ scaffold

const WORKSPACE_FILE = 'pnpm-workspace.yaml'
/** Where `drizzle-kit generate` writes the app's migrations (`apps/web/drizzle.config.ts`). */
export const MIGRATIONS_DIR = 'apps/web/migrations'

/** Where a scaffold file's kit change is written when its merge did not go in, under the report. */
export const SUGGESTIONS_DIR = 'suggestions'

/**
 * Decide every scaffold file. A file is the kit's only when the base release rendered into the app
 * gives its bytes: there is no record to say otherwise. Any other file the app has, the release
 * changed and the app does not own, is merged three ways (base rendered, the app's in its compared
 * form, target rendered): written when clean, else a suggestion, the app's file untouched.
 */
function planScaffold(
  plan,
  { root, base, target, format, kitManifest, seen, scratch, pluginIds = [], takeKit = new Map() }
) {
  const baseFiles = scaffoldOf(base)
  const targetFiles = scaffoldOf(target)
  // The app's files are compared on the form the rename gave them: a tiers file as the app with no
  // installed plugin package (what the test tiers write into it is the tool's, not the app's).
  const formOf = (dir, tiers) => (rel, entry) => {
    if (!entry || entry.kind === 'symlink' || entry.kind === 'directory') return entry
    let text = null
    if (TIERS_FILES.includes(rel)) text = tiersForm(rel, entry.bytes.toString('utf8'), dir, tiers)
    return text === null ? entry : { kind: entry.kind, bytes: Buffer.from(text, 'utf8') }
  }
  const normalised = formOf(base.dir, base.tiers)
  const surfaces = removedSurfaces(root, base, target)
  const keptExample = keptExampleOf(target)
  // The app's own guidance files (the target release's list): created when missing, never changed.
  const appGuidance = rel => matchesAny(rel, target.treeManifest?.guidance?.app ?? [])

  // A file a porting note says to take whole (`resolve: take-kit`): the target's, rendered into
  // the app, written whatever the app made of it (`takeKitFile`); it is decided no further.
  const takenWhole = [...takeKit.keys()].filter(rel => !sealedPackageOf(rel)).sort(byteOrder)
  const takenTarget = renderAll(
    new Map(
      takenWhole
        .filter(rel => targetFiles.has(rel))
        .map(rel => [rel, readEntry(target.dir, rel)])
        .filter(([, e]) => e)
    ),
    target,
    format,
    'take-kit'
  )
  for (const rel of takenWhole) {
    const kit = takenTarget.get(rel) ?? null
    const app = readEntry(root, rel)
    // What runs now is the app's file; what runs after, the release's.
    seen.set(rel, { before: app?.bytes ?? null, after: kit?.bytes ?? null })
    const took = takeKitFile(plan, rel, {
      kit,
      baseHad: baseFiles.has(rel),
      app,
      step: takeKit.get(rel),
      section: 'scaffold',
    })
    if (!took) continue
  }
  // First pass: what changed in the kit, and the app's state of each.
  const decisions = []
  for (const rel of [...new Set([...baseFiles, ...targetFiles])].sort(byteOrder)) {
    if (takenWhole.includes(rel) || REWRITTEN_AT_BIRTH.includes(rel)) continue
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
    decisions.push({ rel, kitBefore, kitAfter, app, appNorm, variant })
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
    const { rel, kitBefore, kitAfter, appNorm, variant } = d
    let { app } = d
    const before = kitBefore ? renderedBase.get(rel) : null
    const after = kitAfter ? renderedTarget.get(rel) : null
    // The kit's file: the base release's, rendered into the app's names, byte for byte. Nothing
    // else says a file is untouched: a file the rename wrote itself, which the base render does
    // not give, is left to the app with the kit's diff.
    const isKits =
      !variant && appNorm != null && before != null && sameBytes(before.bytes, appNorm.bytes)
    // The kit's file before and after, in the app's names, for the files that run code.
    seen.set(rel, {
      before: before?.bytes ?? kitBefore?.bytes ?? null,
      after: after?.bytes ?? null,
    })
    const diffPath = `diffs/scaffold/${rel}.diff`
    const kitDiff = (at = diffPath) => {
      const text = createFilePatch(
        rel,
        before ? latin1(before.bytes) : kitBefore ? latin1(kitBefore.bytes) : null,
        after ? latin1(after.bytes) : null
      )
      plan.diffs.push({ path: at, text })
      return at
    }
    // The app's file kept and the kit's change offered beside the report (with the merge, when
    // there is one): never written into the app's file.
    const suggest = (why, conflict = null) => {
      const entry = {
        path: rel,
        base: base.version,
        diff: kitDiff(`${SUGGESTIONS_DIR}/${rel}.diff`),
        why,
      }
      if (conflict) {
        entry.conflict = `${SUGGESTIONS_DIR}/${rel}.conflict`
        plan.diffs.push({ path: entry.conflict, bytes: conflict })
      }
      plan.scaffold.suggestions.push(entry)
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
      plan.scaffold.added.push({ path: rel })
      continue
    }
    if (!kitAfter) {
      // The target no longer ships it.
      if (!app) continue
      // An example the app kept: copied into the app by `pnpm examples add`, its own domain now.
      const example = keptExample(rel)
      if (example) {
        plan.scaffold.keptRemovedByKit.push({
          path: rel,
          diff: kitDiff(),
          example: example.id,
          why: `an example you kept: it is your own domain now (\`pnpm examples remove ${example.example}\` takes it out)`,
        })
        continue
      }
      const generated = MOVED_GENERATED_FILES.includes(rel)
      if (generated || (isKits && !APP_OWNED_PATHS.includes(rel) && !appGuidance(rel))) {
        write(plan, rel, { kind: 'delete' }, 'scaffold')
        deleting.add(rel)
        const why = movedTestWhy(rel, { kept: false })
        plan.scaffold.removed.push({ path: rel, ...(why && { why }) })
      } else {
        const why = movedTestWhy(rel, { kept: true })
        plan.scaffold.keptRemovedByKit.push({ path: rel, diff: kitDiff(), ...(why && { why }) })
      }
      continue
    }
    // Already the release's file, rendered into this app (the app took the change by hand):
    // nothing to write and nothing to carry over.
    if (
      app &&
      !variant &&
      app.kind !== 'directory' &&
      after &&
      sameBytes(app.bytes, after.bytes) &&
      app.kind === after.kind
    ) {
      continue
    }
    // Changed in the target, but rendered into this app the release's file is the base's (a root
    // `package.json` whose only change was the kit's version line, which the app numbers itself):
    // there is nothing to carry over, so a file the app changed is not listed with an empty diff.
    if (
      app &&
      !isKits &&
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
      suggest('a folder in the app where the release has a file: not merged')
      continue
    }
    if (variant) {
      suggest(`the app spells it ${variant}: not merged`)
      continue
    }
    if (APP_OWNED_PATHS.includes(rel) || appGuidance(rel)) {
      plan.scaffold.ownSinceBirth.push({
        path: rel,
        diff: kitDiff(),
        why:
          rel === 'apps/web/src/kit.ts'
            ? "the app's own assembly: carry over each kit unit the diff adds to `kitUnits` (the gate's `kit-units` check fails while a shipped kit feature's unit is missing), with its config slice in `src/config.ts`"
            : APP_OWNED_PATHS.includes(rel)
              ? "the app's own assembly or unit list"
              : "the app's agent guidance",
      })
      continue
    }
    if (!isKits) {
      // The app changed it: the kit's change merged into the app's file, or offered beside it.
      // A kit skill the app edited: its additions have a home the skill reads.
      const skillHome = skillAdditionsFor(rel)
      const why = text =>
        skillHome
          ? `${text}; move the app's lines to ${skillHome}, which the skill reads, then take the release's file`
          : text
      if (!before || [app.kind, before.kind, after.kind].includes('symlink')) {
        suggest(why('a symbolic link on one side: not merged'))
        continue
      }
      const r = mergeOrKeep(rel, {
        dir: path.join(scratch, rel),
        base: before.bytes,
        ours: appNorm.bytes,
        theirs: after.bytes,
        labels: ['this app', `release ${base.version}`, `release ${target.version}`],
      })
      // The app's file holds the kit's change already: nothing to carry over.
      if (r.state === 'same') continue
      if (r.state === 'kept') {
        // A `package.json` the lines would not merge (scripts the app keeps sorted): by key.
        const byKey = isPackageJson(rel)
          ? mergeJsonByKey({
              base: before.bytes.toString('utf8'),
              ours: appNorm.bytes.toString('utf8'),
              theirs: after.bytes.toString('utf8'),
            })
          : null
        if (byKey?.state !== 'merged') {
          suggest(why(r.why), r.conflict)
          continue
        }
        const conflictKeys = byKey.conflicts.map(c => keyPath(c.path))
        const keyConflict = () =>
          Buffer.from(
            jsonConflictText(rel, byKey.conflicts, ['this app', `release ${target.version}`])
          )
        const bytes = Buffer.from(byKey.text, 'utf8')
        if (sameBytes(bytes, appNorm.bytes)) {
          // Every key the kit changed is one the app changed too: the app's file as it is.
          suggest(
            `both changed ${conflictKeys.map(k => `\`${k}\``).join(', ')}, the keys the kit changed`,
            keyConflict()
          )
          plan.scaffold.suggestions.at(-1).keys = conflictKeys
          continue
        }
        seen.set(rel, { before: app.bytes, after: bytes })
        write(plan, rel, { kind: app.kind, bytes }, 'scaffold')
        plan.scaffold.merged.push({ path: rel, base: base.version, diff: kitDiff(), byKey: true })
        if (conflictKeys.length > 0) {
          suggest(
            `both changed ${conflictKeys.map(k => `\`${k}\``).join(', ')}; the rest merged by key`,
            keyConflict()
          )
          Object.assign(plan.scaffold.suggestions.at(-1), { keys: conflictKeys, merged: true })
        }
        continue
      }
      // What runs now is the app's file; what runs after, the merge.
      seen.set(rel, { before: app.bytes, after: r.bytes })
      const kind = app.kind !== before.kind ? app.kind : after.kind
      write(plan, rel, { kind, bytes: r.bytes }, 'scaffold')
      plan.scaffold.merged.push({
        path: rel,
        base: base.version,
        diff: kitDiff(),
        ...(r.lineCountOnly ? { lineCountOnly: r.lineCountOnly } : {}),
      })
      continue
    }
    const written = after
    seen.get(rel).after = written.bytes
    // The release changed the kit's file, and rendered into this app it is still the same bytes
    // (a root `package.json` whose only change was the kit's version): nothing to write.
    if (sameBytes(written.bytes, app.bytes) && written.kind === app.kind) continue
    write(plan, rel, written, 'scaffold')
    plan.scaffold.replaced.push({ path: rel })
  }
  planKitChecksMoves(plan, { root, base, target })
  planTiersForm(plan, { root, target, kitManifest, pluginIds })
}

/**
 * The anchored edits (`./anchored-edits.mjs`) of the releases this upgrade crosses, made in the
 * app's files where their anchors are the kit's lines. A file the plan writes whole already has the
 * release's change, so only an edit that `keeps` something of the app's is made in it; a file the app
 * lacks, or whose lines differ, leaves the edit to a person. A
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
  // A scaffold file the plan merges: the edits are made on the merge, as on the app's own file.
  const merged = new Set((plan.scaffold.merged ?? []).map(f => f.path))
  const textAfter = rel => {
    const w = written(rel)
    if (w) return w.bytes ? w.bytes.toString('utf8') : null
    const e = readEntry(root, rel)
    return e && e.kind !== 'directory' && e.kind !== 'symlink' ? e.bytes.toString('utf8') : null
  }
  const appPrompts = /\bexport\s+const\s+appPrompts\b/.test(
    textAfter('apps/web/src/app-prompts.ts') ?? ''
  )
  const kept = new Set(plan.scaffold.keptRemovedByKit.map(f => f.path))
  const edited = new Map()
  for (const edit of crossed) {
    const files = []
    for (const rel of edit.files) {
      if (written(rel) && !merged.has(rel) && !edited.has(rel) && !edit.keeps) {
        files.push({ path: rel, state: 'taken' })
        continue
      }
      const planned = written(rel) ?? null
      const entry = planned ? { kind: planned.kind, bytes: planned.bytes } : readEntry(root, rel)
      if (!entry || entry.kind === 'directory' || entry.kind === 'symlink') {
        files.push({ path: rel, state: 'differs', why: 'the app has no such file' })
        continue
      }
      const text = edited.get(rel)?.text ?? entry.bytes.toString('utf8')
      const before = readEntry(root, rel)?.bytes?.toString('utf8')
      const r = edit.apply(text, { appPrompts, path: rel, before, kept })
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
    const planned = written(rel)
    if (planned) planned.bytes = Buffer.from(text, 'utf8')
    else write(plan, rel, { kind, bytes: Buffer.from(text, 'utf8') }, 'patched')
    // The kit's whole change to the file, made by the edits: nothing left to carry by hand.
    const before = readEntry(base.dir, rel)
    const after = readEntry(target.dir, rel)
    if (!before || !after) continue
    let kitText = before.bytes.toString('utf8')
    for (const edit of crossed.filter(e => e.files.includes(rel))) {
      const r = edit.apply(kitText, { appPrompts: true, path: rel })
      if (r.state === 'applied') kitText = r.text
    }
    if (kitText !== after.bytes.toString('utf8')) continue
    for (const cls of ['changedByApp', 'suggestions', 'ownSinceBirth']) {
      const gone = plan.scaffold[cls].filter(f => f.path === rel)
      if (gone.length === 0) continue
      plan.scaffold[cls] = plan.scaffold[cls].filter(f => f.path !== rel)
      const diffs = new Set(gone.flatMap(f => [f.diff, f.conflict].filter(Boolean)))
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
 * left for a person (`byHand`). The file then holds the app's entries.
 */
function planKitChecksMoves(plan, { root, base, target }) {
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
    ['merged', s.merged ?? [], 'merged'],
    ['suggestions', s.suggestions ?? [], 'leftAlone'],
    ['changedByApp', s.changedByApp, 'leftAlone'],
    ['ownSinceBirth', s.ownSinceBirth, 'leftAlone'],
    ['keptRemovedByKit', s.keptRemovedByKit, 'leftAlone'],
    ['appFileThere', s.appFileThere, 'leftAlone'],
    ['takeKit', (plan.takeKit ?? []).filter(t => t.section === 'scaffold'), 'taken'],
  ]
  const text = bytes => (bytes == null ? null : Buffer.from(bytes).toString('utf8'))
  for (const [scaffold, files, change] of classes) {
    for (const f of files) {
      // A `package.json` merged by key and offered for its conflicting keys: listed once, merged.
      if (scaffold === 'suggestions' && f.merged) continue
      const kit = seen.get(f.path)
      const entry = runsCodeEntry(f.path, text(kit?.before), text(kit?.after))
      if (!entry) continue
      plan.runsCode.push({
        ...entry,
        change,
        scaffold,
        diff: change === 'leftAlone' || change === 'merged' ? (f.diff ?? f.kit ?? null) : null,
      })
    }
  }
  plan.runsCode.sort((a, b) => byteOrder(a.path, b.path))
}

/**
 * The tiers files as the upgrade leaves them must name the packages the app owns and skip the
 * rest, the target's new packages included. A file the plan replaced was rendered that way; a file
 * the app kept gets only the tool's entries rewritten, as `test-tiers --write` would.
 *
 * The form is the one `test-tiers --write` writes after the apply, so the run never writes one it
 * then undoes: the target's kit packages the app will hold (a folder it has, or one the plan
 * writes; not an example package the app removed), its installed plugin packages, and the app's
 * own plugin packages, read from the app (the release has none of them).
 */
function planTiersForm(plan, { root, target, kitManifest, pluginIds = [] }) {
  let tiers
  try {
    const kit = testTiers(target.dir, { manifest: kitManifest, env: {}, plugins: pluginIds })
    const app = testTiers(root, { manifest: kitManifest, env: {}, plugins: pluginIds })
    const writtenPackages = new Set(
      plan.writes
        .filter(w => w.kind !== 'delete')
        .map(w => w.path.match(/^packages\/([^/]+)\//)?.[1])
        .filter(Boolean)
    )
    const held = id => writtenPackages.has(id) || existsSync(path.join(root, PACKAGES_DIR, id))
    tiers = { ...kit, packages: kit.packages.filter(held), own: app.own }
  } catch {
    return []
  }
  // A kit package's tests are in the release; an installed or the app's own plugin package's in
  // the app.
  const inApp = new Set([...pluginIds, ...tiers.own])
  const hasTests = (id, kind) =>
    existsSync(path.join(inApp.has(id) ? root : target.dir, PACKAGES_DIR, id, 'tests', kind))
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

/**
 * The examples the target release copies into an app from a package (a surface with `copyFrom`,
 * `pnpm examples add`): a file of the app under one's `paths` is the app's own domain, never
 * deleted by an upgrade, untouched or not. `rel => { id, example } | null`, `example` the id
 * `pnpm examples` takes (the last segment of `copyFrom`).
 */
function keptExampleOf(target) {
  const out = []
  for (const s of target.treeManifest?.surfaces ?? []) {
    if (typeof s?.copyFrom !== 'string' || !Array.isArray(s.paths)) continue
    const example = s.copyFrom.replace(/\/+$/, '').split('/').pop() || s.id
    out.push({ id: s.id, example, globs: s.paths })
  }
  return rel => out.find(s => matchesAny(rel, s.globs)) ?? null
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
  const drop = key => {
    delete next[key]
    delete next[`$${key}`]
  }
  for (const key of RETIRED_KEYS) {
    if (!(key in next) && !(`$${key}` in next)) continue
    drop(key)
    plan.manifestKeys.updated.push(key)
  }
  const A = base.treeManifest ?? {}
  const B = target.treeManifest ?? {}
  // From 1.6.0 the kit's lists are a package file, `kit.json`: none is the app's to keep here.
  const moved = target.listsInPackage ? MOVED_KEYS : []
  // The kit's own keys: the release's value where the app still holds the base's.
  for (const key of [...new Set([...Object.keys(A), ...Object.keys(B)])]) {
    const bare = key.startsWith('$') ? key.slice(1) : key
    if (
      APP_KEYS.includes(bare) ||
      KIT_ONLY_KEYS.includes(bare) ||
      RETIRED_KEYS.includes(bare) ||
      moved.includes(bare)
    )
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
  // The moved lists leave the app's manifest, with their notes. One the app had changed from the
  // base release's value is a `kit-list-edited` item: re-made in `kit.json`, or dropped.
  for (const key of moved) {
    if (key === 'surfaces') continue
    if (!(key in next) && !(`$${key}` in next)) continue
    if (key in next && !deepEqual(next[key], A[key])) {
      plan.manifestKeys.edited.push({ key, app: next[key], base: A[key] ?? null })
    }
    drop(key)
    plan.manifestKeys.moved.push(key)
  }
  // Surfaces: the kit's examples and features, by id. A plugin the app installed is the app's.
  const baseById = new Map((A.surfaces ?? []).map(s => [s.id, s]))
  const targetById = new Map((B.surfaces ?? []).map(s => [s.id, s]))
  // The ids `kit.json` holds: the app's manifest no longer records them.
  const listed = new Set(
    (Array.isArray(target.kitLists?.surfaces) ? target.kitLists.surfaces : []).map(s => s.id)
  )
  const surfaces = []
  for (const s of next.surfaces ?? []) {
    if (listed.has(s.id)) {
      const was = baseById.get(s.id)
      if (was && !deepEqual(s, was)) {
        plan.manifestKeys.edited.push({ key: `surfaces.${s.id}`, app: s, base: was })
      }
      continue
    }
    if (targetById.has(s.id)) surfaces.push(targetById.get(s.id))
    else if (!baseById.has(s.id)) surfaces.push(s)
  }
  // A surface new in the target arrives with its files, unless it is an example (examples reach a
  // fresh copy only: `removedSurfaces` adds none of its files). One the base had and the app no
  // longer records is one the app removed: it does not come back. One `kit.json` lists arrives
  // with that package file.
  for (const s of B.surfaces ?? []) {
    if (listed.has(s.id)) continue
    if (surfaces.some(o => o.id === s.id) || baseById.has(s.id) || s.kind === 'example') continue
    surfaces.push(s)
  }
  if (!deepEqual(surfaces, next.surfaces ?? [])) {
    plan.manifestKeys.surfaces = surfaceChanges(next.surfaces ?? [], surfaces)
    next.surfaces = surfaces
    plan.manifestKeys.updated.push('surfaces')
  }
  write(plan, KIT_MANIFEST, { kind: 'file', bytes: Buffer.from(formatJson(next)) }, 'manifest')
}

/**
 * What changed in `.rocketflare.json` `surfaces`, by id: `{ id, change: 'added' | 'removed' }`, or
 * `{ id, change: 'changed', fields }` with each field that differs (`source.version` and the like,
 * one level into an object) as `{ field, from, to }`. The report names these, so a line says what
 * moved: most often only the vendored plugin's `source.version`, which every upgrade writes.
 */
function surfaceChanges(before, after) {
  const was = new Map(before.map(s => [s.id, s]))
  const now = new Map(after.map(s => [s.id, s]))
  const out = []
  for (const s of after) {
    const old = was.get(s.id)
    if (!old) {
      out.push({ id: s.id, change: 'added' })
      continue
    }
    if (deepEqual(old, s)) continue
    const fields = []
    for (const key of [...new Set([...Object.keys(old), ...Object.keys(s)])]) {
      const a = old[key]
      const b = s[key]
      if (deepEqual(a, b)) continue
      const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)
      if (plain(a) && plain(b)) {
        for (const sub of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
          if (!deepEqual(a[sub], b[sub])) {
            fields.push({ field: `${key}.${sub}`, from: a[sub] ?? null, to: b[sub] ?? null })
          }
        }
      } else fields.push({ field: key, from: a ?? null, to: b ?? null })
    }
    out.push({ id: s.id, change: 'changed', fields })
  }
  for (const s of before) if (!now.has(s.id)) out.push({ id: s.id, change: 'removed' })
  return out
}

// ------------------------------------------------------------------ the report's other sections

function planReport(plan, { root, base, target, gates }) {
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
  // Export changes per package, from each release's ledger (`<ledger>/<package>.json`: in
  // kit-tools from 1.6.0, `docs/ledger/` before).
  const ledgerOf = new Map([base.dir, target.dir].map(dir => [dir, ledgerDirOf(dir)]))
  for (const id of Object.keys(target.manifest.packages).sort(byteOrder)) {
    const rows = dir => {
      const at = ledgerOf.get(dir)
      return at === null ? null : (readJsonAt(dir, `${at}/${id}.json`)?.rows ?? null)
    }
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
  const present = gates?.presentAfter ? gates.presentAfter(plan) : undefined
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
      steps: withAnchoredEdits(
        noteSteps(howToApply, taken, gates?.evaluate, present),
        version,
        plan.anchoredEdits
      ),
      conflicts: inAppNames(sectionOf(parsed.body, '## Conflicts to expect') ?? '', target.names),
    })
    for (const m of Array.isArray(data.migrations) ? data.migrations : []) {
      plan.database.migrations.push({ version, migration: m })
    }
  }
  plan.notes.sort((a, b) => compareVersions(a.version, b.version))
  plan.porting = portingSummary(plan.notes)
}

/**
 * The records an older release kept, retired by this upgrade (`plan.retired`): the lock is deleted
 * (its `held` files were merged from their recorded bases in `planPackages`), and each plugin row's
 * hash of the plugin's `release.json` is compared once with the file: one that differs, or a row
 * whose plugin is no longer installed, is a warning (the row was the last record of it). A held
 * file outside the kit's packages (an installed plugin's) is a warning too: `pnpm plugin upgrade`
 * merges from the installed release, so the changes it missed are not offered again.
 */
function planRetired(plan, { root, legacy, pluginIds }) {
  if (!legacy) return
  plan.retired.lock = true
  write(plan, LEGACY_LOCK_FILE, { kind: 'delete' }, 'retired')
  for (const [pluginId, row] of Object.entries(legacy.plugins ?? {}).sort(([a], [b]) =>
    byteOrder(a, b)
  )) {
    const id = pluginPackageId(pluginId)
    const entry = readEntry(root, `${PACKAGES_DIR}/${id}/${PLUGIN_RELEASE_FILE}`)
    const installed = pluginIds.includes(id) && entry && entry.kind !== 'directory'
    const state = !installed
      ? 'not-installed'
      : row.manifest && hashBytes(entry.bytes) !== row.manifest
        ? 'manifest-differs'
        : 'matches'
    plan.retired.plugins.push({ id: pluginId, package: id, version: row.version, state })
    if (state === 'matches') continue
    plan.packages.warnings.push({
      id,
      warning:
        state === 'not-installed'
          ? `${LEGACY_LOCK_FILE} has a row for plugin ${pluginId}${row.version ? ` ${row.version}` : ''}, which is not installed: the row goes with the lock`
          : `${PACKAGES_DIR}/${id}/${PLUGIN_RELEASE_FILE} does not hash as ${LEGACY_LOCK_FILE} recorded it${row.version ? ` (plugin ${pluginId} ${row.version})` : ''}: the plugin's manifest was edited since, and the record goes with the lock. \`pnpm kit:verify\` checks the package against the manifest as it is now`,
      details: [],
    })
  }
  for (const h of plan.retired.held) {
    if (h.kit || !h.package) continue
    plan.packages.warnings.push({
      id: h.package,
      warning: `${h.path} was held at ${h.base} by an earlier \`pnpm plugin upgrade\`, and its record goes with ${LEGACY_LOCK_FILE}: the plugin's next upgrade merges it from the release installed now, so a change it missed since ${h.base} is not offered again. Compare it with that release's file before the next \`pnpm plugin upgrade\``,
      details: [],
    })
  }
}

/**
 * What the porting notes' steps came to, for the report: how many are items, done, left out, not
 * applicable to this app (their condition false) or new in the release (`info`), the `info` steps
 * themselves, and a warning per step whose condition could not be read (it is shown as an item).
 */
export function portingSummary(notes) {
  const count = { items: 0, done: 0, none: 0, notApplicable: 0, info: 0 }
  const newInRelease = []
  const warnings = []
  for (const n of notes) {
    ;(n.steps ?? []).forEach((step, i) => {
      if (step.state === 'todo') count.items++
      else if (step.state === 'done') count.done++
      else if (step.state === 'none') count.none++
      else if (step.state === 'not-applicable') count.notApplicable++
      else if (step.state === 'info') {
        count.info++
        newInRelease.push({ version: n.version, path: n.path, text: step.text })
      }
      if (step.warning) {
        warnings.push({
          version: n.version,
          path: n.path,
          step: i + 1,
          warning: `${n.path} step ${i + 1}: its applies comment cannot be read (${step.warning}), so it is shown to every app`,
        })
      }
    })
  }
  return { ...count, newInRelease, warnings }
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
 * What this upgrade made of a path a porting note names, `(rel) => state`:
 *
 * - `'written'`: the kit's file written whole: a scaffold file it replaced or added, a file a
 *   step said to take (`resolve: take-kit`), a package file written (or deleted) as the release
 *   has it;
 * - `'kit'`: a file or folder of a kit package this upgrade took, none of whose files it merged
 *   or kept: the kit's, as far as the plan tells (an app's edit to a file the release did not
 *   change is not in the plan: a step gated `edited` on it is never done, `noteSteps`);
 * - `'merged'`: a file merged three ways (scaffold or package), or a package folder holding one:
 *   the release's change is in, and so is the app's edit;
 * - `false`: anything else: a file the app kept (a conflict, a suggestion, one it changed that the
 *   release removed), or a path the upgrade did not touch.
 *
 * Reads a plan or a report (`report.json` has no `writes`: its package files are `'kit'`).
 */
export function takenPaths(plan) {
  const s = plan.scaffold ?? {}
  const p = plan.packages ?? {}
  const pathsOf = xs => (xs ?? []).map(f => f.path)
  const whole = new Set(
    pathsOf([...(s.replaced ?? []), ...(s.added ?? []), ...(plan.takeKit ?? [])])
  )
  const mergedPkg = pathsOf(p.merged)
  const merged = new Set([...pathsOf(s.merged), ...mergedPkg])
  // A package file the app kept (a conflict, or one it changed that the release removed): not
  // taken, nor is the package or folder that holds it.
  const kept = pathsOf([
    ...(p.conflicts ?? []),
    ...(p.keptRemovedByKit ?? []),
    ...(p.deletedByApp ?? []),
    ...(p.appFileThere ?? []),
  ])
  const written = new Set(
    (plan.writes ?? [])
      .filter(w => w.section === 'packages' && !merged.has(w.path) && !kept.includes(w.path))
      .map(w => w.path)
  )
  const pkgs = new Set([...(p.swapped ?? []), ...(p.added ?? [])].map(x => x.id))
  const under = (list, clean) => list.some(k => k === clean || k.startsWith(`${clean}/`))
  return rel => {
    const clean = rel.replace(/\/+$/, '')
    if (whole.has(clean)) return 'written'
    if (merged.has(clean)) return 'merged'
    if (under(kept, clean)) return false
    if (written.has(clean)) return 'written'
    const m = clean.match(/^packages\/([^/]+)(?:\/|$)/)
    if (!m || !pkgs.has(m[1])) return false
    return under(mergedPkg, clean) ? 'merged' : 'kit'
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
 *   upgrade took ("Take the kit packages (`packages/kit-core`)", every path it names taken or
 *   merged);
 * - `done`: every path it names is the kit's file whole (`takenPaths`: `'written'` or `'kit'`),
 *   so the release's version, which already carries the change, is in place (`invite.ts`: pass …).
 *   Never for a path merged: the merged file still carries the app's edit, which is what a step
 *   naming it is about;
 * - `todo`: anything else, a step naming no path among them.
 *
 * `taken(rel)` is what the upgrade made of a path (`takenPaths`). `[{ text, state, paths }]`.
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

/**
 * The steps' states, read with their conditions (`./step-conditions.mjs`): `evaluate(condition)`
 * says whether one holds for this app. A step whose condition is false is `not-applicable`; one
 * marked `info` is `info` (no item: the report lists it under "New in this release"); one whose
 * condition holds is read as above, but the condition, not the prose, has said it is this app's,
 * so `personStep` does not keep it a person's. `resolve: take-kit` makes it `todo` with the file
 * (`takeKit`): the upgrade took the kit's file, and the step's text is what to do after. A step
 * gated `edited <path>` is about the app's edit to that path: it is `done` (or `none`) only when
 * the upgrade wrote the kit's file there whole (`'written'`); merged, kept, or a file the release
 * did not change, the edit is still there and the step stays `todo`. A comment that cannot be
 * read leaves the step `todo`, whatever its prose, with the reason (`warning`).
 *
 * `taken(rel)` is `takenPaths`'s answer; a boolean (`true`: the kit's file whole) is read too.
 *
 * A step still `todo` with a done test (`doneTest`: its `done:` clause, or an `absent`
 * condition's own glob and regex) is `done` (`by: 'present'`) when `present(glob, regex)` says the
 * tree the upgrade leaves holds a match: a clean merge carried the kit's change into the app's
 * edited file, so the step's change is already there. No match, or no `present`, keeps it `todo`.
 * `present` may answer `{ how }` for the matching file: `merged` (a clean merge carried it in),
 * `replaced`, `added` or `edited` (the upgrade wrote the release's file, or made a step's edit),
 * `kept` (the app's own file, which the upgrade did not write, held it already); the step carries
 * it as `how`, so the report says which.
 */
export function noteSteps(howToApply, taken, evaluate = () => true, present = undefined) {
  return stepTexts(howToApply).map(raw => {
    const { text, condition, error } = splitStepCondition(raw)
    const paths = stepPaths(text)
    if (error) return { text, state: 'todo', paths, warning: error }
    if (condition?.kind === 'info') return { text, state: 'info', paths, applies: condition.source }
    if (condition && !evaluate(condition)) {
      return { text, state: 'not-applicable', paths, applies: condition.source }
    }
    const applies = condition ? { applies: condition.source } : {}
    if (condition?.resolve === 'take-kit') {
      return {
        text,
        state: asksNothing(text) ? 'none' : 'todo',
        paths,
        ...applies,
        takeKit: condition.path,
      }
    }
    const stateOf = rel => {
      const v = taken(rel)
      return v === true ? 'written' : v
    }
    const states = paths.map(stateOf)
    // The app's edit the condition names is gone only where the kit's file was written over it.
    const editGone = condition?.kind !== 'edited' || stateOf(condition.path) === 'written'
    let state = 'todo'
    if (asksNothing(text)) state = 'none'
    else if (paths.length > 0 && states.every(Boolean) && editGone) {
      const whole = states.every(x => x === 'written' || x === 'kit')
      state = /^take\b/i.test(text.trim())
        ? 'none'
        : !whole || (!condition && personStep(text))
          ? 'todo'
          : 'done'
    }
    const test = doneTest(condition)
    const found = state === 'todo' && test ? present?.(test.glob, test.regex) : false
    if (found) {
      const how = typeof found === 'object' && found.how ? { how: found.how } : {}
      return { text, state: 'done', paths, ...applies, by: 'present', ...how }
    }
    return { text, state, paths, ...applies }
  })
}

// ------------------------------------------------------------------ gated steps

/**
 * What a `grep` or `absent` condition never reads: installed dependencies, the upgrade's own
 * folder, the porting notes (which would match their own text), the lockfile, build output,
 * the files a command generates and the migrations' snapshots. The kit's packages and scaffold are read, but `grep` counts
 * only the matches the app wrote into them (`gateNotes`); plugin packages are the app's: it
 * installed them, and a call they make is one a step may name.
 */
export const NOT_OWN_CODE = Object.freeze([
  'node_modules/**',
  '**/node_modules/**',
  '.git/**',
  '.upgrade/**',
  'docs/upgrades/**',
  'pnpm-lock.yaml',
  ...GENERATED_FILES,
  ...GENERATED_DIRS.map(dir => `${dir}**`),
  '**/dist/**',
  '**/.wrangler/**',
  'coverage/**',
  `${MIGRATIONS_DIR}/meta/**`,
])
/** A file a `grep` reads no further than: past it, a file is not hand-written code. */
const GREP_MAX_BYTES = 1 << 20

/**
 * The app's files a `grep` or `absent` condition reads: what git lists in the work tree (tracked,
 * and new files it does not ignore), or every file under `root` when it is no work tree; less
 * `NOT_OWN_CODE`. Sorted.
 */
export function ownCodeFiles(root) {
  let files = null
  const r = spawnSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  )
  if (r.status === 0 && existsSync(path.join(root, '.git'))) {
    files = [...new Set(r.stdout.split('\0').filter(Boolean))]
  } else {
    files = []
    const walk = rel => {
      let entries
      try {
        entries = readdirSync(path.join(root, rel), { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const r2 = rel ? `${rel}/${e.name}` : e.name
        if (e.isDirectory()) {
          if (!['.git', 'node_modules', '.upgrade'].includes(e.name)) walk(r2)
        } else if (e.isFile()) files.push(r2)
      }
    }
    walk('')
  }
  return files.filter(rel => !matchesAny(rel, NOT_OWN_CODE)).sort(byteOrder)
}

/**
 * Where a file of one of the app's OWN plugin packages (`packages/plugin-<id>/src/` and `tests/`)
 * would sit were that code in `apps/web/`: the path a `grep` over the app's code asks its glob
 * about too, since an app may keep a domain's code in such a package. Null for any other file, a
 * package installed from a release included: that code is its publisher's to change.
 * `ownPackages` is `classifyPluginFolders(root).appOwned`.
 */
export function ownPluginCodePath(rel, ownPackages) {
  const m = rel.match(/^packages\/([^/]+)\/((?:src|tests)\/.+)$/)
  return m && ownPackages.includes(m[1]) ? `apps/web/${m[2]}` : null
}

/** Does the glob search a folder (`apps/web/src/**`, or the folder's bare name), not name files? */
const searchesFolder = glob => glob.includes('**') || /^apps\/web\/(?:src|tests)\/?$/.test(glob)

/**
 * The porting notes this upgrade crosses, each step's condition evaluated against the app once:
 * `{ evaluate, takeKit }`. `evaluate(condition)` is the memoised answer `noteSteps` reads;
 * `takeKit` maps each file a step whose condition holds says to take whole (`resolve: take-kit`)
 * to that step's release and note, for `planPackages` and `planScaffold`, which take it instead of
 * merging or leaving it.
 *
 * `edited <path>` reads only the files the BASE RELEASE shipped the app (a kit package file its
 * manifest lists, a scaffold file that is not kit-only): one is edited when the app's differs from
 * the base release's (a package file byte for byte, a scaffold file rendered into the app's names,
 * as `planScaffold` judges a scaffold file the kit's) or the app deleted it. A file the base
 * release did not ship (the app's own, or one new in a later release) is never edited, and neither
 * is one the app lacks because it removed the example or feature that owns it (`pnpm examples
 * remove`: the base's surface whose anchor the app no longer has). A folder (`<path>/`) is edited
 * when any such file under it is.
 *
 * `grep <glob> <regex>` reads the app's own code (`ownCodeFiles`) and counts only what the app
 * wrote: every match in a file the base release did not ship, and in one it shipped, a match the
 * base release's file (rendered as above) does not have as often. Untouched kit scaffold never
 * makes a `grep` true. A glob that searches a folder of `apps/web/` searches the app's own plugin
 * packages too (`ownPluginCodePath`). `present <glob> <regex>` counts that scaffold too. `absent <glob> <regex>` is true when no file under `<glob>` that the app
 * has (the same list, its whole text, kit scaffold included) matches.
 */
function gateNotes({ root, base, target, format }) {
  const notes = notesInRange(base, target).map(n => ({
    ...n,
    steps: stepTexts(
      inAppNames(sectionOf(n.parsed.body, '## How to apply') ?? '', target.names)
    ).map(raw => splitStepCondition(raw)),
  }))
  const conditions = notes.flatMap(n => n.steps.map(s => s.condition).filter(Boolean))
  const scaffold = scaffoldOf(base)
  const packageOf = rel => {
    const m = rel.match(/^packages\/([^/]+)\/(.+)$/)
    return m && base.manifest.packages[m[1]] ? { id: m[1], file: m[2] } : null
  }
  /** The base release shipped this file to the app. */
  const shipped = rel => {
    const pkg = packageOf(rel)
    if (pkg) return pkg.file in (base.manifest.packages[pkg.id].files ?? {})
    return scaffold.has(rel)
  }
  // The base's examples and features the app removed: their files are gone by the kit's removal.
  const removed = (base.treeManifest?.surfaces ?? [])
    .filter(s => typeof s.anchor === 'string' && !existsSync(path.join(root, s.anchor)))
    .map(s => (Array.isArray(s.paths) ? s.paths : []))
  const removedByKit = rel => removed.some(globs => matchesAny(rel, globs))
  const filesOf = p =>
    p.endsWith('/') ? base.files.filter(f => f.startsWith(p) && shipped(f)) : [p]

  // The base release's file in the app's names, for every file a condition compares: the scaffold
  // ones rendered (and formatted) in one batch.
  const baseCache = new Map()
  const prepareBase = rels => {
    const toRender = new Map()
    for (const rel of rels) {
      if (baseCache.has(rel)) continue
      const pkg = packageOf(rel)
      if (!shipped(rel)) baseCache.set(rel, null)
      else if (pkg) {
        baseCache.set(rel, releaseEntry(base, base.manifest.packages[pkg.id].files, rel, pkg.file))
      } else {
        const entry = readEntry(base.dir, rel)
        if (entry && readEntry(root, rel)) toRender.set(rel, entry)
        else baseCache.set(rel, entry)
      }
    }
    for (const [rel, entry] of renderAll(toRender, base, format, 'gate')) baseCache.set(rel, entry)
  }
  const baseText = rel => {
    const entry = baseCache.get(rel)
    if (!entry || entry.kind === 'symlink' || isBinary(entry.bytes)) return null
    const text = entry.bytes.toString('utf8')
    return !packageOf(rel) && TIERS_FILES.includes(rel)
      ? tiersForm(rel, text, base.dir, base.tiers)
      : text
  }

  // `edited`: every base file each one names, judged in one batch.
  const wanted = new Set(conditions.filter(c => c.kind === 'edited').flatMap(c => filesOf(c.path)))
  prepareBase(wanted)
  const editedFile = new Map()
  for (const rel of wanted) {
    const app = readEntry(root, rel)
    const appFile = app && app.kind !== 'directory' ? app : null
    const kit = baseCache.get(rel) ?? null
    let edited
    if (!shipped(rel) || !kit) edited = false
    else if (!appFile) edited = !removedByKit(rel)
    else {
      const appBytes =
        !packageOf(rel) && TIERS_FILES.includes(rel)
          ? Buffer.from(
              tiersForm(rel, appFile.bytes.toString('utf8'), base.dir, base.tiers),
              'utf8'
            )
          : appFile.bytes
      edited = !sameBytes(kit.bytes, appBytes)
    }
    editedFile.set(rel, edited)
  }

  // `grep`, `present` and `absent`: the app's text of each file under the glob, read once.
  let own = null
  const appText = new Map()
  const textOf = rel => {
    if (!appText.has(rel)) {
      const entry = readEntry(root, rel)
      const ok =
        entry &&
        entry.kind !== 'symlink' &&
        entry.kind !== 'directory' &&
        entry.bytes.length <= GREP_MAX_BYTES &&
        !isBinary(entry.bytes)
      appText.set(rel, ok ? entry.bytes.toString('utf8') : null)
    }
    return appText.get(rel)
  }
  let ownPackages = null
  const inOwnPlugin = (rel, glob) => {
    if (!searchesFolder(glob)) return false
    ownPackages ??= classifyPluginFolders(root, {
      kitIds: Object.keys(base.manifest.packages),
    }).appOwned
    const asApp = ownPluginCodePath(rel, ownPackages)
    return asApp !== null && underGlob(asApp, glob)
  }
  const matchesIn = (glob, regex, { inPlugins = false } = {}) => {
    own ??= ownCodeFiles(root)
    const re = new RegExp(regex, 'm')
    return own.filter(rel => {
      if (!underGlob(rel, glob) && !(inPlugins && inOwnPlugin(rel, glob))) return false
      const text = textOf(rel)
      return text !== null && re.test(text)
    })
  }
  const count = (text, regex) => {
    const out = new Map()
    for (const m of text.matchAll(new RegExp(regex, 'gm'))) out.set(m[0], (out.get(m[0]) ?? 0) + 1)
    return out
  }
  /** The app wrote a match: in a file of its own, or one the base file lacks (or has fewer of). */
  const appWroteMatch = (rel, regex) => {
    if (!shipped(rel)) return true
    const before = baseText(rel)
    if (before === null) return true
    const theirs = count(before, regex)
    for (const [m, n] of count(textOf(rel), regex)) if (n > (theirs.get(m) ?? 0)) return true
    return false
  }
  // Every shipped file a `grep` matches is compared with the base's: rendered in one batch.
  const grepHits = new Map()
  for (const c of conditions) {
    if (c.kind !== 'grep' || grepHits.has(c.source)) continue
    grepHits.set(c.source, matchesIn(c.glob, c.regex, { inPlugins: true }))
  }
  prepareBase(new Set([...grepHits.values()].flat().filter(shipped)))

  const answers = new Map()
  const evaluate = c => {
    if (!answers.has(c.source)) {
      let v
      if (c.kind === 'always' || c.kind === 'info') v = true
      else if (c.kind === 'exists') v = existsSync(path.join(root, c.path.replace(/\/+$/, '')))
      else if (c.kind === 'edited') v = filesOf(c.path).some(f => editedFile.get(f) === true)
      else if (c.kind === 'present') v = matchesIn(c.glob, c.regex).length > 0
      else if (c.kind === 'absent') v = matchesIn(c.glob, c.regex).length === 0
      else v = (grepHits.get(c.source) ?? []).some(rel => appWroteMatch(rel, c.regex))
      answers.set(c.source, v)
    }
    return answers.get(c.source)
  }
  const takeKit = new Map()
  for (const n of notes) {
    for (const s of n.steps) {
      if (s.condition?.resolve !== 'take-kit' || !evaluate(s.condition)) continue
      if (!takeKit.has(s.condition.path)) {
        takeKit.set(s.condition.path, { version: n.version, note: n.path })
      }
    }
  }
  /**
   * `presentAfter(plan)`: `(glob, regex) => boolean`, true when a file under `glob` matches in the
   * tree the plan leaves: each file it writes as written (a package file written with conflict
   * markers left out: its kit side is not settled), each it deletes gone, every other file the
   * app's own as read above. Apply writes exactly the plan's bytes, so the plan's answer is the
   * applied tree's (the formatter after it moves whitespace, never a step's marker). A match
   * answers `{ how }`, what the upgrade did to the file that holds it (`noteSteps`).
   */
  const presentAfter = plan => {
    const marked = new Set(
      (plan.packages?.conflicts ?? []).filter(c => c.kind !== 'conflict-kept').map(c => c.path)
    )
    const pathsOf = xs => (xs ?? []).map(f => f.path)
    const mergedPaths = new Set([
      ...pathsOf(plan.scaffold?.merged),
      ...pathsOf(plan.packages?.merged),
    ])
    const addedPaths = new Set(pathsOf(plan.scaffold?.added))
    const howOf = rel => {
      if (mergedPaths.has(rel)) return 'merged'
      const w = (plan.writes ?? []).find(x => x.path === rel && x.kind !== 'delete')
      if (!w) return 'kept'
      if (w.section === 'patched') return 'edited'
      return addedPaths.has(rel) ? 'added' : 'replaced'
    }
    const after = new Map()
    for (const w of plan.writes ?? []) {
      if (w.kind === 'delete') after.set(w.path, null)
      else if (w.kind === 'file' && w.bytes && !isBinary(w.bytes)) {
        after.set(w.path, marked.has(w.path) ? null : w.bytes.toString('utf8'))
      } else after.set(w.path, null)
    }
    const memo = new Map()
    return (glob, regex) => {
      const key = `${glob}\0${regex}`
      if (!memo.has(key)) {
        own ??= ownCodeFiles(root)
        const re = new RegExp(regex, 'm')
        const candidates = new Set([...own, ...after.keys()])
        let hit = false
        for (const rel of candidates) {
          if (!underGlob(rel, glob) || matchesAny(rel, NOT_OWN_CODE)) continue
          const text = after.has(rel) ? after.get(rel) : textOf(rel)
          if (text !== null && re.test(text)) {
            hit = { how: howOf(rel) }
            break
          }
        }
        memo.set(key, hit)
      }
      return memo.get(key)
    }
  }
  return { evaluate, takeKit, presentAfter }
}

/** Where the upgrade saves the app's version of a file it took whole, under the report's folder. */
export const RELEASED_EDITS_DIR = 'released-edits'

/**
 * A note's steps with each one an anchored edit settled marked done (`by: 'edit'`), and each one
 * an edit could not make left to a person with why (`left`), whatever its paths said.
 */
export function withAnchoredEdits(steps, version, edits = []) {
  const mine = (edits ?? []).filter(e => e.version === version)
  if (mine.length === 0) return steps
  const byId = new Map(ANCHORED_EDITS.map(e => [e.id, e]))
  return steps.map(step => {
    if (step.state === 'none' || step.by === 'present') return step
    const edit = mine.find(e => byId.get(e.id)?.step.test(step.text))
    if (!edit) return step
    if (edit.settled) return { ...step, state: 'done', by: 'edit' }
    const left = edit.files.filter(f => f.state === 'differs').map(f => `${f.path}: ${f.why}`)
    return { ...step, state: 'todo', left }
  })
}

/**
 * A step whose only action is generating the release's migration: "Run `pnpm db:generate` then
 * `pnpm db:migrate`: …" (1.13.0, 1.14.0), "Take the release, then run `pnpm db:generate` and
 * `pnpm db:migrate`: …" (1.2.0). Not one that names its migration or writes a custom one.
 */
const GENERATE_STEP =
  /^(?:take the release, then )?run `pnpm db:generate`(?: (?:then|and) `pnpm db:migrate`)?\s*[:.]/i
const MIGRATE_STEP = /`pnpm db:migrate`/

/**
 * Once `--apply` generated a migration (`plan.database.generated`), with no question left: each
 * note's step whose only action is `pnpm db:generate` is done (`by: 'generated'`), since the one
 * migration the upgrade wrote holds every crossed release's tables, and a catch-up over several
 * releases would otherwise list one per release. Applying it still needs a database: when no step
 * left to do asks for `pnpm db:migrate` (the target release's own), the last one stays to do.
 * Released notes are never rewritten, so this is read from their text. A step that asks for SQL the
 * upgrade appended to that migration is done too (`by: 'data-step'`). `plan.porting` is redone.
 */
export function settleGeneratedSteps(plan) {
  const db = plan.database ?? {}
  if (!(db.generated?.length > 0) || (db.prompts ?? []).length > 0) return plan
  const settled = []
  // The steps whose SQL the upgrade appended to the migration (`dataSteps`).
  const appended = DATA_STEPS.filter(d => db.generated.some(g => g.dataSteps?.includes(d.id)))
  let filled = false
  for (const n of plan.notes ?? []) {
    n.steps = (n.steps ?? []).map(step => {
      if (
        step.state === 'todo' &&
        appended.some(d => d.version === n.version && d.step.test(step.text))
      ) {
        filled = true
        return { ...step, state: 'done', by: 'data-step' }
      }
      if (step.state !== 'todo' || !GENERATE_STEP.test(step.text.trim())) return step
      const done = { ...step, state: 'done', by: 'generated' }
      settled.push({ note: n, done, step })
      return done
    })
  }
  if (settled.length === 0) {
    if (filled) plan.porting = portingSummary(plan.notes)
    return plan
  }
  const migrateLeft = (plan.notes ?? []).some(n =>
    n.steps.some(s => s.state === 'todo' && MIGRATE_STEP.test(s.text))
  )
  const last = settled[settled.length - 1]
  if (!migrateLeft && MIGRATE_STEP.test(last.step.text)) {
    last.note.steps = last.note.steps.map(s => (s === last.done ? last.step : s))
  }
  plan.porting = portingSummary(plan.notes)
  return plan
}

// ------------------------------------------------------------------ what is left

/**
 * The kit packages the upgrade merged a release into where the app had edited them (a file merged,
 * conflicted, kept against the release's removal, or the app's own file where the release adds one),
 * sorted: each one's own tests are for `/rf-upgrade` to run (`pnpm test --kit <id>`), since an
 * app's gate never collects them (`../gate/test-tiers.mjs`).
 */
export function packagesToTest(plan) {
  const p = plan.packages
  const removed = new Set((p.removed ?? []).map(r => r.id))
  const ids = [...p.merged, ...p.conflicts, ...p.keptRemovedByKit, ...p.appFileThere].map(f => f.id)
  return [...new Set(ids)].filter(id => id && !removed.has(id)).sort(byteOrder)
}

/** Said of every file kept as the app's against a conflict: nothing brings the change back. */
export const CONFLICT_KEPT_NOTE =
  "the app's file was kept as it is; the kit's side is beside the report. Take what you want of it now: nothing records this file, so the next upgrade merges from this release and does not offer the change again"

/**
 * What the upgrade leaves for a person or an agent, in order: the package files whose merge
 * conflicted (`conflict`: written with its markers, resolved before the gate, since `kit:verify`
 * fails on a marker; `conflict-kept`: the app's file kept, the kit's side beside the report, and
 * the change not offered again), then the installed plugins that do not fit the release,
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
  for (const c of p.conflicts.filter(x => x.kind === 'conflict')) {
    items.push({
      kind: 'conflict',
      files: [c.path],
      base: c.base,
      why: `${c.why}: the file is written with conflict markers (\`<<<<<<< this app\` … \`>>>>>>> release ${plan.to}\`, merged from release ${c.base}); resolve them, keeping the app's lines and taking the release's. \`kit:verify\` (the gate's first step) fails until no marker is left`,
      diff: c.diff,
    })
  }
  for (const c of p.conflicts.filter(x => x.kind === 'conflict-kept')) {
    items.push({
      kind: 'conflict-kept',
      files: [c.path],
      base: c.base,
      why: `${c.why}: ${CONFLICT_KEPT_NOTE}`,
      diff: c.diff,
      ...(c.conflict ? { conflict: c.conflict } : {}),
      ...(c.kit ? { kit: c.kit } : {}),
    })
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
  if (plan.deferredCommands) {
    items.push({
      kind: 'commands-deferred',
      files: plan.deferredCommands.conflicted,
      commands: plan.deferredCommands.commands,
      command: plan.deferredCommands.command,
      why: 'these commands parse the sources, which the conflict markers break, so the upgrade did not run them: once no marker is left, run `command`, then read a new migration it writes as the report says, before the gate',
    })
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
  for (const f of s.suggestions ?? []) {
    items.push({
      kind: 'scaffold-suggestion',
      files: [f.path],
      base: f.base,
      diff: f.diff,
      ...(f.conflict ? { conflict: f.conflict } : {}),
      ...(f.keys ? { keys: f.keys } : {}),
      why: f.keys
        ? `${f.why}: ${f.merged ? "the upgrade wrote the file merged by key, with the app's value kept for" : "the app's file is as it was, keeping its value for"} ${f.keys.map(k => `\`${k}\``).join(', ')}; the release's value of each is in the conflict beside the report (and the kit's whole change in its diff). Carry over what applies by hand; nothing records the file, so the next upgrade merges from this release and does not offer the change again`
        : `${f.why}: the app's file is as it was, and the kit's change is a suggestion (its diff${f.conflict ? ', and the merge with its markers' : ''} beside the report). Carry over what applies by hand; nothing records the file, so the next upgrade merges from this release and does not offer the change again`,
    })
  }
  for (const [cls, kind] of [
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
  for (const e of plan.manifestKeys?.edited ?? []) {
    items.push({
      kind: 'kit-list-edited',
      files: [KIT_MANIFEST, KIT_LISTS_FILE],
      key: e.key,
      app: e.app,
      base: e.base,
      why: `the app had changed \`${e.key}\`, which is now in ${KIT_LISTS_FILE}: re-make it there (a package edit) or drop it. The upgrade removed it from ${KIT_MANIFEST}; \`app\` is the value the app had`,
    })
  }
  for (const n of plan.notes) {
    for (const step of (n.steps ?? []).filter(x => x.state === 'todo')) {
      const taken = step.takeKit ? (plan.takeKit ?? []).find(t => t.path === step.takeKit) : null
      items.push({
        kind: 'porting-note',
        // The note in the fetched release: an app has no copy of it.
        files: [fetchedPath(plan.to, n.path), ...(taken ? [taken.path] : [])],
        version: n.version,
        step: step.text,
        ...(step.left ? { left: step.left } : {}),
        ...(step.warning ? { warning: step.warning } : {}),
        // The upgrade took this file whole; the app's version is `saved`, under the report's folder.
        ...(taken ? { takeKit: taken.path, saved: taken.saved } : {}),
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
/**
 * The commands `--apply` runs after writing the files, in order. One marked `readsSources` parses
 * the app's TypeScript (a generator over the packages' sources, drizzle-kit over the schema): while
 * a file the upgrade wrote with conflict markers is unresolved it cannot run, so `--apply` defers
 * it (a `commands-deferred` item) and runs the rest. drizzle-kit waits only for a marker in a file
 * the schema reaches (`./schema-reach.mjs`). `finish`, when set, is what the person runs for a
 * deferred or failed command instead of `cmd args`.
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
            // Biome over these files.
            cmd: 'node',
            args: ['packages/kit-tools/bin/upgrade.mjs', '--format-written', ...formatted],
            files: formatted,
            internal: true,
            why: `the ${formatted.length} scaffold file${formatted.length === 1 ? '' : 's'} the upgrade wrote, formatted by the Biome and biome.json the install left (the release's)`,
          },
        ]
      : []),
    {
      id: 'plugin-api-doc',
      readsSources: true,
      cmd: 'node',
      args: ['packages/kit-tools/bin/plugin-api-doc.mjs'],
      why: 'the plugin API reference',
      regenerates: ['docs/plugin-api.md', ...GENERATED_DIRS, ...GENERATED_PACKAGE_FILES],
    },
    {
      id: 'unit-doors',
      readsSources: true,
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
      readsSources: true,
      cmd: 'pnpm',
      args: ['--filter', './apps/web', 'exec', 'drizzle-kit', 'generate', '--name', name],
      // What a person runs when it is deferred or left after a failure: `pnpm db:generate` runs
      // drizzle-kit and then the same foreign-key reorder this run applies (`readGenerated`), so
      // the migration it writes applies.
      finish: ['pnpm', 'db:generate', '--name', name],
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
 * text file replaced or added, but the tiers files and the workspace file, which are compared in
 * a normalised form (`planScaffold`) and which the release writes as it formats them, and never a
 * file merged with the app's edits (the app's own lines keep the form the app gave them).
 */
function formattedAfterInstall(plan) {
  const merged = new Set((plan.scaffold?.merged ?? []).map(f => f.path))
  return (plan.writes ?? [])
    .filter(
      w =>
        (w.section === 'scaffold' || w.section === 'patched') &&
        !merged.has(w.path) &&
        (w.kind === 'file' || w.kind === 'exec') &&
        FORMATTED.test(w.path) &&
        !TIERS_FILES.includes(w.path) &&
        w.path !== WORKSPACE_FILE &&
        !isBinary(w.bytes ?? Buffer.alloc(0))
    )
    .map(w => w.path)
    .sort(byteOrder)
}
