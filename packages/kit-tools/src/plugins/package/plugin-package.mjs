/**
 * A plugin that is a package, installed, upgraded and removed: what `pnpm plugin add`,
 * `upgrade` and `remove` do when a plugin release is `packages/plugin-<id>/` plus a scaffold
 * (`docs/CONCEPTS.md` §16). A tree plugin (an older major, a release with
 * `rocketflare-plugin.json` at its root) never reaches this file: `bin/plugin.mjs` keeps its own path.
 *
 * **Everything is decided before the first write**, by the kit upgrader's own pieces, so the two
 * commands share one safety bar:
 *
 * - the release is fetched into the git-ignored mirror (`extractTree`, the plugin's folder only,
 *   laid out as `packages/plugin-<id>/`) and checked against its own `release.json`
 *   (`verifyReleaseTree` with the plugin's reader): every file present and hashing as listed,
 *   nothing extra beside the release notes, no path that escapes, is absolute, differs from another
 *   only by case or passes through a symlink, and no listed file that is a link;
 * - the plan holds the exact bytes of every file it writes and every path it deletes: the package
 *   byte for byte (never translated), the scaffold translated into the app's names and formatted
 *   as the rename formats the kit's scaffold, the barrel lines, the workspace dependency, the
 *   surface record (no lock: the plugin's record is its surface and its own `release.json`);
 * - each target is checked again on the disk as it is (`writeProblem`, `notWritable`), and a write
 *   the app's `.gitignore` would hide is refused (`ignoredWrites`), so git alone undoes a run that
 *   dies between two writes;
 * - a scaffold path the app already holds with other bytes is never overwritten: the plan refuses,
 *   naming it;
 * - the package's files are taken by the kit upgrade's rule (`decidePackageFiles`): a file the
 *   app has not changed is the release's, one it changed is merged three ways with the release's
 *   change; a text conflict is written with its markers (resolved before the gate: `kit:verify`
 *   fails on one), and a conflict that cannot be written so keeps the app's file, the release's
 *   side beside the plan, not offered again;
 * - the files that run code are named before `--apply` is offered (`runsCodeEntry`).
 *
 * The scaffold after an upgrade follows the kit's rule (`../../upgrade/upgrade-plan.mjs`
 * `planScaffold`): a file still as it was born is replaced; a file the app changed is merged three
 * ways (base: the installed release's file rendered into the app's names; target: the release's,
 * rendered) with `mergeOrKeep`, a clean merge written (`scaffold.merged`), anything else leaving the
 * app's file as it is, never with markers, and the release's change beside the plan
 * (`scaffold.suggestions`: `suggestions/<path>.diff`, `.conflict`); a file the app deleted stays
 * deleted; a new file is added unless the app has one there; a file the release drops is left and
 * named. Never a `.rej`.
 *
 * An app-owned plugin (`packages/plugin-<id>/` the app wrote: no `release.json`, no installed record) has
 * nothing to fetch and nothing to verify: `add` wires it (barrels, dependency, surface) and lays
 * out any scaffold it carries; `remove` unwires it and leaves its package, which is the app's code.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PLUGIN_MIRROR_ROOT } from '../../repository/git-lib.mjs'
import { formatJson } from '../../repository/json-format.mjs'
import { repoPathProblem, writePathProblem } from '../../repository/repo-paths.mjs'
import {
  applyReplacements,
  isBinary,
  isExcluded,
  isLicenceFile,
} from '../../setup/internal/rename-lib.mjs'
import { compareVersions } from '../../upgrade/internal/upgrade-lib.mjs'
import { decidePackageFiles, mergeOrKeep } from '../../upgrade/package-merge.mjs'
import {
  buildPluginRelease,
  byteOrder,
  classifyPluginFolders,
  formatReleaseManifest,
  hashBytes,
  KIT_MANIFEST,
  PACKAGES_DIR,
  PLUGIN_RELEASE_FILE,
  PLUGIN_SCAFFOLD_DIR,
  packageDigest,
  pluginPackageId,
  pluginScaffoldPathProblem,
  pluginScaffoldRoots,
  readPluginReleaseManifest,
  scaffoldHash,
  WALK_SKIP,
} from '../../upgrade/release-manifest.mjs'
import { extractTree, verifyReleaseTree } from '../../upgrade/release-tree.mjs'
import { runsCodeEntry } from '../../upgrade/runs-code.mjs'
import { createFilePatch } from '../../upgrade/unified-diff.mjs'
import {
  ignoredWrites,
  notWritable,
  onDiskPath,
  readEntry,
  writeProblem,
} from '../../upgrade/upgrade-plan.mjs'
import { writeEntry } from '../../upgrade/upgrade-run.mjs'
import { packageSurfacePaths, pluginAppFolder } from '../convert/places.mjs'
import {
  APP_ROLES_FILE,
  addBarrelLine,
  BARREL_KINDS,
  BARRELS,
  barrelExportName,
  barrelLines,
  CLAUDE_SETTINGS_FILE,
  claudeHookProblems,
  contentProblems,
  dependenciesToInstall,
  describeClaudeHook,
  hasBarrelLine,
  hostFileProblems,
  hostFileTarget,
  kitRangeOf,
  kitRangeProblem,
  normaliseBarrel,
  offeredRoleProblem,
  PACKAGE_BARREL_SUBPATHS,
  PLUGIN_MANIFEST_FILE,
  parseClaudeHookCommand,
  parsePluginRequirement,
  pluginClaudeHooks,
  pluginHostFiles,
  pluginIdProblem,
  pluginSkillDirs,
  removeBarrelLine,
  roleRegistrationLines,
  SKILLS_ROOT,
  setClaudeHooks,
  skillDirProblem,
  skillTarget,
  tupleEntries,
  undeclaredManifestRoles,
  unregisteredRoles,
} from '../internal/plugin-lib.mjs'
import { importSpecifiers, usesOfSources } from '../internal/surface.mjs'
import { sourceFilesUnder } from '../internal/units.mjs'
import {
  browserPluginModule,
  missingBrowserPlugins,
  pluginDevWarnings,
  RETIRED_DEV_FIELDS,
} from '../plugin-dev.mjs'
import { assemblyOf } from '../plugin-sort.mjs'

/** A plugin package's own manifest, at the package root. */
export const PACKAGE_PLUGIN_MANIFEST = 'plugin.json'
/** The `plugin.json` format this kit reads; a manifest without `format` is this one. */
export const PLUGIN_MANIFEST_FORMAT = 1
/**
 * The subpaths this kit wires in a plugin package (Part 1.1): two tiers, public and private, no
 * `internal/`. A package may export another subpath its own files import (`ownSubpathImports`):
 * the plugin's, never wired and never an entry another unit may import.
 */
export const PLUGIN_PACKAGE_EXPORTS = Object.freeze([
  './server',
  './public',
  './ui',
  './ui/public',
  './ui/public-light',
  './contracts',
  './schema',
  './cli',
  './worker',
  './testing',
  './build',
])
/** Inside a plugin's folder in its repository, the release notes: beside the package, never installed. */
/** The one command that ends a run of `plugin add --no-checks`. */
export const FINISH_COMMAND = 'pnpm plugin finish'

const NOTES_DIR = 'docs/upgrades/'
/**
 * Reserved beside the package for a later kit's release signatures: excused when unlisted, never
 * installed, so a release that adds one still installs in an app on this kit.
 */
const SIGNATURES_DIR = 'signatures/'
/** The value an app's `package.json` names an installed plugin package with. */
export const WORKSPACE_RANGE = 'workspace:*'
/** How every write of a plugin command is undone: git, since every target is tracked or untracked-not-ignored. */
export const UNDO = 'git checkout -- . && git clean -fd'
/** What git does not undo, said with the undo line. */
export const NOT_UNDONE =
  'git does not undo node_modules (run `pnpm install` after the undo), the mirror under .upgrade/plugins/ (ignored, safe to delete), a database you migrated, or, with --allow-dirty, the uncommitted changes that were already there (the undo discards them too)'
/** Said wherever a release is called verified. */
export const UNSIGNED =
  'Plugin releases are not signed: the check proves the release is whole and matches its own release.json, not who made it.'
/** What installing a release means, said in every add and upgrade plan. */
export const TRUST =
  "A plugin release is its author's code: its package runs in your Worker, its scaffold tests run on this machine at `pnpm test`, and pnpm runs its package.json install scripts at the install below. Read it before --apply."
/** The app paths a plugin's scaffold may lay a file under, by root (the release manifest's rule). */
const SCAFFOLD_ROOTS = pluginScaffoldRoots
/**
 * A plugin package's name: `@<scope>/plugin-<id>`, the scope plain npm characters. The barrel lines,
 * the consumers' `package.json` and pnpm's workspace all take this string as it is, so it never
 * carries a quote, a slash more, a `..` or a name the app already depends on.
 */
const PACKAGE_NAME_RE = /^@[a-z0-9][a-z0-9._~-]*\/plugin-[a-z0-9]+(?:-[a-z0-9]+)*$/
/** The characters an assembly path may hold: it becomes an import specifier in a barrel. */
const ASSEMBLY_PATH_RE = /^[A-Za-z0-9._/-]+\.(?:ts|tsx)$/

/** Why `name` cannot be plugin `id`'s package name, or null. */
export function packageNameProblem(name, id) {
  if (typeof name !== 'string' || !PACKAGE_NAME_RE.test(name))
    return `package.json names the package ${JSON.stringify(name)}, which is not @<scope>/${pluginPackageId(id)}`
  if (!name.endsWith(`/${pluginPackageId(id)}`))
    return `package.json names the package ${name}, not @<scope>/${pluginPackageId(id)}`
  return null
}

/**
 * Why the app cannot take a package named `name` for plugin `id`, or null: another package of the
 * workspace has the name, or an app package already depends on it from somewhere else (a registry
 * package of that name would be shadowed by the plugin's folder).
 */
function packageNameTaken(root, name, id) {
  const own = packageDirOf(id)
  for (const parent of ['apps', PACKAGES_DIR]) {
    let dirs = []
    try {
      dirs = readdirSync(path.join(root, parent), { withFileTypes: true })
    } catch {
      continue
    }
    for (const d of dirs) {
      if (!d.isDirectory() || `${parent}/${d.name}` === own) continue
      const pkg = tryJson(path.join(root, parent, d.name, 'package.json'))
      if (pkg?.name === name)
        return `${parent}/${d.name} is already the package ${name} in this workspace`
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
        const range = pkg?.[field]?.[name]
        if (range !== undefined && range !== WORKSPACE_RANGE)
          return `${parent}/${d.name}/package.json already depends on ${name} (${range}): the plugin's folder would take its place`
      }
    }
  }
  const rootPkg = tryJson(path.join(root, 'package.json'))
  for (const field of ['dependencies', 'devDependencies'])
    if (rootPkg?.[field]?.[name] !== undefined)
      return `package.json already depends on ${name}: the plugin's folder would take its place`
  return null
}
/** Which app package imports which barrels: its `package.json` gains the plugin package. */
const CONSUMERS = Object.freeze([
  { pkg: 'apps/web', kinds: ['server', 'ui', 'schema', 'worker'], prefix: 'apps/web/' },
  { pkg: 'packages/shared', kinds: ['shared'], prefix: 'packages/shared/' },
  { pkg: 'apps/cli', kinds: ['cli'], prefix: 'apps/cli/' },
])

export const packageDirOf = id => `${PACKAGES_DIR}/${pluginPackageId(id)}`

/**
 * True when a plugin's source (`has(rel)`, at the plugin's root) is a package: a `package.json`
 * and a `plugin.json` there, and no `rocketflare-plugin.json`. A root with the old manifest is a
 * tree plugin even when it has a `package.json` (a plugin repository's own tooling at its root).
 */
export function isPackageSource(has) {
  return has('package.json') && has(PACKAGE_PLUGIN_MANIFEST) && !has(PLUGIN_MANIFEST_FILE)
}

/** True when a surface records a plugin installed as a package (`package`, its package name). */
export function isPackageSurface(surface) {
  return typeof surface?.package === 'string' && surface.package !== ''
}

/** `.upgrade/plugins/<id>/<key>`, the work folder of one release of one plugin. */
export const pluginWorkDir = (root, id, key) => path.join(root, PLUGIN_MIRROR_ROOT, id, key)

const readJsonFile = abs => JSON.parse(readFileSync(abs, 'utf8'))
const tryJson = abs => {
  try {
    return readJsonFile(abs)
  } catch {
    return null
  }
}
const sameBytes = (a, b) => a != null && b != null && Buffer.compare(a, b) === 0
const latin1 = buf => Buffer.from(buf).toString('latin1')

// ------------------------------------------------------------------ the release

/**
 * The plugin's folder `subdir` of the repository mirrored at `gitDir`, at `ref`, written to
 * `.upgrade/plugins/<id>/<commit>/tree/packages/plugin-<id>/` (the layout an app has), every path
 * checked. `{ dir, files, modes, commit, ref, work }` or `{ problems }` with nothing written.
 */
export function fetchPackageRelease({ root, gitDir, ref, subdir = '', id }) {
  const commit = execFileSync('git', ['rev-parse', `${ref}^{commit}`], {
    cwd: gitDir,
    encoding: 'utf8',
  }).trim()
  const work = pluginWorkDir(root, id, commit.slice(0, 12))
  const dir = path.join(work, 'tree')
  const r = extractTree(gitDir, ref, dir, { prefix: subdir, into: packageDirOf(id) })
  if ('problems' in r) return { problems: r.problems }
  return { kind: 'git', dir, files: r.files, modes: r.modes, commit: r.commit, ref, work }
}

/**
 * A plugin package read from a working folder (`plugin add <path>`, the authoring loop): copied
 * into the same layout as a fetched release, every path checked, a symbolic link recorded as one
 * (and refused by `readPackageRelease`). `{ dir, files, modes, commit: null, ref: null, work }`.
 */
export function copyPackageRelease({ root, from, id }) {
  const work = pluginWorkDir(root, id, 'local')
  const dir = path.join(work, 'tree')
  rmSync(dir, { recursive: true, force: true })
  const into = packageDirOf(id)
  const files = []
  const modes = {}
  const problems = []
  const walk = rel => {
    for (const e of readdirSync(path.join(from, rel), { withFileTypes: true })) {
      const at = rel === '' ? e.name : `${rel}/${e.name}`
      if (e.name === '.git' || WALK_SKIP.includes(e.name)) continue
      if (e.isDirectory()) {
        walk(at)
        continue
      }
      const bad = repoPathProblem(at)
      if (bad) {
        problems.push(`${at} ${bad}`)
        continue
      }
      const dest = `${into}/${at}`
      mkdirSync(path.dirname(path.join(dir, dest)), { recursive: true })
      if (e.isSymbolicLink()) {
        modes[dest] = 'symlink'
        writeFileSync(path.join(dir, dest), '')
      } else if (e.isFile()) {
        modes[dest] = lstatSync(path.join(from, at)).mode & 0o111 ? 'exec' : 'file'
        writeFileSync(path.join(dir, dest), readFileSync(path.join(from, at)))
      } else continue
      files.push(dest)
    }
  }
  walk('')
  if (problems.length > 0) return { problems }
  return { kind: 'local', dir, files: files.sort(byteOrder), modes, commit: null, ref: null, work }
}

/**
 * A fetched (or copied) release, checked against its own `release.json`: `{ id, dir, manifest,
 * text, pluginJson, packageJson, notes: [{ version, text }], problems }`. `version`, when the ref
 * named one (`<id>-vX.Y.Z`), must be the manifest's.
 */
export function readPackageRelease(source, { id, version = null }) {
  const into = packageDirOf(id)
  const pkgId = pluginPackageId(id)
  const notesAt = `${into}/${NOTES_DIR}`
  const problems = []
  const checked = verifyReleaseTree(source.dir, source.files, {
    version,
    label: `${into}/${PLUGIN_RELEASE_FILE}`,
    read: () => readPluginReleaseManifest(source.dir, pkgId),
    ignore: rel => rel.startsWith(notesAt) || rel.startsWith(`${into}/${SIGNATURES_DIR}`),
  })
  problems.push(...checked.problems)
  const out = { id, dir: source.dir, source, manifest: checked.manifest, text: checked.text }
  if (!checked.manifest) return { ...out, problems }
  for (const file of Object.keys(checked.manifest.packages[pkgId].files)) {
    if (source.modes?.[`${into}/${file}`] === 'symlink')
      problems.push(`${into}/${file} is a symbolic link, which a plugin package may not ship`)
  }
  const pluginJson = tryJson(path.join(source.dir, into, PACKAGE_PLUGIN_MANIFEST))
  const packageJson = tryJson(path.join(source.dir, into, 'package.json'))
  if (!pluginJson) problems.push(`${into}/${PACKAGE_PLUGIN_MANIFEST} is missing or not JSON`)
  if (!packageJson) problems.push(`${into}/package.json is missing or not JSON`)
  if (pluginJson && pluginJson.id !== id)
    problems.push(`${into}/${PACKAGE_PLUGIN_MANIFEST} names the plugin ${pluginJson.id}, not ${id}`)
  if (packageJson) {
    const bad = packageNameProblem(packageJson.name, id)
    if (bad) problems.push(`${into}/${bad}`)
    else if (
      packageJson.name !== checked.manifest.plugin.name ||
      packageJson.name !== checked.manifest.packages[pkgId].name
    )
      problems.push(
        `${into}/package.json names the package ${packageJson.name}, its release.json ${checked.manifest.plugin.name}`
      )
    if (packageJson.version !== checked.manifest.plugin.version)
      problems.push(
        `${into}/package.json is version ${packageJson.version}, its release.json ${checked.manifest.plugin.version}`
      )
  }
  if (pluginJson?.version !== undefined && pluginJson?.version !== checked.manifest.plugin.version)
    problems.push(
      `${into}/${PACKAGE_PLUGIN_MANIFEST} is version ${pluginJson.version}, its release.json ${checked.manifest.plugin.version}`
    )
  const notes = source.files
    .filter(rel => rel.startsWith(notesAt) && /^\d+\.\d+\.\d+\.md$/.test(rel.slice(notesAt.length)))
    .map(rel => ({
      version: rel.slice(notesAt.length, -3),
      text: readFileSync(path.join(source.dir, rel), 'utf8'),
    }))
  return { ...out, pluginJson, packageJson, notes, problems }
}

/** Package paths a `hostFiles` entry may not seed from: its code, its scaffold, its manifests. */
const HOST_FILE_FROM_EXCLUDED = [
  'src',
  PLUGIN_SCAFFOLD_DIR,
  'skills',
  'tests',
  'package.json',
  PACKAGE_PLUGIN_MANIFEST,
  PLUGIN_RELEASE_FILE,
]

/**
 * The manifest problems `add` and `upgrade` refuse before anything else: what this path cannot lay
 * out. `files`, when given, are the package's files: each assembly file must be one it ships under
 * `scaffold/`.
 */
export function unsupportedManifestProblems(pluginJson, files = null) {
  const m = pluginJson ?? {}
  const out = []
  if (pluginIdProblem(m.id)) out.push(pluginIdProblem(m.id))
  // A manifest written for a later kit says so; this kit reads format 1 (absent is 1).
  if (m.format !== undefined && m.format !== PLUGIN_MANIFEST_FORMAT)
    out.push(
      `is plugin.json format ${JSON.stringify(m.format)}, and this kit reads format ${PLUGIN_MANIFEST_FORMAT}: upgrade the kit first (pnpm kit:upgrade)`
    )
  // Every string of the manifest may reach a line of the plan (a label, a table, a binding): one
  // with a newline or another control character could forge the lines a person reads.
  const controlled = []
  const scan = (v, at) => {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are the point
    if (typeof v === 'string' && /[\x00-\x1f\x7f]/.test(v)) controlled.push(at)
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) scan(x, at ? `${at}.${k}` : k)
  }
  scan(m, '')
  if (controlled.length > 0)
    out.push(
      `holds a control character (a newline, a tab…) in ${controlled.slice(0, 5).join(', ')}: no manifest string may`
    )
  // The kit releases it builds on: one npm range, `kit` (">=1.0.0 <2"). A `minKit` floor is the
  // field a kit before 1.0 read; `plugin export` carries it over.
  if (m.kit !== undefined && kitRangeProblem(m.kit) !== null)
    out.push(`declares "kit" ${kitRangeProblem(m.kit)}`)
  if (m.minKit !== undefined)
    out.push(
      'declares "minKit", the floor a kit before 1.0 read: declare the range "kit" (">=1.0.0 <2") instead; `pnpm plugin export` carries it over'
    )
  if (m.hashes !== undefined || m.hashesFrom !== undefined)
    out.push('records "hashes", which no kit since 1.0 reads: `pnpm plugin export` drops them')
  if (m.roles !== undefined && !Array.isArray(m.roles))
    out.push('declares "roles" that is not a list')
  for (const key of Array.isArray(m.roles) ? m.roles : []) {
    const bad = offeredRoleProblem(m.id, key)
    if (bad) out.push(`offers the role ${bad}`)
  }
  const assembly = m.scaffold?.assembly
  if (assembly != null && (typeof assembly !== 'object' || Array.isArray(assembly)))
    out.push('declares "scaffold.assembly" that is not an object of files')
  for (const [kind, file] of Object.entries(
    assembly && typeof assembly === 'object' ? assembly : {}
  )) {
    const bad =
      typeof file !== 'string'
        ? 'is not a path'
        : (pluginScaffoldPathProblem(m.id, file) ??
          (ASSEMBLY_PATH_RE.test(file)
            ? null
            : 'holds a character a barrel import cannot carry (letters, digits, . _ / - and a .ts or .tsx ending only)') ??
          (files && !files.includes(`${PLUGIN_SCAFFOLD_DIR}/${file}`)
            ? 'is not a file the release ships under scaffold/'
            : null))
    if (bad) out.push(`its scaffold.assembly.${kind} ${JSON.stringify(file)} ${bad}`)
  }
  const coreEdits = m.coreEdits
  if (coreEdits != null && (!Array.isArray(coreEdits) || coreEdits.length > 0))
    out.push(
      'declares "coreEdits", which a plugin package cannot carry in this kit: its scaffold is the app\'s own files, and its dev wiring is the manifest\'s `dev` block'
    )
  // Claude Code hooks and host files: the tree plugin's rules, and each names a file it ships.
  out.push(...claudeHookProblems(m), ...hostFileProblems(m), ...contentProblems(m))
  if (files) {
    const shipped = new Set(files)
    for (const h of pluginClaudeHooks(m)) {
      const parsed = parseClaudeHookCommand(h.command)
      if (parsed && !shipped.has(`skills/${parsed.dir}/${parsed.script}`))
        out.push(
          `claudeHooks.${h.event} runs skills/${parsed.dir}/${parsed.script}, which the package does not ship`
        )
    }
    for (const e of pluginHostFiles(m)) {
      if (HOST_FILE_FROM_EXCLUDED.some(x => e.from === x || e.from.startsWith(`${x}/`)))
        out.push(
          `hostFiles from ${JSON.stringify(e.from)} is the package's own code or manifest, not content it seeds`
        )
      else if (!files.some(f => hostFileTarget(f, [e])))
        out.push(`hostFiles from ${JSON.stringify(e.from)} matches no file the package ships`)
    }
  }
  for (const dir of pluginSkillDirs(m)) {
    const bad = skillDirProblem(m.id, dir)
    if (bad) out.push(bad)
  }
  return out
}

/**
 * How `plugin list` shows a package plugin: `package, released` (installed from a release) or
 * `package, app's own`; null for a tree plugin.
 */
export function packageState(surface) {
  if (!isPackageSurface(surface)) return null
  return surface.appOwned ? "package, app's own" : 'package, released'
}

// ------------------------------------------------------------------ the package's view

/** The manifest view the barrel functions read for a plugin package (`barrelTarget`). */
export function packageBarrelView(pluginJson, packageJson) {
  return {
    ...pluginJson,
    packageName: packageJson?.name ?? null,
    packageExports: packageJson?.exports ?? {},
  }
}

/** The barrels a package plugin is wired into: an assembly file, or the package's export of that subpath. */
export function packageBarrelKinds(view) {
  const assembled = new Set(assemblyOf(view).map(([kind]) => kind))
  return BARREL_KINDS.filter(
    kind => assembled.has(kind) || PACKAGE_BARREL_SUBPATHS[kind] in (view.packageExports ?? {})
  )
}

/**
 * What a package lays into the app: `Map<app path, package-relative path>`. Every file under
 * `scaffold/` at its app path, and each declared skill's files at `.claude/skills/<dir>/`.
 */
export function scaffoldSources(packageFiles, pluginJson) {
  const out = new Map()
  for (const file of packageFiles) {
    if (file.startsWith(`${PLUGIN_SCAFFOLD_DIR}/`))
      out.set(file.slice(PLUGIN_SCAFFOLD_DIR.length + 1), file)
  }
  for (const dir of pluginSkillDirs(pluginJson)) {
    for (const file of packageFiles) {
      if (file.startsWith(`skills/${dir}/`))
        out.set(`${skillTarget(dir)}${file.slice(`skills/${dir}/`.length)}`, file)
    }
  }
  return new Map([...out].sort(([a], [b]) => byteOrder(a, b)))
}

/**
 * The release's files rendered into this app, as the rename renders the kit's scaffold:
 * translated into the app's names (`names`, null in the kit repository) unless the rename leaves
 * the path alone, a licence or binary file as it is, then the app's formatter over the batch
 * (skills are Markdown an agent reads and are not formatted). `Map<app path, Buffer>`.
 */
export function renderScaffold(entries, { names, format, label }) {
  const out = new Map()
  const texts = new Map()
  for (const [rel, bytes] of entries) {
    if (isBinary(bytes) || isLicenceFile(rel)) {
      out.set(rel, bytes)
      continue
    }
    let text = Buffer.from(bytes).toString('utf8')
    if (names && !isExcluded(rel)) text = applyReplacements(text, names).text
    out.set(rel, Buffer.from(text, 'utf8'))
    if (!rel.startsWith(SKILLS_ROOT)) texts.set(rel, text)
  }
  for (const [rel, text] of format(texts, label)) out.set(rel, Buffer.from(text, 'utf8'))
  return out
}

/** The surface `paths` of a package plugin: its package, and each scaffold root it lays a file in. */
function surfacePaths(id, appPaths) {
  // One answer with `plugin convert`'s (`../convert/places.mjs`).
  return packageSurfacePaths(id, appPaths)
}

/**
 * The surface `.rocketflare.json` records for a package plugin. The tree plugin's shape (so every
 * reader of surfaces keeps working: the anchor is the package's `plugin.json`), with `package`, the
 * package id, which is what marks it as a package.
 */
export function packageSurface({
  id,
  pluginJson,
  packageName = null,
  appPaths,
  kinds,
  source,
  today,
  appOwned,
}) {
  return {
    id,
    kind: 'plugin',
    label: pluginJson.label ?? id,
    anchor: `${packageDirOf(id)}/${PACKAGE_PLUGIN_MANIFEST}`,
    package: packageName ?? `@rocketflare/${pluginPackageId(id)}`,
    paths: surfacePaths(id, appPaths),
    registries: kinds.map(k => BARRELS[k].file),
    source,
    installedAt: today,
    kit: kitRangeOf(pluginJson),
    requires: {
      surfaces: pluginJson.requires?.surfaces ?? [],
      plugins: pluginJson.requires?.plugins ?? [],
    },
    ...(appOwned ? { appOwned: true } : {}),
    ...hostFilesRecord(pluginJson),
    history: [],
  }
}

/**
 * The host files a surface records (`hostFiles`, as globs), as the tree plugin records them: not in
 * `paths`, which `remove` deletes, so the kit's file classification knows whose they are.
 */
function hostFilesRecord(pluginJson) {
  const entries = pluginHostFiles(pluginJson)
  return entries.length > 0 ? { hostFiles: entries.flatMap(e => [e.path, `${e.path}/**`]) } : {}
}

// ------------------------------------------------------------------ the plan

/** A new plan for plugin `id`: `{ command, status, refusals, writes, … }`. */
/**
 * The secrets a plugin declares (`vars` with `secret: true`), `{ key, description }` each: listed
 * in the plan so the person sees every credential the plugin will ask for before `--apply`.
 */
function declaredSecretsOf(pluginJson) {
  const vars = Array.isArray(pluginJson?.vars) ? pluginJson.vars : []
  return vars
    .filter(
      v => v && typeof v === 'object' && v.secret === true && typeof (v.key ?? v.name) === 'string'
    )
    .map(v => ({
      key: v.key ?? v.name,
      description: typeof v.description === 'string' && v.description.trim() ? v.description : null,
    }))
}

function newPlan(command, id) {
  return {
    format: 1,
    command,
    id,
    status: 'plan',
    from: null,
    to: null,
    refusals: [],
    warnings: [],
    notes: [],
    writes: [],
    diffs: [],
    runsCode: [],
    secrets: [],
    package: {
      files: 0,
      changed: 0,
      removed: 0,
      appOwned: false,
      merged: [],
      // Files whose merge conflicted: `conflict` (written with markers) or `conflict-kept`.
      conflicts: [],
      kept: [],
    },
    scaffold: {
      added: [],
      already: [],
      replaced: [],
      removed: [],
      // Changed by the app and the release: merged three ways (`merged`), or the app's file kept
      // and the release's change offered beside the plan (`suggestions`).
      merged: [],
      suggestions: [],
      deletedByApp: [],
      appFileThere: [],
      droppedByRelease: [],
      kept: [],
      forced: [],
    },
    barrels: [],
    hostFiles: [],
    claudeHooks: null,
    dependencies: [],
    packageDependencies: [],
    records: [],
    tables: [],
    roles: null,
    declarations: [],
    commands: [],
  }
}

/** A string as a plan line may show it: quoted when it holds a control character. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are the point
const plain = v => (/[\x00-\x1f\x7f]/.test(String(v)) ? JSON.stringify(String(v)) : String(v))

/**
 * The third-party dependencies a package brings that the app did not have from it before: `[{ name,
 * range, from }]`, `from` the range the installed release named (null when new). pnpm fetches them
 * from the registry at the install, and `release.json` does not cover their bytes.
 */
function brought(packageJson, before = null) {
  const out = []
  for (const field of ['dependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(packageJson?.[field] ?? {})) {
      if (typeof range === 'string' && range.startsWith('workspace:')) continue
      const was = before?.dependencies?.[name] ?? before?.optionalDependencies?.[name] ?? null
      if (was !== range) out.push({ name: plain(name), range: plain(range), from: was })
    }
  }
  return out.sort((a, b) => byteOrder(a.name, b.name))
}

/** Refuse: `code` decides the exit (`EXIT_OF`). */
function refuse(plan, code, reason, details = [], ways = []) {
  plan.refusals.push({ code, reason, details, ways })
  plan.status = 'refused'
  return plan
}

/** The exit code for a refused plan: a requirement unmet 6, a path already there 7, else 1. */
export function exitOf(plan) {
  if (plan.status !== 'refused') return 0
  const codes = plan.refusals.map(r => r.code)
  if (codes.some(c => ['installed', 'package-there', 'path-taken'].includes(c))) return 7
  return 1
}

function put(plan, rel, entry, section) {
  plan.writes.push({ path: rel, kind: entry.kind, bytes: entry.bytes ?? null, section })
}

/**
 * Seed a package's host files (`hostFiles`): each file an entry's `from` covers, rendered as the
 * scaffold is, written only where the app has nothing (`plan.hostFiles`: `seeded`, or `kept` for
 * one already there, which is the developer's). `only(appPath)` narrows it (an upgrade seeds only
 * the entries its release adds).
 */
function seedHostFiles(plan, { root, dir, into, files, pluginJson, names, format, only = null }) {
  const entries = pluginHostFiles(pluginJson)
  if (entries.length === 0) return
  const wanted = new Map()
  for (const file of files) {
    const hit = hostFileTarget(file, entries)
    if (!hit || (only && !only(hit.target))) continue
    if (readEntry(root, hit.target)) {
      plan.hostFiles.push({ path: hit.target, state: 'kept' })
      continue
    }
    wanted.set(hit.target, readEntry(dir, `${into}/${file}`).bytes)
  }
  for (const [rel, bytes] of renderScaffold(wanted, { names, format, label: 'host files' })) {
    put(plan, rel, { kind: 'file', bytes }, 'host')
    plan.hostFiles.push({ path: rel, state: 'seeded' })
  }
  plan.hostFiles.sort((a, b) => byteOrder(a.path, b.path))
}

/**
 * Set plugin `id`'s Claude Code hooks in `.claude/settings.json` to `hooks` (the tree plugin's
 * merge, `setClaudeHooks`): a write, a delete (the file held nothing else) or nothing. A settings
 * file that is not JSON refuses the plan.
 */
function claudeHookEdit(plan, root, id, hooks, installedIds = [id]) {
  const file = path.join(root, CLAUDE_SETTINGS_FILE)
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null
  if (before === null && hooks.length === 0) return
  let r
  try {
    r = setClaudeHooks(before, id, hooks, { installedIds })
  } catch (error) {
    refuse(
      plan,
      'settings',
      `${CLAUDE_SETTINGS_FILE} cannot be read as JSON (${error instanceof Error ? error.message : String(error)})`,
      [],
      ['fix its syntax first: the plugin merges its Claude Code hooks into it']
    )
    return
  }
  if (r.text === before) return
  plan.claudeHooks = {
    added: r.added,
    removed: r.removed,
    created: before === null,
    deleted: r.text === null,
  }
  put(
    plan,
    CLAUDE_SETTINGS_FILE,
    r.text === null ? { kind: 'delete' } : { kind: 'file', bytes: Buffer.from(r.text, 'utf8') },
    'hooks'
  )
}

/** Package.json with `name` added to (or, `add` false, dropped from) its dependencies. */
function withDependency(text, name, add) {
  const json = JSON.parse(text)
  const has = json.dependencies?.[name] !== undefined
  if (add === has) return text
  const next = {}
  let placed = false
  const deps = { ...(json.dependencies ?? {}) }
  if (add) deps[name] = WORKSPACE_RANGE
  else delete deps[name]
  const sorted = Object.fromEntries(Object.entries(deps).sort(([a], [b]) => byteOrder(a, b)))
  for (const [key, value] of Object.entries(json)) {
    if (key === 'dependencies') {
      if (Object.keys(sorted).length > 0) next.dependencies = sorted
      placed = true
      continue
    }
    if (key === 'devDependencies' && !placed && add) {
      next.dependencies = sorted
      placed = true
    }
    next[key] = value
  }
  if (!placed && add) next.dependencies = sorted
  return `${JSON.stringify(next, null, 2)}\n`
}

/**
 * Package.json with each `name: range` of `ranges` set: added to `dependencies` when the file
 * holds the name nowhere, re-ranged where it holds it (in `dependencies` or `devDependencies`).
 */
function withRanges(text, ranges) {
  let json = JSON.parse(text)
  for (const [name, range] of Object.entries(ranges)) {
    const section = ['dependencies', 'devDependencies'].find(s => json[s]?.[name] !== undefined)
    if (section) {
      json[section] = { ...json[section], [name]: range }
      continue
    }
    json = JSON.parse(withDependency(`${JSON.stringify(json)}\n`, name, true))
    json.dependencies[name] = range
  }
  return `${JSON.stringify(json, null, 2)}\n`
}

/**
 * The app files that change around a package (barrels, consumers' `package.json`), as planned
 * writes: `[{ path, text, lines?, kind: 'barrel'|'dependency' }]`. `add` and `remove` are manifest
 * views (`packageBarrelView`) or null: the lines of `remove` come out, those of `add` go in.
 *
 * `scaffoldDependencies` is the release's `plugin.json` `dependencies` (`{ '<host package>': {
 * library: range } }`): the libraries its SCAFFOLD imports, which compiles in the app and so
 * resolves them from the app's packages, not the plugin package's. Each one the host package
 * lacks, or holds at a range outside the declared one (`dependenciesToInstall`, as a tree plugin's
 * install decides), is written into that `package.json`; the install below fetches it. `remove`
 * leaves them: the app may import them by then, as it may after a tree plugin's removal.
 */
function wiringEdits(
  root,
  id,
  { add = null, remove = null, appPaths = [], scaffoldDependencies = {} }
) {
  const edits = []
  const kinds = add ? packageBarrelKinds(add) : []
  for (const kind of BARREL_KINDS) {
    const file = BARRELS[kind].file
    if (!existsSync(path.join(root, file))) continue
    const before = readFileSync(path.join(root, file), 'utf8')
    let text = before
    for (const view of [remove].filter(Boolean)) {
      if (hasBarrelLine(text, kind, id, view)) text = removeBarrelLine(text, kind, id, view)
    }
    if (add && kinds.includes(kind)) text = addBarrelLine(text, kind, id, add)
    if (text !== before)
      edits.push({
        kind: 'barrel',
        barrel: kind,
        path: file,
        text,
        lines: add && kinds.includes(kind) ? barrelLines(kind, id, add) : [],
        removed: remove ? barrelLines(kind, id, remove) : [],
      })
  }
  const name = (add ?? remove)?.packageName
  if (!name) return edits
  const hosts = new Set([...CONSUMERS.map(c => c.pkg), ...Object.keys(scaffoldDependencies)])
  const before = new Map()
  for (const pkg of hosts) {
    const file = `${pkg}/package.json`
    if (existsSync(path.join(root, file)))
      before.set(pkg, readFileSync(path.join(root, file), 'utf8'))
  }
  const install = add
    ? dependenciesToInstall(
        { dependencies: scaffoldDependencies },
        Object.fromEntries([...before].map(([pkg, text]) => [pkg, JSON.parse(text)]))
      )
    : {}
  for (const pkg of hosts) {
    if (!before.has(pkg)) continue
    const file = `${pkg}/package.json`
    const c = CONSUMERS.find(x => x.pkg === pkg)
    const wants =
      add != null &&
      c != null &&
      (c.kinds.some(k => kinds.includes(k)) || appPaths.some(p => p.startsWith(c.prefix)))
    const was = before.get(pkg)
    const workspace = c ? withDependency(was, name, wants) : was
    const ranges = install[pkg] ?? {}
    const text = Object.keys(ranges).length > 0 ? withRanges(workspace, ranges) : workspace
    if (text === was) continue
    if (workspace !== was)
      edits.push({
        kind: 'dependency',
        path: file,
        text,
        dependency: `"${name}": "${WORKSPACE_RANGE}"`,
        add: wants,
      })
    for (const [lib, range] of Object.entries(ranges)) {
      edits.push({
        kind: 'dependency',
        path: file,
        text,
        dependency: `"${lib}": "${range}"`,
        add: true,
      })
    }
  }
  return edits
}

/** `.rocketflare.json` (or the sidecar) with `surface` in place of the one with its id, or without it. */
function recordsText(root, file, id, surface) {
  const abs = path.join(root, file)
  const raw = existsSync(abs) ? readJsonFile(abs) : { surfaces: [] }
  raw.surfaces = [...(raw.surfaces ?? []).filter(s => s.id !== id), ...(surface ? [surface] : [])]
  return `${JSON.stringify(raw, null, 2)}\n`
}

/**
 * Format the text writes of a plan (`format`, the batch formatter), add the records, then check
 * every target on the disk as it is: deletes first, then writes; a path that escapes, passes
 * through a symlink, needs a file to be a folder, is read-only or is ignored by the app's
 * `.gitignore` refuses the plan. The records (`.rocketflare.json`, a sidecar) are written last.
 */
function finishWrites(plan, { root, format, texts, records, sidecar }) {
  const formatted = texts.size > 0 ? format(texts, 'wiring') : new Map()
  for (const [rel, text] of texts) {
    put(
      plan,
      rel,
      { kind: 'file', bytes: Buffer.from(formatted.get(rel) ?? text, 'utf8') },
      'wiring'
    )
  }
  for (const [rel, bytes] of records) put(plan, rel, { kind: 'file', bytes }, 'records')
  plan.writes = [
    ...plan.writes.filter(w => w.kind === 'delete'),
    ...plan.writes.filter(w => w.kind !== 'delete' && w.section !== 'records'),
    ...plan.writes.filter(w => w.kind !== 'delete' && w.section === 'records'),
  ]
  const deleting = new Set(plan.writes.filter(w => w.kind === 'delete').map(w => w.path))
  for (const w of plan.writes) {
    const problem =
      writeProblem(root, w.path, { deleting: w.kind === 'delete' ? null : deleting }) ??
      notWritable(root, w.path)
    if (problem) refuse(plan, 'path', `${w.path} ${problem}`)
  }
  const hidden = ignoredWrites(
    root,
    plan.writes.filter(w => w.kind !== 'delete' && w.path !== sidecar).map(w => w.path)
  )
  if (hidden.length > 0) {
    refuse(
      plan,
      'ignored-path',
      "the plugin writes files this app's .gitignore ignores, so git would neither show them nor undo them",
      hidden,
      ['un-ignore each one (a `!<path>` line in .gitignore), commit, and run the command again']
    )
  }
  if (plan.status === 'refused') {
    plan.writes = []
    plan.runsCode = []
    plan.commands = []
  }
  return plan
}

/**
 * The commands an applied plan runs, in order. One marked `readsSources` parses the packages'
 * TypeScript, so `applyPackagePlan` leaves it to the person while a source file holds conflict markers.
 */
function commandsFor(root, pluginJson, { declarations }) {
  const bindings = (pluginJson?.bindings ?? []).length > 0
  const node = process.execPath
  const cmds = [{ id: 'install', cmd: 'pnpm', args: ['install', '--no-frozen-lockfile'] }]
  if (existsSync(path.join(root, 'packages/kit-tools/bin/test-tiers.mjs')))
    cmds.push({
      id: 'tiers',
      cmd: node,
      args: ['packages/kit-tools/bin/test-tiers.mjs', '--write'],
    })
  if (declarations && existsSync(path.join(root, 'packages/kit-tools/bin/provision.ts')))
    cmds.push({
      id: 'declarations',
      cmd: 'pnpm',
      args: [
        '--dir',
        'apps/web',
        'exec',
        'tsx',
        '../../packages/kit-tools/bin/provision.ts',
        'declarations',
      ],
    })
  for (const [id, bin] of [
    ['unit-doors', 'packages/kit-tools/bin/unit-doors.mjs'],
    ['plugin-api-doc', 'packages/kit-tools/bin/plugin-api-doc.mjs'],
  ]) {
    if (existsSync(path.join(root, bin)))
      cmds.push({ id, cmd: node, args: [bin], readsSources: true })
  }
  // A binding changes `Cloudflare.Env`: the generated types follow the tomls.
  if (declarations && bindings && rootScripts(root).types)
    cmds.push({ id: 'types', cmd: 'pnpm', args: ['types'] })
  return cmds
}

/**
 * What `plugin add --no-checks` left out, for every installed plugin package at once: the union of
 * their plans' commands, in a plan's order. Each reads the whole tree, so one run of each does.
 */
export function finishCommands(root, ids) {
  const manifests = ids.map(id =>
    tryJson(path.join(root, packageDirOf(id), PACKAGE_PLUGIN_MANIFEST))
  )
  return commandsFor(
    root,
    { bindings: manifests.flatMap(m => m?.bindings ?? []) },
    { declarations: manifests.some(declaresToml) }
  )
}

/**
 * Whether plugin `id`'s package is copied in but not installed: `pnpm-lock.yaml` has no importer
 * for its folder, which `plugin add --no-checks` leaves until `plugin finish`. False with no lockfile.
 */
export function awaitsFinish(root, id) {
  const lock = path.join(root, 'pnpm-lock.yaml')
  if (!existsSync(lock)) return false
  return !readFileSync(lock, 'utf8').includes(`\n  ${packageDirOf(id)}:\n`)
}

const rootScripts = root => tryJson(path.join(root, 'package.json'))?.scripts ?? {}

/** True when a manifest declares toml material: bindings, crons or vars. */
const declaresToml = m => ['bindings', 'crons', 'vars'].some(k => (m?.[k] ?? []).length > 0)

/**
 * The lines of the plugin barrels that already name plugin `id`, as `<file>:<line>: <text>`: an import
 * from a folder or a package called by the id, or a list entry with the name its line would have. None
 * for a recorded plugin, whose lines are the plugin command's own.
 */
function wiredByHand(root, id, installedIds) {
  if (installedIds.includes(id)) return []
  const out = []
  for (const kind of BARREL_KINDS) {
    const { file, constName } = BARRELS[kind]
    if (!existsSync(path.join(root, file))) continue
    const text = readFileSync(path.join(root, file), 'utf8')
    const lines = text.split('\n')
    const name = barrelExportName(kind, id)
    const entry = constName && tupleEntries(text, constName).includes(name)
    lines.forEach((line, i) => {
      const spec = /^(?:import|export) (?!type\b).*from ['"]([^'"]+)['"]/.exec(line)?.[1]
      const named = spec !== undefined && specifierNames(spec, id)
      const listed = entry && line.startsWith(`export const ${constName} =`)
      if (named || listed) out.push(`${file}:${i + 1}: ${line.trim()}`)
    })
  }
  return out
}

/** Is `spec` a folder of the app called `id` (`./id/ui`, `@/plugins/id`), or a package `plugin-<id>`? */
function specifierNames(spec, id) {
  const parts = spec.replace(/\.[cm]?[jt]sx?$/, '').split('/')
  if (/^@[^/]/.test(spec)) return parts[1] === pluginPackageId(id)
  return parts.find(p => !['.', '..', '@', 'plugins'].includes(p)) === id
}

/** What a person may do when their app's own plugin has the id of the one they asked for. */
const KEEP_BOTH_WAYS = [
  `to have both, give yours another id (its folder, its \`id\`, its lines in the plugin barrels and its record), commit, and run the command again`,
  `to have this one instead, take yours out first (its lines, its folder, its record); its tables and their data stay, and are yours to move or drop`,
]

/**
 * The plan for installing a package plugin. `release` is `readPackageRelease`'s (checked), or, for
 * an app-owned plugin, `{ appOwned: true, id, dir: root, pluginJson, packageJson, files }`.
 *
 * @param {{ root: string, release: any, names: any, format: Function, api?: {
 *   warn: string[], note: string[] }, source: { repo: string|null, subdir: string, version: string|null,
 *   commit: string|null }, today: string, recordsFile?: string, sidecar?: string|null,
 *   installedIds?: string[], ownIds?: string[] }} input  `ownIds`: the installed ones the app wrote.
 */
export function planPackageAdd(input) {
  const { root, release, names, format, today } = input
  const id = release.id
  const plan = newPlan('add', id)
  const appOwned = Boolean(release.appOwned)
  plan.package.appOwned = appOwned
  plan.to = release.manifest?.plugin?.version ?? release.pluginJson?.version ?? null
  if (release.problems?.length > 0)
    return refuse(
      plan,
      'release',
      `the release of ${id} fails the checks below (its files against its own release.json, and what a plugin release may name), so nothing in it is used`,
      release.problems,
      ["report it to the plugin's author. Nothing was written."]
    )
  const pluginJson = release.pluginJson
  const packageJson = release.packageJson
  plan.secrets = declaredSecretsOf(pluginJson)
  const into = packageDirOf(id)
  const pkgId = pluginPackageId(id)
  const packageFiles = appOwned
    ? release.files
    : Object.keys(release.manifest.packages[pkgId].files)
  const unsupported = unsupportedManifestProblems(pluginJson, packageFiles)
  const nameProblem =
    packageNameProblem(packageJson?.name, id) ?? packageNameTaken(root, packageJson?.name, id)
  if (nameProblem) unsupported.push(nameProblem)
  if (unsupported.length > 0)
    return refuse(plan, 'manifest', `${id} declares what this kit cannot install`, unsupported, [
      appOwned
        ? 'Fix it in your package, then run the command again. Nothing has been written.'
        : 'That is a bug in the plugin. Nothing has been written.',
    ])
  if ((input.installedIds ?? []).includes(id) && appOwned)
    return planAppOwnedRewire(plan, { ...input, id, pluginJson, packageJson })
  if ((input.ownIds ?? []).includes(id))
    return refuse(
      plan,
      'installed',
      `this app already has a plugin '${id}', and it is the app's own: a release of another plugin never takes its place`,
      [],
      KEEP_BOTH_WAYS
    )
  const byHand = appOwned ? [] : wiredByHand(root, id, input.installedIds ?? [])
  if (byHand.length > 0)
    return refuse(
      plan,
      'installed',
      `this app already has a plugin '${id}' of its own, wired in by hand and not recorded in .rocketflare.json`,
      byHand,
      KEEP_BOTH_WAYS
    )
  if ((input.installedIds ?? []).includes(id))
    return refuse(
      plan,
      'installed',
      `plugin '${id}' is already installed`,
      [],
      [`pnpm plugin upgrade ${id}   (moves it forward)`]
    )
  for (const w of input.api?.warn ?? []) plan.warnings.push(w)
  for (const n of input.api?.note ?? []) plan.notes.push(n)
  for (const w of pluginDevWarnings(pluginJson.dev)) plan.warnings.push(`${w.field}: ${w.problem}`)

  if (!appOwned) {
    if (existsSync(path.join(root, into)))
      return refuse(
        plan,
        'package-there',
        `${into} already exists in this app`,
        [],
        [
          'it is another copy of this plugin, or the app’s own plugin of the same id: remove or rename it first',
        ]
      )
    for (const file of packageFiles) {
      const entry = readEntry(release.dir, `${into}/${file}`)
      const kind = release.source?.modes?.[`${into}/${file}`] === 'exec' ? 'exec' : 'file'
      put(plan, `${into}/${file}`, { kind, bytes: entry.bytes }, 'package')
    }
    put(
      plan,
      `${into}/${PLUGIN_RELEASE_FILE}`,
      { kind: 'file', bytes: Buffer.from(release.text, 'utf8') },
      'package'
    )
    plan.package.files = packageFiles.length + 1
    plan.packageDependencies = brought(packageJson)
  }

  // The scaffold, rendered into the app; a path the app already holds with other bytes refuses.
  const sources = scaffoldSources(packageFiles, pluginJson)
  const entries = new Map(
    [...sources].map(([app, file]) => [app, readEntry(release.dir, `${into}/${file}`).bytes])
  )
  const rendered = renderScaffold(entries, { names, format, label: 'scaffold' })
  const taken = []
  for (const [rel, bytes] of rendered) {
    const bad = repoPathProblem(rel)
    if (bad) {
      taken.push(`${rel} ${bad}`)
      continue
    }
    const app = readEntry(root, rel)
    const spelled = app ? onDiskPath(root, rel) : null
    if (
      app &&
      (app.kind === 'directory' ||
        (spelled !== null && spelled !== rel) ||
        !sameBytes(app.bytes, bytes))
    ) {
      taken.push(
        app.kind === 'directory'
          ? `${rel} is a folder in the app`
          : spelled !== rel
            ? `${rel}: the app has ${spelled}, which this disk cannot hold apart from it`
            : `${rel}: the app has its own file there`
      )
      continue
    }
    if (app) {
      plan.scaffold.already.push({ path: rel })
      continue
    }
    put(plan, rel, { kind: 'file', bytes }, 'scaffold')
    plan.scaffold.added.push({ path: rel })
    const code = runsCodeEntry(rel, null, bytes.toString('utf8'))
    if (code) plan.runsCode.push({ ...code, change: 'added', scaffold: 'added', diff: null })
  }
  if (!appOwned) taken.push(...appFolderTaken(root, id, rendered.keys(), taken))
  if (taken.length > 0)
    return refuse(
      plan,
      'path-taken',
      `${id}'s scaffold lands where this app already has other files, and an install never overwrites one`,
      taken,
      ['move or delete each file named (git keeps it), commit, and run the command again']
    )
  for (const file of appOwned ? [] : packageFiles) {
    const code = runsCodeEntry(
      `${into}/${file}`,
      null,
      readEntry(release.dir, `${into}/${file}`).bytes.toString('utf8')
    )
    if (code) plan.runsCode.push({ ...code, change: 'added', scaffold: 'package', diff: null })
  }

  // Host files where the app has none; the Claude Code hooks merged into the settings file.
  seedHostFiles(plan, {
    root,
    dir: release.dir,
    into,
    files: packageFiles,
    pluginJson,
    names,
    format,
  })
  claudeHookEdit(plan, root, id, pluginClaudeHooks(pluginJson), [...(input.installedIds ?? []), id])
  if (plan.status === 'refused') return plan

  // Barrels, dependencies, records.
  const view = packageBarrelView(pluginJson, packageJson)
  const appPaths = [...rendered.keys()]
  const edits = wiringEdits(root, id, {
    add: view,
    appPaths,
    scaffoldDependencies: pluginJson?.dependencies ?? {},
  })
  const texts = new Map()
  for (const e of edits) {
    texts.set(e.path, e.text)
    if (e.kind === 'barrel') plan.barrels.push({ path: e.path, lines: e.lines, removed: [] })
    else plan.dependencies.push({ path: e.path, dependency: e.dependency, add: true })
  }
  const kinds = packageBarrelKinds(view)
  const surface = packageSurface({
    id,
    pluginJson,
    packageName: packageJson?.name ?? null,
    appPaths,
    kinds,
    source: input.source,
    today,
    appOwned,
  })
  plan.surface = surface
  const records = new Map()
  const recordsFile = input.recordsFile ?? KIT_MANIFEST
  const recordText = recordsText(root, recordsFile, id, surface)
  if (recordsFile === input.sidecar) records.set(recordsFile, Buffer.from(recordText, 'utf8'))
  else texts.set(recordsFile, recordText)
  plan.records.push({ path: recordsFile, what: `surface '${id}'` })
  plan.tables = pluginJson.schema?.tables ?? []
  plan.roles = rolesToRegister(root, pluginJson, packageJson)
  plan.declarations = declarationsOf(pluginJson)
  finishWrites(plan, { root, format, texts, records, sidecar: input.sidecar ?? null })
  if (plan.status === 'refused') return plan
  plan.commands = commandsFor(root, pluginJson, { declarations: declaresToml(pluginJson) })
  plan.runsCode.sort((a, b) => byteOrder(a.path, b.path))
  return plan
}

/**
 * `plugin add` of the app's own package when it is already installed: its barrel lines re-written
 * from its manifest as it is now (`barrelTarget`), so a package that gained (or dropped) a scaffold
 * assembly file is wired to it. Nothing else is written — no scaffold, hooks or
 * dependencies — and a line already right is left alone. A barrel whose bytes are not what the
 * barrel writer would write (`normaliseBarrel`: a stray blank line, lines out of order) is
 * re-written as the writer's, and a note says what moved. A skill declared since is laid in as `add`
 * would have, and recorded; a skill file the app has is never written over. A released plugin never comes here: it
 * moves by `plugin upgrade`. Each assembly file must be in the app (the scaffold's copy), or the
 * line would import nothing.
 */
function planAppOwnedRewire(plan, input) {
  const { root, id, release, pluginJson, packageJson, names, format } = input
  plan.command = 'rewire'
  const view = packageBarrelView(pluginJson, packageJson)
  const missing = assemblyOf(view)
    .map(([, file]) => file)
    .filter(file => !existsSync(path.join(root, file)))
  if (missing.length > 0)
    return refuse(
      plan,
      'assembly-missing',
      `${id}'s manifest names scaffold assembly files this app does not have, so a barrel line would import nothing`,
      missing,
      ['create each file (the package keeps a copy under scaffold/), then run the command again']
    )
  // The line as wired before: by the package's own subpaths (no assembly) or by an assembly file.
  const unassembled = { ...view, scaffold: { ...(view.scaffold ?? {}), assembly: {} } }
  const kinds = packageBarrelKinds(view)
  const texts = new Map()
  for (const kind of BARREL_KINDS) {
    const file = BARRELS[kind].file
    if (!existsSync(path.join(root, file))) continue
    const before = readFileSync(path.join(root, file), 'utf8')
    let rewired = before
    if (!(kinds.includes(kind) && hasBarrelLine(before, kind, id, view))) {
      for (const was of [unassembled, view])
        if (hasBarrelLine(rewired, kind, id, was))
          rewired = removeBarrelLine(rewired, kind, id, was)
      if (kinds.includes(kind)) rewired = addBarrelLine(rewired, kind, id, view)
    }
    // Then the bytes the writer would have written: a barrel laid out otherwise (a blank line after
    // the header, lines out of order, which a planted line re-pointed and then formatted leaves)
    // is re-written, and the plan says what moved.
    const text = normaliseBarrel(rewired, kind)
    if (text === before) continue
    texts.set(file, text)
    const layout = barrelLayoutChange(rewired, text)
    if (layout) plan.notes.push(`${file}: re-written as the barrel writer writes it (${layout})`)
    plan.barrels.push({
      path: file,
      lines: rewired !== before && kinds.includes(kind) ? barrelLines(kind, id, view) : [],
      removed: [unassembled, view]
        .flatMap(was => barrelLines(kind, id, was))
        .filter(l => before.includes(l) && !text.includes(l)),
    })
  }
  const records = new Map()
  const skills = [...scaffoldSources(release.files, pluginJson)].filter(([app]) =>
    app.startsWith(SKILLS_ROOT)
  )
  const lacking = skills.filter(([app]) => !readEntry(root, app))
  if (lacking.length > 0) {
    const from = file => readEntry(release.dir, `${packageDirOf(id)}/${file}`).bytes
    const entries = new Map(lacking.map(([app, file]) => [app, from(file)]))
    for (const [rel, bytes] of renderScaffold(entries, { names, format, label: 'skills' })) {
      put(plan, rel, { kind: 'file', bytes }, 'scaffold')
      plan.scaffold.added.push({ path: rel })
    }
    const recordsFile = input.recordsFile ?? KIT_MANIFEST
    const surface = tryJson(path.join(root, recordsFile))?.surfaces?.find(s => s.id === id)
    const roots = pluginSkillDirs(pluginJson).map(dir => `${skillTarget(dir)}**`)
    const paths = [...new Set([...(surface?.paths ?? []), ...roots])]
    if (surface) {
      texts.set(recordsFile, recordsText(root, recordsFile, id, { ...surface, paths }))
      plan.records.push({ path: recordsFile, what: `surface '${id}'` })
    }
  }
  if (texts.size === 0 && plan.writes.length === 0)
    plan.notes.push(`${id} is wired as its manifest says: nothing to write`)
  finishWrites(plan, { root, format, texts, records, sidecar: null })
  return plan
}

/** What re-laying a barrel changed, in words (`n blank lines removed`, `lines re-ordered`), or ''. */
function barrelLayoutChange(from, to) {
  const blanks = text => text.split('\n').filter(l => l.trim() === '').length
  const lines = text =>
    text
      .split('\n')
      .filter(l => l.trim() !== '')
      .join('\n')
  const what = []
  const removed = blanks(from) - blanks(to)
  if (removed > 0) what.push(`${removed} blank line${removed === 1 ? '' : 's'} removed`)
  if (removed < 0) what.push(`${-removed} blank line${removed === -1 ? '' : 's'} added`)
  if (lines(from) !== lines(to)) what.push('lines re-ordered')
  return what.join(', ')
}

/** One line per toml declaration a manifest makes. */
function declarationsOf(m) {
  return [
    ...(m?.bindings ?? []).map(b => `binding ${b.binding ?? b.name ?? '?'} (${b.type ?? '?'})`),
    ...(m?.crons ?? []).map(
      c => `cron "${typeof c === 'string' ? c : (c.schedule ?? c.cron ?? '?')}"`
    ),
    ...(m?.vars ?? []).map(v => `var ${typeof v === 'string' ? v : (v.name ?? v.key ?? '?')}`),
  ]
}

function appRolesSource(root) {
  const file = path.join(root, APP_ROLES_FILE)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

/** What `add` and `upgrade` print for the roles a plugin offers and the app has yet to register. */
function rolesToRegister(root, pluginJson, packageJson) {
  const offered = unregisteredRoles(pluginJson.id, pluginJson.roles, appRolesSource(root))
  if (offered.length === 0) return null
  const lines = roleRegistrationLines(pluginJson.id, `${packageJson.name}/contracts`)
  return { offered, file: APP_ROLES_FILE, lines }
}

/** The text of the package's `./contracts` entry and what sits under `src/contracts/`. */
function contractsSource(dir) {
  const under = path.join(dir, 'src/contracts')
  const files = existsSync(under)
    ? readdirSync(under, { recursive: true })
        .filter(f => /\.ts$/.test(String(f)))
        .map(f => path.join(under, String(f)))
    : []
  return [path.join(dir, 'src/contracts.ts'), ...files]
    .filter(f => existsSync(f))
    .map(f => readFileSync(f, 'utf8'))
    .join('\n')
}

/**
 * The installed package as the base of an upgrade or the subject of a removal: its release
 * manifest (`kit:verify` checks the package against it). `{ manifest, text, pluginJson,
 * packageJson } | { error }`.
 */
export function installedPackage(root, id) {
  const pkgId = pluginPackageId(id)
  const read = readPluginReleaseManifest(root, pkgId)
  if ('error' in read) return { error: read.message }
  return {
    ...read,
    pluginJson: tryJson(path.join(root, packageDirOf(id), PACKAGE_PLUGIN_MANIFEST)) ?? {},
    packageJson: tryJson(path.join(root, packageDirOf(id), 'package.json')) ?? {},
  }
}

/**
 * The plan for taking an installed package plugin to `target` (`readPackageRelease`'s).
 *
 * @param {{ root: string, id: string, installed: any, target: any, base?: any, names: any,
 *   format: Function, api?: { warn: string[], note: string[] }, verify: any,
 *   kitManifest: any, today: string, source: { repo: string|null, commit: string|null },
 *   recordsFile?: string, rehearsal?: string|null, scratch?: string }} input
 *   `base` is the installed release fetched again (the merge's base); without it, a file the app
 *   changed is kept unmerged (`conflict-kept`). `verify` is no longer read: an app's edits to the
 *   package are merged.
 */
export function planPackageUpgrade(input) {
  const { root, id, installed, target, names, format } = input
  const plan = newPlan('upgrade', id)
  const pkgId = pluginPackageId(id)
  const into = packageDirOf(id)
  plan.from = installed.manifest?.plugin?.version ?? null
  plan.to = target.manifest?.plugin?.version ?? null
  if (target.problems?.length > 0)
    return refuse(
      plan,
      'release',
      `release ${plan.to ?? '?'} of ${id} fails the checks below (its files against its own release.json, and what a plugin release may name), so nothing in it is used`,
      target.problems
    )
  const unsupported = unsupportedManifestProblems(
    target.pluginJson,
    Object.keys(target.manifest.packages[pkgId].files)
  )
  if (unsupported.length > 0)
    return refuse(
      plan,
      'manifest',
      `${id} ${plan.to} declares what this kit cannot install`,
      unsupported
    )
  if (plan.from && plan.to && compareVersions(plan.to, plan.from) < 0)
    return refuse(
      plan,
      'older',
      `${plan.to} is older than the installed ${plan.from}`,
      [],
      [
        'a plugin is not moved back by upgrade: `pnpm plugin remove` it and add the release you want',
      ]
    )
  if (target.packageJson?.name !== installed.packageJson?.name)
    return refuse(
      plan,
      'renamed',
      `release ${plan.to} names its package ${target.packageJson?.name}, not ${installed.packageJson?.name}`,
      [],
      [
        'remove the plugin and add the release: a package that changes its name is a different package',
      ]
    )
  const baseFiles = installed.manifest.packages[pkgId].files
  const targetFiles = target.manifest.packages[pkgId].files
  const changed = Object.keys(targetFiles).filter(f => baseFiles[f] !== targetFiles[f])
  const gone = Object.keys(baseFiles).filter(f => !(f in targetFiles))
  for (const w of input.api?.warn ?? []) plan.warnings.push(w)
  for (const n of input.api?.note ?? []) plan.notes.push(n)
  for (const w of pluginDevWarnings(target.pluginJson?.dev)) {
    plan.warnings.push(`${w.field}: ${w.problem}`)
  }

  // The package: merged file by file (an app's edit is never written over without a merge).
  const targetEntry = file => ({
    kind: target.source?.modes?.[`${into}/${file}`] === 'exec' ? 'exec' : 'file',
    bytes: readEntry(target.dir, `${into}/${file}`).bytes,
  })
  const prefix = `${into}/`
  // The installed release fetched again, when it is the one installed here: the merge's base.
  const baseUsable = Boolean(
    input.base &&
      !(input.base.problems?.length > 0) &&
      input.base.manifest &&
      input.base.manifest.plugin?.version === installed.manifest?.plugin?.version
  )
  const scratch = input.scratch ?? path.join(tmpdir(), `rf-plugin-merge-${process.pid}`)
  const decided = decidePackageFiles({
    prefix,
    files: [...Object.keys(baseFiles), ...Object.keys(targetFiles)],
    base: {
      version: plan.from,
      hash: f => baseFiles[f] ?? null,
      read: f => {
        if (!(f in baseFiles)) return null
        if (baseUsable) {
          const e = readEntry(input.base.dir, `${into}/${f}`)
          if (e) return { kind: e.kind, bytes: e.bytes }
        }
        // No base release to read: the app's own file stands in when it hashes as installed.
        const mine = readEntry(root, `${into}/${f}`)
        if (mine && mine.kind !== 'directory' && hashBytes(mine.bytes) === baseFiles[f])
          return { kind: mine.kind, bytes: mine.bytes }
        return { unknown: true }
      },
    },
    target: {
      version: plan.to,
      hash: f => targetFiles[f] ?? null,
      read: f => (f in targetFiles ? targetEntry(f) : null),
    },
    app: f => readEntry(root, `${into}/${f}`),
    scratch,
  })
  for (const w of decided.writes) put(plan, w.path, w.entry, 'package')
  for (const rel of decided.deletes) put(plan, rel, { kind: 'delete' }, 'package')
  plan.diffs.push(...decided.diffs)
  plan.package.merged = decided.merged
  plan.package.conflicts = decided.conflicts
  plan.package.kept = [
    ...decided.keptRemovedByKit.map(f => ({
      ...f,
      why: 'removed by the release, changed by the app',
    })),
    ...decided.deletedByApp.map(f => ({ ...f, why: 'deleted by the app' })),
    ...decided.appFileThere.map(f => ({
      ...f,
      why: 'new in the release, and the app has its own file there',
    })),
  ]
  for (const n of decided.notes) plan.warnings.push(`${n.path}: ${n.note}`)
  put(
    plan,
    `${into}/${PLUGIN_RELEASE_FILE}`,
    { kind: 'file', bytes: Buffer.from(target.text, 'utf8') },
    'package'
  )
  plan.package.changed = changed.length
  plan.package.removed = gone.length
  plan.packageDependencies = brought(target.packageJson, installed.packageJson)
  for (const file of changed) {
    const before = readEntry(root, `${into}/${file}`)
    const code = runsCodeEntry(
      `${into}/${file}`,
      before ? before.bytes.toString('utf8') : null,
      targetEntry(file).bytes.toString('utf8')
    )
    if (code)
      plan.runsCode.push({
        ...code,
        change: baseFiles[file] ? 'replaced' : 'added',
        scaffold: 'package',
        diff: null,
      })
  }
  // The scaffold, by the kit's rule: a file is as born when it is the base release's, rendered.
  const baseDir = baseUsable ? input.base.dir : root
  const baseSources = scaffoldSources(Object.keys(baseFiles), installed.pluginJson)
  const targetSources = scaffoldSources(Object.keys(targetFiles), target.pluginJson)
  const changedPaths = [...new Set([...baseSources.keys(), ...targetSources.keys()])].filter(
    rel => {
      const b = baseSources.get(rel)
      const t = targetSources.get(rel)
      return !(b && t && baseFiles[b] === targetFiles[t])
    }
  )
  const needBase = new Map()
  const needTarget = new Map()
  for (const rel of changedPaths) {
    if (baseSources.has(rel))
      needBase.set(rel, readEntry(baseDir, `${into}/${baseSources.get(rel)}`).bytes)
    if (targetSources.has(rel))
      needTarget.set(rel, readEntry(target.dir, `${into}/${targetSources.get(rel)}`).bytes)
  }
  // A release that first brings an app of its own needs the folder free, as an install does.
  if (![...baseSources.keys()].some(p => p.startsWith(pluginAppFolder(id)))) {
    const taken = appFolderTaken(root, id, targetSources.keys())
    if (taken.length > 0)
      return refuse(
        plan,
        'path-taken',
        `${id} now brings an app of its own at ${pluginAppFolder(id)}, where this app has other files`,
        taken,
        ['move that folder to another name, commit, and run the command again']
      )
  }
  const renderedBase = renderScaffold(needBase, { names, format, label: 'base' })
  const renderedTarget = renderScaffold(needTarget, { names, format, label: 'target' })
  for (const rel of changedPaths.sort(byteOrder)) {
    const before = renderedBase.get(rel) ?? null
    const after = renderedTarget.get(rel) ?? null
    const app = readEntry(root, rel)
    const spelled = app ? onDiskPath(root, rel) : null
    // As born: the base release's file, rendered into the app's names.
    const untouched =
      app &&
      app.kind !== 'directory' &&
      spelled === rel &&
      before !== null &&
      sameBytes(app.bytes, before)
    const diffPath = `diffs/scaffold/${rel}.diff`
    const diff = (at = diffPath) => {
      plan.diffs.push({
        path: at,
        text: createFilePatch(rel, before ? latin1(before) : null, after ? latin1(after) : null),
      })
      return at
    }
    // What runs now and after: the release's file before and after, or (merged) the app's file
    // and the merge.
    const code = (change, at = diffPath, now = before, next = after) => {
      const c = runsCodeEntry(rel, now?.toString('utf8') ?? null, next?.toString('utf8') ?? null)
      if (c)
        plan.runsCode.push({
          ...c,
          change,
          scaffold: change,
          diff: change === 'leftAlone' || change === 'merged' ? at : null,
        })
    }
    if (!before) {
      if (app && app.kind !== 'directory' && spelled === rel && sameBytes(app.bytes, after)) {
        plan.scaffold.already.push({ path: rel })
        continue
      }
      if (app) {
        const keep = `diffs/scaffold/${rel}.new`
        plan.diffs.push({ path: keep, bytes: after })
        plan.scaffold.appFileThere.push({ path: rel, release: keep })
        code('leftAlone')
        continue
      }
      put(plan, rel, { kind: 'file', bytes: after }, 'scaffold')
      plan.scaffold.added.push({ path: rel })
      code('added')
      continue
    }
    if (!after) {
      // The release no longer ships it: the app's from now on, named, never deleted.
      if (app) plan.scaffold.droppedByRelease.push({ path: rel, untouched: Boolean(untouched) })
      continue
    }
    if (!app) {
      plan.scaffold.deletedByApp.push({ path: rel, diff: diff() })
      continue
    }
    if (!untouched) {
      // The app changed it: the release's change merged into the app's file, or offered beside it
      // (never written with markers). The base is the installed release's file rendered; read
      // from the app's own package copy, it serves only while it hashes as installed.
      const suggest = (why, conflict = null) => {
        const entry = { path: rel, base: plan.from, diff: diff(`suggestions/${rel}.diff`), why }
        if (conflict) {
          entry.conflict = `suggestions/${rel}.conflict`
          plan.diffs.push({ path: entry.conflict, bytes: conflict })
        }
        plan.scaffold.suggestions.push(entry)
        code('leftAlone', entry.diff)
      }
      if (app.kind === 'directory' || app.kind === 'symlink') {
        suggest(`a ${app.kind === 'symlink' ? 'symbolic link' : 'folder'} in the app: not merged`)
        continue
      }
      if (spelled !== rel) {
        suggest(`spelled ${spelled} on this disk: not merged`)
        continue
      }
      if (!baseUsable && hashBytes(needBase.get(rel)) !== baseFiles[baseSources.get(rel)]) {
        suggest(
          `the installed release's copy under ${into}/scaffold/ was changed and its release could not be fetched again: no base to merge from`
        )
        continue
      }
      const r = mergeOrKeep(rel, {
        dir: path.join(scratch, 'scaffold', rel),
        base: before,
        ours: app.bytes,
        theirs: after,
        labels: ['this app', `release ${plan.from}`, `release ${plan.to}`],
      })
      // The app's file holds the release's change already: nothing to carry over.
      if (r.state === 'same') continue
      if (r.state === 'kept') {
        suggest(r.why, r.conflict)
        continue
      }
      put(plan, rel, { kind: app.kind, bytes: r.bytes }, 'scaffold')
      plan.scaffold.merged.push({
        path: rel,
        base: plan.from,
        diff: diff(),
        ...(r.lineCountOnly ? { lineCountOnly: r.lineCountOnly } : {}),
      })
      code('merged', diffPath, app.bytes, r.bytes)
      continue
    }
    if (sameBytes(app.bytes, after)) continue
    put(plan, rel, { kind: 'file', bytes: after }, 'scaffold')
    plan.scaffold.replaced.push({ path: rel })
    code('replaced')
  }

  // Host files: only an entry the release adds is seeded (the rest are the developer's). The
  // hooks are replaced by the release's.
  const installedHostPaths = pluginHostFiles(installed.pluginJson).map(e => e.path)
  const addedHostEntries = pluginHostFiles(target.pluginJson).filter(
    e => !installedHostPaths.includes(e.path)
  )
  seedHostFiles(plan, {
    root,
    dir: target.dir,
    into,
    files: Object.keys(targetFiles),
    pluginJson: target.pluginJson,
    names,
    format,
    only: rel => addedHostEntries.some(e => rel === e.path || rel.startsWith(`${e.path}/`)),
  })
  claudeHookEdit(plan, root, id, pluginClaudeHooks(target.pluginJson), [
    ...(input.installedIds ?? []),
    id,
  ])
  if (plan.status === 'refused') return plan

  // Barrels and dependencies: the old lines out, the release's in (an assembly may come or go).
  const oldView = packageBarrelView(installed.pluginJson, installed.packageJson)
  const newView = packageBarrelView(target.pluginJson, target.packageJson)
  // The plugin's scaffold paths in the app: every one the release lays in.
  const appPaths = [...targetSources.keys()].sort(byteOrder)
  const texts = new Map()
  for (const e of wiringEdits(root, id, {
    add: newView,
    remove: oldView,
    appPaths,
    scaffoldDependencies: target.pluginJson?.dependencies ?? {},
  })) {
    texts.set(e.path, e.text)
    if (e.kind === 'barrel') plan.barrels.push({ path: e.path, lines: e.lines, removed: e.removed })
    else plan.dependencies.push({ path: e.path, dependency: e.dependency, add: e.add })
  }
  // Records: the surface moves on.
  const recordsFile = input.recordsFile ?? KIT_MANIFEST
  const raw = readJsonFile(path.join(root, recordsFile))
  const surface = (raw.surfaces ?? []).find(s => s.id === id) ?? {}
  const { hostFiles: _hostFiles, ...rest } = surface
  const next = {
    ...rest,
    ...hostFilesRecord(target.pluginJson),
    label: target.pluginJson.label ?? surface.label ?? id,
    paths: surfacePaths(id, appPaths),
    registries: packageBarrelKinds(newView).map(k => BARRELS[k].file),
    source: {
      ...(surface.source ?? {}),
      version: plan.to,
      commit: input.source.commit ?? surface.source?.commit ?? null,
    },
    kit: kitRangeOf(target.pluginJson),
    requires: {
      surfaces: target.pluginJson.requires?.surfaces ?? [],
      plugins: target.pluginJson.requires?.plugins ?? [],
    },
    history: [
      ...(surface.history ?? []),
      {
        from: surface.source?.commit ?? plan.from,
        to: input.source.commit ?? plan.to,
        at: input.today,
        ...(input.rehearsal ? { rehearsal: input.rehearsal } : {}),
      },
    ],
  }
  texts.set(recordsFile, recordsText(root, recordsFile, id, next))
  plan.records.push({ path: recordsFile, what: `surface '${id}'` })
  const records = new Map()
  plan.tables = target.pluginJson.schema?.tables ?? []
  plan.roles = rolesToRegister(root, target.pluginJson, target.packageJson)
  plan.declarations = declarationsOf(target.pluginJson)
  finishWrites(plan, { root, format, texts, records, sidecar: null })
  if (plan.status === 'refused') return plan
  plan.commands = commandsFor(root, target.pluginJson, {
    declarations: declaresToml(target.pluginJson),
  })
  plan.runsCode.sort((a, b) => byteOrder(a.path, b.path))
  return plan
}

/**
 * The app's own files in `apps/<id>/` when a release is about to bring an app of its own there
 * (`paths`, what it lays), one line each, the ones `known` already names left out. Two apps never
 * share the folder: from then on the plugin owns it, and `plugin remove` takes it whole.
 */
function appFolderTaken(root, id, paths, known = []) {
  const folder = pluginAppFolder(id)
  const laid = new Set([...paths].filter(p => p.startsWith(folder)))
  if (laid.size === 0) return []
  return trackedUnder(root, folder.slice(0, -1))
    .filter(f => !laid.has(f) && !known.some(k => k.startsWith(`${f}:`)))
    .map(f => `${f}: the app has its own ${folder} folder`)
}

/** Every file of the folder `rel` git tracks or would track. */
function trackedUnder(root, rel) {
  const r = spawnSync(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      `${rel}/`,
    ],
    { cwd: root, encoding: 'utf8' }
  )
  return (r.stdout ?? '')
    .split('\0')
    .filter(Boolean)
    .filter(f => {
      try {
        lstatSync(path.join(root, f))
        return true
      } catch {
        return false
      }
    })
    .sort(byteOrder)
}

/**
 * The files under the folder `rel` git ignores, its install links (`node_modules`) left out: what
 * deleting the folder deletes beyond what git can bring back.
 */
function ignoredUnder(root, rel) {
  const r = spawnSync(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'ls-files',
      '-z',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--',
      `${rel}/`,
    ],
    { cwd: root, encoding: 'utf8' }
  )
  return (r.stdout ?? '')
    .split('\0')
    .filter(f => f !== '' && !f.split('/').includes('node_modules'))
    .sort(byteOrder)
}

/**
 * The plan for removing a package plugin: its package (unless the app owns it), each scaffold file
 * still at its born hash (a changed one is listed and kept), its barrel lines, its workspace
 * dependency and its surface. Tables, toml bindings and live resources are named,
 * never touched. The app's edits to an installed package go with it (git still has them).
 *
 * @param {{ root: string, id: string, surface: any, names?: any, format: Function, force?: boolean,
 *   kitManifest: any, recordsFile?: string, sidecar?: string|null }} input
 */
export function planPackageRemove(input) {
  const { root, id, surface, format } = input
  const plan = newPlan('remove', id)
  const into = packageDirOf(id)
  const appOwned = Boolean(surface.appOwned)
  plan.package.appOwned = appOwned
  const pluginJson = tryJson(path.join(root, into, PACKAGE_PLUGIN_MANIFEST)) ?? { id }
  const packageJson = tryJson(path.join(root, into, 'package.json')) ?? {}
  plan.from = surface.source?.version ?? pluginJson.version ?? null
  // The app's own plugin: its package and scaffold are its code, deleted only when acknowledged.
  if (appOwned && !input.force)
    return refuse(
      plan,
      'app-owned',
      `${into} is the app's own plugin: removing it deletes its package and the files in its folders`,
      [],
      [
        `pnpm plugin remove ${id} --apply --force-app-owned   (git still has them)`,
        'or unwire it by hand (its barrel lines and its surface) and keep the folders under another id',
      ]
    )
  const texts = new Map()
  for (const file of trackedUnder(root, into)) put(plan, file, { kind: 'delete' }, 'package')
  plan.package.files = plan.writes.length
  // The folder goes whole at the end (its install links are not git's): every other file git
  // ignores in it is named here, since the undo cannot bring it back.
  plan.package.ignored = ignoredUnder(root, into)
  // Scaffold files as born go. A file the app changed or added in the plugin's own folders cannot
  // stay behind (a plugin folder with no surface fails the app's own checks), so it is deleted
  // only when acknowledged; one elsewhere (a skill) is the app's and stays.
  // `apps/<id>/` is the plugin's only when it brought it: an app may have a folder of that name.
  const appFolder = pluginAppFolder(id)
  const broughtApp = (surface.paths ?? []).includes(`${appFolder}**`)
  const roots = SCAFFOLD_ROOTS(id).filter(r => r !== appFolder || broughtApp)
  const inRoots = rel => roots.some(r => rel.startsWith(r))
  // A plugin's scaffold as born (the kit's vendored example's too) is its package's own
  // `scaffold/` copy rendered into the app's names, as it was laid in: a file still equal to it is
  // the package's, not the app's.
  const born = appOwned
    ? {}
    : packageScaffoldBorn(root, into, pluginJson, { names: input.names ?? null, format })
  const appFiles = []
  const candidates = new Set([
    ...Object.keys(born),
    ...roots.flatMap(r => trackedUnder(root, r.slice(0, -1))),
  ])
  for (const rel of [...candidates].sort(byteOrder)) {
    const app = readEntry(root, rel)
    if (!app || app.kind === 'directory') continue
    if (born[rel] && scaffoldHash(rel, app.bytes) === born[rel]) {
      put(plan, rel, { kind: 'delete' }, 'scaffold')
      plan.scaffold.removed.push({ path: rel })
    } else if (inRoots(rel)) appFiles.push(rel)
    else plan.scaffold.kept.push({ path: rel })
  }
  if (appFiles.length > 0 && !input.force)
    return refuse(
      plan,
      'app-files',
      "the plugin's folders hold files the app changed or added, and a plugin folder cannot outlive its plugin",
      appFiles,
      [
        'move what you want to keep out of those folders (into a domain of your own), commit, and run it again',
        `or pnpm plugin remove ${id} --apply --force-app-owned   (delete them too; git still has them)`,
      ]
    )
  for (const rel of appFiles) {
    put(plan, rel, { kind: 'delete' }, 'scaffold')
    plan.scaffold.forced.push({ path: rel })
  }

  // What git ignores there (a native build, a signing key) no undo brings back: named, never deleted.
  if (broughtApp) {
    const left = ignoredUnder(root, appFolder.slice(0, -1))
    if (left.length > 0)
      plan.notes.push(
        `${appFolder} keeps ${left.length} file${left.length === 1 ? '' : 's'} git ignores (builds, perhaps signing keys): look, then delete the folder by hand`
      )
  }

  // Its Claude Code hooks come out; its host files are the developer's and stay, named.
  claudeHookEdit(plan, root, id, [], [...(input.installedIds ?? []), id])
  if (plan.status === 'refused') return plan
  for (const e of pluginHostFiles(pluginJson)) {
    if (readEntry(root, e.path)) plan.hostFiles.push({ path: e.path, state: 'left' })
  }

  const view = packageBarrelView(pluginJson, packageJson)
  for (const e of wiringEdits(root, id, { remove: view })) {
    texts.set(e.path, e.text)
    if (e.kind === 'barrel') plan.barrels.push({ path: e.path, lines: [], removed: e.removed })
    else plan.dependencies.push({ path: e.path, dependency: e.dependency, add: false })
  }
  const recordsFile = input.recordsFile ?? KIT_MANIFEST
  const sidecar = input.sidecar ?? null
  const holds = file => (tryJson(path.join(root, file))?.surfaces ?? []).some(s => s?.id === id)
  const recordText = recordsText(root, recordsFile, id, null)
  const records = new Map()
  // The surface goes from every record that holds it: the committed manifest and the sidecar a
  // `--local` install (or a conversion of one) wrote, so no record outlives the plugin.
  const inSidecar = sidecar !== null && sidecar !== recordsFile && holds(sidecar)
  if (!inSidecar || holds(recordsFile)) {
    if (recordsFile === sidecar) records.set(recordsFile, Buffer.from(recordText, 'utf8'))
    else texts.set(recordsFile, recordText)
    if (holds(recordsFile) || !inSidecar)
      plan.records.push({ path: recordsFile, what: `surface '${id}' dropped` })
  }
  if (inSidecar) {
    records.set(sidecar, Buffer.from(recordsText(root, sidecar, id, null), 'utf8'))
    plan.records.push({ path: sidecar, what: `surface '${id}' dropped` })
  }
  plan.tables = pluginJson.schema?.tables ?? []
  const offered = Array.isArray(pluginJson.roles) ? pluginJson.roles : []
  if (offered.length > 0 && unregisteredRoles(id, offered, appRolesSource(root)).length === 0)
    plan.warnings.push(
      `${APP_ROLES_FILE} registers its roles (${offered.join(', ')}): end those people's memberships first, then take them out of APP_ROLES. A membership whose role the app no longer declares reaches nothing in the app until an owner or an admin gives the person another role`
    )
  plan.declarations = declarationsOf(pluginJson)
  finishWrites(plan, { root, format, texts, records, sidecar: input.sidecar ?? null })
  if (plan.status === 'refused') return plan
  plan.commands = commandsFor(root, pluginJson, { declarations: false }).filter(
    c => c.id !== 'declarations'
  )
  return plan
}

/**
 * The scaffold a package carries, by app path, hashed as `plugin add` lays it down: each
 * `scaffold/` file (and each declared skill's) of the package at `into`, read from the disk and,
 * given a `format`, rendered into the app's `names` (`renderScaffold`).
 */
function packageScaffoldBorn(root, into, pluginJson, { names = null, format = null } = {}) {
  const files = trackedUnder(root, into).map(f => f.slice(into.length + 1))
  const entries = new Map()
  for (const [app, file] of scaffoldSources(files, pluginJson)) {
    const entry = readEntry(root, `${into}/${file}`)
    if (entry && entry.kind !== 'directory') entries.set(app, entry.bytes)
  }
  const rendered = format ? renderScaffold(entries, { names, format, label: 'scaffold' }) : entries
  const out = {}
  for (const [app, bytes] of rendered) out[app] = scaffoldHash(app, bytes)
  return out
}

// ------------------------------------------------------------------ text

/**
 * The plan as lines a person reads before `--apply`. `copyOnly` is `--no-checks`: the commands wait
 * for one `plugin finish`.
 */
export function renderPackagePlan(
  plan,
  { label = 'this app', source = null, copyOnly = false } = {}
) {
  const verb = { add: 'Add', upgrade: 'Upgrade', remove: 'Remove', rewire: 'Rewire' }[plan.command]
  const lines = []
  const version =
    plan.command === 'upgrade' ? `${plan.from} → ${plan.to}` : (plan.to ?? plan.from ?? '?')
  lines.push(
    `${verb} plugin ${plan.id} ${version} (a package${plan.package.appOwned ? ', the app’s own' : ''}) in ${label}`
  )
  if (source) lines.push(`  from ${source}`)
  if (plan.status === 'refused') {
    lines.push('')
    for (const r of plan.refusals) {
      lines.push(`refused: ${r.reason}`)
      for (const d of r.details) lines.push(`  ${d}`)
      for (const w of r.ways) lines.push(`  way out: ${w}`)
    }
    lines.push('', 'Nothing written.')
    return lines
  }
  if (plan.command !== 'remove' && !plan.package.appOwned) {
    lines.push(`  verified: every file hashes as its release.json lists. ${UNSIGNED}`)
    lines.push(`  ${TRUST}`)
  }
  const s = plan.scaffold
  const section = (title, items) => {
    if (items.length === 0) return
    lines.push('', title, ...items.map(i => `  ${i}`))
  }
  if (plan.command === 'add' && !plan.package.appOwned)
    section(
      'Package (byte for byte, never translated; kit:verify lists a file the app later edits)',
      [`${packageDirOf(plan.id)}/  ${plan.package.files} file(s)`]
    )
  if (plan.command === 'upgrade') {
    const p = plan.package
    section('Package', [
      `${packageDirOf(plan.id)}/  ${p.changed} file(s) changed, ${p.removed} removed`,
      ...(p.merged ?? []).map(m => `${m.path}  merged with your edits`),
      ...(p.kept ?? []).map(k => `${k.path}  kept as yours (${k.why})`),
    ])
    // Conflicts first among what is left: resolved now, as in a git merge; nothing records them.
    section(
      'Conflicts (resolve before the gate)',
      (p.conflicts ?? []).map(c =>
        c.kind === 'conflict'
          ? `${c.path}  ${c.why}; written with its conflict markers (merged from ${c.base}), the release's diff in ${c.diff}. \`kit:verify\` fails until they are resolved`
          : `${c.path}  ${c.why}; your file kept (merged from ${c.base}), the release's diff in ${c.diff}${c.conflict ? `, the merge in ${c.conflict}` : ''}${c.kit ? `, its file in ${c.kit}` : ''}. Not offered again after this upgrade: take what you want of it now`
      )
    )
  }
  if (plan.command === 'remove')
    section('Deletes', [
      `${packageDirOf(plan.id)}/  ${plan.package.files} file(s)`,
      ...(plan.package.ignored ?? []).map(
        f => `${f}  (ignored by git: deleted with the folder, and the undo cannot bring it back)`
      ),
      ...s.removed.map(f => `${f.path}  (scaffold, as born)`),
    ])
  section(
    'Scaffold added (the app’s from now on)',
    s.added.map(f => f.path)
  )
  section(
    'Scaffold already there, the same bytes',
    s.already.map(f => f.path)
  )
  section(
    'Scaffold replaced (untouched since it was laid out)',
    s.replaced.map(f => f.path)
  )
  section(
    'Scaffold you changed, merged with the release’s change (read it in git diff)',
    s.merged.map(
      f => `${f.path}  (merged from ${f.base}; the release’s diff in .upgrade/…/${f.diff})`
    )
  )
  section(
    'Scaffold you changed, kept as yours: the release’s change offered beside it',
    s.suggestions.map(
      f =>
        `${f.path}  ${f.why}; the release’s diff in .upgrade/…/${f.diff}${f.conflict ? `, the merge in .upgrade/…/${f.conflict}` : ''}`
    )
  )
  section(
    'Scaffold you deleted: stays deleted',
    s.deletedByApp.map(f => f.path)
  )
  section(
    'New in the release, and you have a file there: yours kept, the release’s beside the report',
    s.appFileThere.map(f => f.path)
  )
  section(
    'Dropped by the release: left in place, yours now',
    s.droppedByRelease.map(f => f.path)
  )
  section(
    'Kept: yours, outside the plugin’s folders',
    s.kept.map(f => f.path)
  )
  section(
    'Deleted although you changed or added them (--force-app-owned; git keeps them)',
    s.forced.map(f => f.path)
  )
  section(
    plan.command === 'remove'
      ? 'Host files left (yours: remove never deletes one)'
      : 'Host files (seeded where absent, then yours: upgrade never touches one, remove leaves them)',
    plan.hostFiles.map(f => `${f.state.padEnd(7)} ${f.path}`)
  )
  if (plan.claudeHooks)
    section(
      `Claude Code hooks (${CLAUDE_SETTINGS_FILE}${plan.claudeHooks.created ? ', created' : plan.claudeHooks.deleted ? ', deleted: nothing else was in it' : ''}; remove takes out exactly these)`,
      [
        ...plan.claudeHooks.removed.map(h => `- ${describeClaudeHook(h)}`),
        ...plan.claudeHooks.added.map(h => `+ ${describeClaudeHook(h)}`),
      ]
    )
  section(
    'Barrel lines',
    plan.barrels.flatMap(b => [
      ...b.removed.map(l => `- ${b.path}  ${l}`),
      ...b.lines.map(l => `+ ${b.path}  ${l}`),
    ])
  )
  section(
    'Third-party dependencies it brings (pnpm fetches them from the registry at the install below; release.json does not cover their bytes)',
    plan.packageDependencies.map(d => `${d.name} ${d.range}${d.from ? ` (was ${d.from})` : ''}`)
  )
  if (plan.command !== 'remove')
    section(
      'Secrets (Worker secrets this plugin reads; `pnpm provision secrets <env>` asks you for each value)',
      (plan.secrets ?? []).map(x => `${x.key}  ${x.description ?? '(no description)'}`)
    )
  section(
    'Dependencies (the package, and the libraries its scaffold imports)',
    plan.dependencies.map(d => `${d.add ? '+' : '-'} ${d.path}: ${d.dependency}`)
  )
  section(
    'Records',
    plan.records.map(r => `${r.path}: ${r.what}`)
  )
  if (plan.roles)
    section(
      `Roles it offers, by hand (nobody can hold one until ${plan.roles.file} registers it, beside the roles you have)`,
      [`offers  ${plan.roles.offered.join(', ')}`, ...plan.roles.lines]
    )
  if (plan.declarations.length > 0)
    section(
      plan.command === 'remove'
        ? 'Toml declarations left (a live resource may hold data: remove its blocks from BOTH tomls and the resource by hand)'
        : `Toml declarations, written to BOTH tomls by ${copyOnly ? '`pnpm plugin finish`' : '`pnpm provision declarations` after the files'}`,
      plan.declarations
    )
  for (const n of plan.notes) lines.push('', `note: ${n}`)
  for (const w of plan.warnings) lines.push(`warning: ${w}`)
  if (plan.runsCode.length > 0) {
    lines.push(
      '',
      'Files that run code (read them before --apply: they run on the next install, test, dev or hook)'
    )
    for (const r of plan.runsCode) {
      lines.push(`  ${r.change.padEnd(9)} ${r.path}  — ${r.trigger}`)
      // A script is one shell line: show it, old and new, rather than only that it exists.
      for (const c of r.scripts ?? []) {
        if (c.from !== null)
          lines.push(`      - ${JSON.stringify(c.script)}: ${JSON.stringify(c.from)}`)
        if (c.to !== null)
          lines.push(`      + ${JSON.stringify(c.script)}: ${JSON.stringify(c.to)}`)
      }
    }
  }
  if (plan.commands.length > 0 && copyOnly)
    lines.push('', 'Copied only (--no-checks). Then, once for every plugin:', `  ${FINISH_COMMAND}`)
  else if (plan.commands.length > 0)
    lines.push(
      '',
      'Then, in order:',
      ...plan.commands.map(
        c => `  ${c.cmd === process.execPath ? 'node' : c.cmd} ${c.args.join(' ')}`
      ),
      '  pnpm plugin check'
    )
  if (plan.tables.length > 0) {
    lines.push(
      '',
      plan.command === 'remove'
        ? `Tables left in the database: ${plan.tables.join(', ')} — \`pnpm db:generate --name plugin-${plan.id}-remove\` writes the DROP; read it before \`pnpm db:migrate\`.`
        : `Tables: ${plan.tables.join(', ')} — after --apply: \`pnpm db:generate --name plugin-${plan.id}${plan.to ? `-${plan.to}` : ''}\`, read the SQL, then \`pnpm db:migrate\`.`
    )
  }
  lines.push('', `Undo after --apply: ${UNDO}. ${NOT_UNDONE}.`)
  return lines
}

// ------------------------------------------------------------------ apply

/** A file the generators and the plugin check parse. */
const SOURCE_FILE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/

/**
 * Carry out a plan: the tree is checked once more (clean, unless `allowDirty`), every write in the
 * plan's order (deletes first, records last; a kill between two is undone by git alone), the
 * plan's diffs under `work`, then the commands through `run`, stopping at the first failure.
 * A command that reads the sources waits while one was written with conflict markers: it is named in
 * the log and in `deferred`, and is no failure.
 * `{ exitCode, deferred }`: 0, or 1 when the tree changed or a command failed.
 */
export function applyPackagePlan({
  root,
  plan,
  run,
  log = () => {},
  warn = () => {},
  allowDirty = false,
  work = null,
  afterWrite,
}) {
  if (!allowDirty) {
    const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {
      cwd: root,
      encoding: 'utf8',
    })
    if (status.status !== 0 || status.stdout.trim() !== '') {
      warn(
        `plugin ${plan.command}: refused: the git tree is not clean (or changed while planning). Nothing was written.`
      )
      return { exitCode: 1, deferred: [] }
    }
  }
  if (work) writeDiffs(work, plan)
  for (const r of plan.runsCode) log(`runs code: ${r.change} ${r.path} — ${r.trigger}`)
  for (const [i, w] of plan.writes.entries()) {
    writeEntry(root, w)
    afterWrite?.(i, w.path)
  }
  // A removed package leaves its install links behind: not the release's, not git's.
  if (plan.command === 'remove') {
    const dir = path.join(root, packageDirOf(plan.id))
    if (existsSync(dir) && trackedUnder(root, packageDirOf(plan.id)).length === 0)
      rmSync(dir, { recursive: true, force: true })
  }
  log(`✔ ${plan.writes.length} file(s) written or deleted`)
  const line = c => `${c.cmd === process.execPath ? 'node' : c.cmd} ${c.args.join(' ')}`
  const marked = plan.package.conflicts
    .filter(c => c.kind === 'conflict' && SOURCE_FILE.test(c.path))
    .map(c => c.path)
  const deferred = []
  for (const c of plan.commands) {
    if (c.readsSources && marked.length > 0) {
      deferred.push(line(c))
      continue
    }
    log(`▸ ${line(c)}`)
    const r = run(c.cmd, c.args)
    if (r.status !== 0) {
      warn(
        `plugin ${plan.command}: \`${c.cmd} ${c.args.join(' ')}\` failed (exit ${r.status}). Every file was written; fix it, then run the rest of the list by hand.`
      )
      warn(`To undo: ${UNDO}. ${NOT_UNDONE}.`)
      return { exitCode: 1, deferred }
    }
  }
  if (deferred.length > 0) {
    log(`${marked.length} source file(s) hold conflict markers:`)
    for (const file of marked) log(`  ${file}`)
    log('Once every marker is resolved, run:')
    for (const command of [...deferred, `pnpm plugin check ${plan.id}`]) log(`  ${command}`)
  }
  log(`To undo: ${UNDO}. ${NOT_UNDONE}.`)
  return { exitCode: 0, deferred }
}

/** The plan's diffs, written under `work` (the release's work folder, ignored by git). */
export function writeDiffs(work, plan) {
  for (const d of plan.diffs) {
    const abs = path.join(work, d.path)
    if (writePathProblem(work, d.path)) continue
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, d.bytes ?? d.text)
  }
}

// ------------------------------------------------------------------ export and check

/**
 * `uses` of a plugin package: every kit package entry its code imports, with the names, keyed by
 * the package subpath (`@rocketflare/kit-sdk/ai`). The one definition, `usesOfSources`, which
 * `plugin convert` asks too. The second parameter is no longer read (it was the caller's parser).
 */
export function packageUses(dir, _moduleImports = null) {
  const sources = []
  const walk = rel => {
    for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const at = rel === '' ? e.name : `${rel}/${e.name}`
      if (e.name === 'node_modules' || e.name === '.git' || at === 'skills') continue
      if (e.isDirectory()) walk(at)
      else if (/\.(tsx?|mts|mjs|jsx?)$/.test(e.name))
        sources.push([
          `${PACKAGES_DIR}/${path.basename(dir)}/${at}`,
          readFileSync(path.join(dir, at), 'utf8'),
        ])
    }
  }
  walk('')
  return usesOfSources(
    sources.sort(([a], [b]) => byteOrder(a, b)),
    { packages: true }
  )
}

/**
 * `plugin export` for a package folder (`plugins/<id>/` in a plugin repository): `plugin.json`
 * with `uses` rewritten (every other field where it stands; a `hashes` or `hashesFrom` left by a
 * kit before 1.0 dropped, as are the retired `dev.proxy` and `dev.siteHosts`, and a `minKit`
 * carried over as the range `kit: ">=<minKit>"`), then the
 * release manifest through `buildPluginRelease`, over the files as they will be committed
 * (`release: false`, for a package the kit's own manifest seals: no `release.json`, and `release`
 * is null). `{ pluginJson, release, changed: [file] }`; writes only when `write`.
 */
export function exportPackage(
  dir,
  { uses, write = false, lister = 'git', release: sealed = true }
) {
  const file = path.join(dir, PACKAGE_PLUGIN_MANIFEST)
  const before = readFileSync(file, 'utf8')
  const current = JSON.parse(before)
  const next = {}
  for (const [key, value] of Object.entries(current)) {
    if (key === 'hashes' || key === 'hashesFrom') continue
    if (key === 'uses') next.uses = uses
    else if (key === 'dev' && value && typeof value === 'object' && !Array.isArray(value)) {
      const dev = Object.fromEntries(
        Object.entries(value).filter(([k]) => !RETIRED_DEV_FIELDS.includes(k))
      )
      if (Object.keys(dev).length > 0) next.dev = dev
    } else if (key === 'minKit') {
      if (current.kit === undefined && typeof value === 'string') next.kit = `>=${value}`
    } else next[key] = value
  }
  if (!('uses' in next)) next.uses = uses
  const pluginText = formatJson(next)
  const changed = []
  if (pluginText !== before) changed.push(PACKAGE_PLUGIN_MANIFEST)
  if (write && pluginText !== before) writeFileSync(file, pluginText)
  // A package the kit's own manifest lists (the vendored example) is sealed by that manifest and
  // carries none of its own: `pnpm kit:manifest` hashes it with the kit's packages.
  if (!sealed) return { pluginJson: next, release: null, changed }
  // The manifest is built over the plugin.json just written (or as it would be).
  let release
  if (write || pluginText === before) release = withoutNotes(buildPluginRelease(dir, { lister }))
  else {
    writeFileSync(file, pluginText)
    try {
      release = withoutNotes(buildPluginRelease(dir, { lister }))
    } finally {
      writeFileSync(file, before)
    }
  }
  const releaseText = formatReleaseManifest(release)
  const releaseFile = path.join(dir, PLUGIN_RELEASE_FILE)
  const old = existsSync(releaseFile) ? readFileSync(releaseFile, 'utf8') : null
  if (old !== releaseText) changed.push(PLUGIN_RELEASE_FILE)
  if (write && old !== releaseText) writeFileSync(releaseFile, releaseText)
  return { pluginJson: next, release, changed }
}

/**
 * A release manifest without the release notes (`docs/upgrades/`): they sit beside the package in
 * its repository and are read from the release by `plugin upgrade`, never installed, so they are
 * not files of the package. Unlisted, `add` lays none of them into an app, and editing a note
 * changes no digest (`readPackageRelease` excuses them when unlisted).
 */
function withoutNotes(release) {
  for (const pkg of Object.values(release.packages)) {
    const files = Object.fromEntries(
      Object.entries(pkg.files).filter(([rel]) => !rel.startsWith(NOTES_DIR))
    )
    if (Object.keys(files).length === Object.keys(pkg.files).length) continue
    pkg.files = files
    pkg.digest = packageDigest(files)
  }
  return release
}

/**
 * The command that rewrites a plugin package's `plugin.json` and `release.json`: `pnpm plugin
 * export <dir>`, `dir` (absolute) named from the checkout's root at `root` when it is inside it
 * (`packages/plugin-<id>`: `pnpm plugin` runs from the root), else as it is.
 */
export function exportCommand(root, dir) {
  const rel = path.relative(root, dir).split(path.sep).join('/')
  const inside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
  return `pnpm plugin export ${inside ? rel : dir}`
}

/**
 * The import entries in a plugin package's `uses` that are not the kit's plugin entries: the app's
 * aliases (`@/`, `@testkit/`) and its contracts package (`@rocketflare/shared`). `plugin check`
 * warns on each. An app-owned package (`appOwned`) may depend on `@rocketflare/shared`, where
 * helpers the app's own plugins share live (`packages/shared/src/<name>/`): that is no crossing for
 * it, so only the aliases are named.
 */
export function outsideKitEntries(uses, { appOwned = false } = {}) {
  return Object.keys(uses ?? {})
    .filter(
      e =>
        e.startsWith('@/') ||
        e.startsWith('@testkit/') ||
        (!appOwned && e.startsWith('@rocketflare/shared'))
    )
    .sort()
}

/**
 * The warning `add`, `upgrade` and `check` give for imports plugin `id`'s `uses` leaves out
 * (`undeclared`, `entry#name`), naming the command that declares them.
 */
export function undeclaredUsesLine(id, undeclared) {
  const shown = `${undeclared.slice(0, 5).join(', ')}${undeclared.length > 5 ? ', …' : ''}`
  return `${id} imports ${undeclared.length} kit member(s) its plugin.json \`uses\` does not declare (${shown}): they are compared by name; \`pnpm plugin export ${packageDirOf(id)}\` declares them`
}

/**
 * The records (`files`, absolute: the sidecar, `.rocketflare.json`) whose plugin surface anchored at
 * `anchor` names another `source.version` than `version`, each parsed with that version put in:
 * `[{ file, raw }]` for the caller to write. A bump made in a package's `plugin.json` and
 * `package.json` is then the version `plugin list` and `check` read. None when `version` is not a
 * string or no record has a `source`.
 */
export function surfaceVersionEdits({ anchor, version, files }) {
  if (typeof version !== 'string') return []
  const out = []
  for (const file of files) {
    const raw = existsSync(file) ? tryJson(file) : null
    const entry = (raw?.surfaces ?? []).find(s => s?.kind === 'plugin' && s.anchor === anchor)
    if (!entry?.source || typeof entry.source !== 'object' || entry.source.version === version)
      continue
    entry.source = { ...entry.source, version }
    out.push({ file, raw })
  }
  return out
}

/**
 * The subpaths of its own package (`./engine`) that plugin `id`'s own files import by the package's
 * name: the package (its `src/`, `scaffold/` and `tests/`) and the scaffold as laid into the app.
 * Static and dynamic imports, re-exports and type-level imports all count; a file that does not
 * parse is left to the checks that read it.
 */
export function ownSubpathImports(root, id, packageName) {
  const out = new Set()
  if (typeof packageName !== 'string' || packageName === '') return out
  const prefix = `${packageName}/`
  const into = packageDirOf(id)
  const files = [into, ...SCAFFOLD_ROOTS(id)]
    .flatMap(dir => sourceFilesUnder(root, dir))
    .filter(f => !f.startsWith(`${into}/skills/`))
  for (const file of new Set(files)) {
    let text
    try {
      text = readFileSync(path.join(root, file), 'utf8')
    } catch {
      continue
    }
    if (!text.includes(prefix)) continue
    let specifiers = []
    try {
      specifiers = importSpecifiers(text, file)
    } catch {
      continue
    }
    for (const { specifier } of specifiers) {
      if (specifier.startsWith(prefix)) out.add(`./${specifier.slice(prefix.length)}`)
    }
  }
  return out
}

/**
 * The package rules `plugin check` holds a plugin package to (Part 1.2), as findings `{ severity,
 * key, file, problem, fix }`: `plugin.json` against `package.json`; exports only the subpaths the
 * kit wires or the plugin's own files import, each to a file under `src/` that exists; a README and a `CLAUDE.md` that is
 * `@README.md`; no `internal/` tier; for the app's own, each declared skill where agents find it (an app
 * may have deleted a published one's); and, for an installed one, a readable `release.json` of the
 * package's own `package.json` version.
 */
export function packageFindings(root, id, { appOwned = false } = {}) {
  const into = packageDirOf(id)
  const pkgId = pluginPackageId(id)
  const out = []
  const f = (severity, kind, file, problem, fix) =>
    out.push({ severity, key: `${id}:package-${kind}`, file, problem, fix })
  const pluginJson = tryJson(path.join(root, into, PACKAGE_PLUGIN_MANIFEST))
  const packageJson = tryJson(path.join(root, into, 'package.json'))
  if (!pluginJson || !packageJson) {
    f(
      'fail',
      'missing',
      into,
      'has no readable plugin.json and package.json',
      'a plugin package carries both at its root'
    )
    return out
  }
  if (pluginJson.id !== id)
    f(
      'fail',
      'id',
      `${into}/plugin.json`,
      `names the plugin ${pluginJson.id}, not ${id}`,
      `set "id": "${id}"`
    )
  if (typeof packageJson.name !== 'string' || !packageJson.name.endsWith(`/${pkgId}`))
    f(
      'fail',
      'name',
      `${into}/package.json`,
      `is named ${packageJson.name}, not <scope>/${pkgId}`,
      `name it @rocketflare/${pkgId} (or your app's scope for your own plugin)`
    )
  if (pluginJson.version !== undefined && pluginJson.version !== packageJson.version)
    f(
      'fail',
      'version',
      `${into}/plugin.json`,
      `is version ${pluginJson.version}, package.json ${packageJson.version}`,
      'one version, in both'
    )
  if (packageJson.private !== true)
    f(
      'fail',
      'private',
      `${into}/package.json`,
      'is not private',
      'set "private": true: a plugin package is never published to a registry'
    )
  const roles = Array.isArray(pluginJson.roles) ? pluginJson.roles : []
  const undeclared = undeclaredManifestRoles(roles, contractsSource(path.join(root, into)))
  if (undeclared.length > 0)
    f(
      'fail',
      'role-undeclared',
      `${into}/plugin.json`,
      `lists the roles ${undeclared.join(', ')}, which its contracts never declare`,
      'declare each in the shared entry\'s `roles`, or drop it from "roles"'
    )
  const missing = rolesToRegister(root, { id, roles }, packageJson)
  if (missing)
    f(
      'warn',
      'role-unregistered',
      `${into}/plugin.json`,
      `offers the roles ${missing.offered.join(', ')}, which ${missing.file} does not register, so nobody can hold one`,
      `add to APP_ROLES there: ${missing.lines.join('  ')}`
    )
  let ownImports = null
  for (const [sub, target] of Object.entries(packageJson.exports ?? {})) {
    const file = typeof target === 'string' ? target : (target?.default ?? target?.types ?? '')
    // A subpath this kit does not wire is the plugin's own when one of its files imports it (an
    // entry its scaffold loads at startup instead of a heavier one). Otherwise it is a later kit's
    // (or a mistake): nothing imports it, so a warning, and a release that adds one still checks
    // in an app on this kit.
    const wired = sub === './build' && pluginJson.dev?.browserPlugins !== undefined
    if (!PLUGIN_PACKAGE_EXPORTS.includes(sub) && !wired) {
      ownImports ??= ownSubpathImports(root, id, packageJson.name)
      if (!ownImports.has(sub)) {
        f(
          'warn',
          'export',
          `${into}/package.json`,
          `exports ${sub}, which this kit does not wire and no file of the plugin imports`,
          `import it from the plugin's own files (its scaffold or another entry), or drop it; the kit wires ${PLUGIN_PACKAGE_EXPORTS.join(', ')}`
        )
        continue
      }
    }
    if (!/^\.\/src\//.test(file) || /\/internal\//.test(file))
      f(
        'fail',
        'export',
        `${into}/package.json`,
        `exports ${sub} from ${file}, outside src/ or under internal/`,
        'a plugin has two tiers: what it exports from src/, and everything else, which is private'
      )
    else if (!existsSync(path.join(root, into, file)))
      f(
        'fail',
        'export',
        `${into}/package.json`,
        `exports ${sub} from ${file}, which does not exist`,
        'point it at the file, or drop the export'
      )
  }
  const browser = pluginJson.dev?.browserPlugins
  if (Array.isArray(browser) && browser.length > 0) {
    const { file, problem } = browserPluginModule(path.join(root, into))
    const missing = file ? missingBrowserPlugins(readFileSync(file, 'utf8'), browser) : []
    if (problem || missing.length > 0)
      f(
        'fail',
        'browser-plugins',
        `${into}/plugin.json`,
        `declares "dev"."browserPlugins", but ${problem ?? `its "./build" exports no ${missing.join(', ')}`}`,
        'export each name from src/build.ts, as a function that returns a Vite plugin'
      )
  }
  // A plugin package another one depends on (a provider's `connectors`) is a plugin it requires:
  // installed alone it would not resolve, and `add` orders by `requires.plugins`.
  // An entry is an id or `{ id, minVersion }` (`parsePluginRequirement`).
  const required = new Set(
    (pluginJson.requires?.plugins ?? []).map(entry => parsePluginRequirement(entry).id)
  )
  for (const dep of Object.keys({ ...packageJson.dependencies, ...packageJson.peerDependencies })) {
    const other = /^@[^/]+\/plugin-([a-z][a-z0-9-]*)$/.exec(dep)?.[1]
    if (!other || other === id || required.has(other)) continue
    f(
      'fail',
      'requires',
      `${into}/plugin.json`,
      `depends on ${dep}, and requires.plugins does not list '${other}'`,
      `add '${other}' to requires.plugins: the plugin this one imports is installed first`
    )
  }
  if (!existsSync(path.join(root, into, 'README.md')))
    f(
      'fail',
      'readme',
      into,
      'has no README.md',
      'a plugin package carries a README of the kit packages’ shape'
    )
  const claude = path.join(root, into, 'CLAUDE.md')
  if (existsSync(claude) && readFileSync(claude, 'utf8').trim() !== '@README.md')
    f(
      'warn',
      'claude',
      `${into}/CLAUDE.md`,
      'is not the one line `@README.md`',
      'keep the guidance in README.md; CLAUDE.md imports it'
    )
  if (existsSync(path.join(root, into, 'src/internal')))
    f(
      'warn',
      'internal',
      `${into}/src/internal`,
      'exists: a plugin package has no kit-internal tier',
      'move it out; what is not exported is private already'
    )
  if (appOwned) {
    for (const dir of pluginSkillDirs(pluginJson)) {
      const at = `skills/${dir}/SKILL.md`
      if (!existsSync(path.join(root, into, at)))
        f(
          'fail',
          'skill',
          `${into}/plugin.json`,
          `declares the skill ${dir}, and ${into}/${at} does not exist`,
          'write it, or drop it from "skills"'
        )
      else if (!existsSync(path.join(root, skillTarget(dir), 'SKILL.md')))
        f(
          'fail',
          'skill',
          `${into}/plugin.json`,
          `declares the skill ${dir}, which is not in ${skillTarget(dir)}, so no agent finds it`,
          `commit, then \`pnpm plugin add ${into} --apply\` lays it in`
        )
    }
    return out
  }
  // Sealed means it has its own release manifest, or a surface that records it installed from a
  // release (`classifyPluginFolders`). With neither, it is a package nobody installed: the
  // author's own checkout after `plugin convert`, or the app's own plugin.
  if (
    !existsSync(path.join(root, into, PLUGIN_RELEASE_FILE)) &&
    !classifyPluginFolders(root).sealed.includes(pkgId)
  )
    return out
  const read = readPluginReleaseManifest(root, pkgId)
  if ('error' in read) {
    f(
      'fail',
      'release',
      `${into}/${PLUGIN_RELEASE_FILE}`,
      read.message,
      'reinstall it: pnpm plugin remove, then pnpm plugin add'
    )
    return out
  }
  const packageVersion = tryJson(path.join(root, into, 'package.json'))?.version
  if (typeof packageVersion === 'string' && packageVersion !== read.manifest.plugin.version)
    f(
      'fail',
      'release',
      `${into}/${PLUGIN_RELEASE_FILE}`,
      `is plugin ${id} ${read.manifest.plugin.version}, and ${into}/package.json is ${packageVersion}`,
      `restore it: git checkout -- ${into}/${PLUGIN_RELEASE_FILE}`
    )
  return out
}

// ------------------------------------------------------------------ a tree plugin's package major

/** The three folders a tree plugin occupies in an app, each ending in `/`. */
export const treeFolders = id => [
  `apps/web/src/plugins/${id}/`,
  `packages/shared/src/plugins/${id}/`,
  `apps/cli/src/plugins/${id}/`,
]

/**
 * Where a file of a tree plugin lives in its package release: `{ kind: 'scaffold' | 'engine' |
 * 'none', path, guessed }`. The same app path under the package's `scaffold/` is the scaffold (the
 * app's own after the add); else the tree's folder maps onto the engine's `src/` (the web tree to
 * `src/`, the shared tree to `src/contracts/`, the CLI tree to `src/cli/`); else a file of the
 * same name, when only one has it (`guessed`).
 */
export function packageHomeOf(id, rel, targetFiles) {
  const files = new Set(targetFiles)
  if (files.has(`${PLUGIN_SCAFFOLD_DIR}/${rel}`))
    return { kind: 'scaffold', path: rel, guessed: false }
  const [web, shared, cli] = treeFolders(id)
  const candidates = rel.startsWith(web)
    ? [`src/${rel.slice(web.length)}`]
    : rel.startsWith(shared)
      ? [`src/contracts/${rel.slice(shared.length)}`, `src/${rel.slice(shared.length)}`]
      : rel.startsWith(cli)
        ? [`src/cli/${rel.slice(cli.length)}`]
        : []
  const hit = candidates.find(c => files.has(c))
  if (hit) return { kind: 'engine', path: `${packageDirOf(id)}/${hit}`, guessed: false }
  const name = path.posix.basename(rel)
  const named = targetFiles.filter(f => path.posix.basename(f) === name)
  if (named.length === 1) {
    const f = named[0]
    return f.startsWith(`${PLUGIN_SCAFFOLD_DIR}/`)
      ? { kind: 'scaffold', path: f.slice(PLUGIN_SCAFFOLD_DIR.length + 1), guessed: true }
      : { kind: 'engine', path: `${packageDirOf(id)}/${f}`, guessed: true }
  }
  return { kind: 'none', path: null, guessed: false }
}

/**
 * What moving an installed tree plugin to its package major means for this app, read only: every
 * file of its three folders the app changed, added or deleted since the release it was installed
 * at, each with its diff and its home in the package release, and whether the package's tables
 * are the tree's (so `pnpm db:generate` after the move should emit nothing for them).
 *
 * `appFiles` are the files on disk in the tree's folders; `pinned` the installed release in this
 * app's names (`files`, app paths; `bytes(rel)`); `same(rel, disk, pinned)` decides an untouched
 * file (as `add` would have formatted it); `targetFiles` the package release's files
 * (package-relative); `tables` the old and new `schema.tables`.
 */
export function treeToPackageReport({ id, appFiles, appBytes, pinned, same, targetFiles, tables }) {
  const files = []
  const inTree = rel => treeFolders(id).some(f => rel.startsWith(f))
  const pinnedSet = new Set(pinned.files.filter(inTree))
  for (const rel of [...new Set([...appFiles.filter(inTree), ...pinnedSet])].sort(byteOrder)) {
    const disk = appFiles.includes(rel) ? appBytes(rel) : null
    const was = pinnedSet.has(rel) ? pinned.bytes(rel) : null
    if (disk && was && same(rel, disk, was)) continue
    const change = !was ? 'added' : !disk ? 'deleted' : 'changed'
    files.push({
      path: rel,
      change,
      home: packageHomeOf(id, rel, targetFiles),
      diff: createFilePatch(rel, was ? latin1(was) : null, disk ? latin1(disk) : null),
    })
  }
  const before = new Set(tables.before ?? [])
  const after = new Set(tables.after ?? [])
  return {
    files,
    tables: {
      same: [...after].filter(t => before.has(t)).sort(),
      added: [...after].filter(t => !before.has(t)).sort(),
      dropped: [...before].filter(t => !after.has(t)).sort(),
    },
  }
}

/** The report as the lines `plugin upgrade` prints before the steps. */
export function renderTreeToPackage(report, { id, diffsAt }) {
  const lines = []
  if (report.files.length === 0)
    lines.push(
      `Your ${id} tree is as it was installed: nothing of yours to carry over (compared with its release, file by file).`
    )
  else {
    lines.push(
      `Files of the ${id} tree you changed, added or deleted since it was installed (${report.files.length}); each diff is in ${diffsAt}/:`
    )
    for (const f of report.files) {
      const home =
        f.change === 'added' && f.home.kind === 'none'
          ? `→ yours: after the add, keep it under apps/web/src/plugins/${id}/ (the scaffold's folder) or move it to a domain of your own`
          : f.change === 'deleted' && f.home.kind === 'none'
            ? '→ gone from the package release too: nothing to carry'
            : f.home.kind === 'scaffold'
              ? `→ ${f.home.path} (scaffold: yours after the add; make the change there)`
              : f.home.kind === 'engine'
                ? `→ ${f.home.path} (the package: make the change there after the add, and its upgrades merge it; or ask the plugin for a seam)`
                : '→ no file of that name in the package release: read its notes for where it went'
      lines.push(
        `  ${f.change.padEnd(8)} ${f.path}  ${home}${f.home.guessed ? ' (matched by name)' : ''}`
      )
    }
  }
  const t = report.tables
  if (t.added.length === 0 && t.dropped.length === 0)
    lines.push(
      `Tables: the package declares the tree's (${t.same.join(', ') || 'none'}), so \`pnpm db:generate\` after the move should emit nothing for them. Compared by name only: read any SQL it writes before \`pnpm db:migrate\`.`
    )
  else
    lines.push(
      `Tables: the package ${t.added.length ? `adds ${t.added.join(', ')}` : ''}${t.added.length && t.dropped.length ? ' and ' : ''}${t.dropped.length ? `no longer declares ${t.dropped.join(', ')}` : ''}, so \`pnpm db:generate\` after the move WILL emit SQL${t.dropped.length ? ', a DROP among it: keep the data first (`pnpm plugin remove --archive` copies the tables)' : ''}. Read it before \`pnpm db:migrate\`.`
    )
  return lines
}
