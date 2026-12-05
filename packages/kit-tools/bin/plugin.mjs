#!/usr/bin/env node
/**
 * Install, upgrade, remove and audit plugins (D31, `docs/CONCEPTS.md` §16).
 *
 *   node packages/kit-tools/bin/plugin.mjs add <id|repo|path>[@ref] [--subdir <dir>] [--apply] [--local]
 *   node packages/kit-tools/bin/plugin.mjs upgrade <id> [--to <ref>] [--from <ref>] [--apply]
 *   node packages/kit-tools/bin/plugin.mjs remove <id> [--apply] [--archive]
 *   node packages/kit-tools/bin/plugin.mjs list [--available] [--json] | check | export <id> <dir>
 *
 * A plugin is a separate git repository COPIED into an app — never installed from npm, exactly
 * like the kit itself — so this script is the kit-upgrade machine pointed at a second kind of
 * repository: mirror, read the notes, classify every path, translate through the same token map
 * the rename used, write artifacts, and only then apply. `packages/kit-tools/src/repository/git-lib.mjs` is that shared
 * pipeline and `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` is the pure half (the barrel lines, the file-root
 * rules, the plan text).
 *
 * Three things it will not do, each because the alternative is silent damage:
 *
 *   - **never copy a migration.** A snapshot describes a whole cumulative schema, so importing a
 *     foreign one teaches drizzle a current state that has never heard of the host's own tables.
 *     The host generates its own with `pnpm db:generate` once the schema barrel line exists.
 *   - **never write a resource id.** A binding a plugin declares gets its toml block with a
 *     `<PLACEHOLDER>` id (`pnpm provision declarations`, run after an apply), so `pnpm dev` has it
 *     at once; `pnpm provision cloudflare <env>` creates the resource and patches the id in. The
 *     other toml edit is `run_worker_first` for a plugin declaring `publicSites`, which the parity
 *     test demands before anything has been provisioned.
 *   - **never apply without being asked.** Every command prints its plan and stops; `--apply` is a
 *     second, deliberate run, which is the whole of decision 1's "installing a plugin is as
 *     trusting as merging a pull request".
 *
 * Exit 0 ok · 1 error · 2 usage · 3 unreachable with no cached mirror · 4 applied with rejects
 * (work remains, not a failure) · 5 no plugin manifest at the source · 6 a requirement is unmet ·
 * 7 the target path already exists. Zero dependencies, Node ≥ 24.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { formatWritten as formatWrittenIn, runBiome as runBiomeIn } from '../src/gate/biome-run.mjs'
import { bindingNames } from '../src/plugins/binding-reads.mjs'
import { pluginSourceDirs } from '../src/plugins/convert/places.mjs'
import {
  API_TABLE_FILE,
  apiFindingAdvice,
  apiTableHashes,
  compareWithApiTable,
  describeApiFinding,
  readApiTableState,
} from '../src/plugins/internal/api-table.mjs'
import {
  addBarrelLine,
  addedByPlugins,
  addPlanJson,
  applyWorkerFirstAll,
  appOwnedTreeReason,
  archiveSql,
  awaitsReprovision,
  BARREL_KINDS,
  BARRELS,
  barrelLines,
  barrelTarget,
  buildPluginSurface,
  CLAUDE_SETTINGS_FILE,
  catalogueEntries,
  catalogueJson,
  catalogueReads,
  checkRequirements,
  classifyPluginFile,
  claudeHookProblems,
  coreEditsByFile,
  coreLineOwner,
  declaredToolEgress,
  declaredTools,
  declaresProperty,
  declaresPublicSites,
  declaresToolBuilder,
  dependenciesToInstall,
  dependencyClashes,
  dependencyDelta,
  deprecatedServerMembers,
  describeClash,
  describeClaudeHook,
  droppedCrons,
  egressProblems,
  eventClashes,
  floorOf,
  governanceProblems,
  hasBarrelLine,
  hostFileProblems,
  imagesBindingProblems,
  importersOf,
  isAppOwnedPath,
  isolationEvidenceFollowing,
  isVendored,
  jsonKeyLine,
  KIT_CRONS,
  kitCronsIn,
  licenceTerms,
  manifestCrons,
  manifestPathProblems,
  missingDependencies,
  missingWorkerFirstPatterns,
  newlyAddedDependencies,
  nextAddedDependencies,
  nextPluginMigrationTag,
  ownedClaudeHooks,
  PLUGIN_CATALOGUES,
  PLUGIN_JSON_OUTPUT_FORMAT,
  PLUGIN_MANIFEST_FILE,
  parseClaudeHookCommand,
  parsePluginRequirement,
  pinDeclaredRanges,
  pluginAnchor,
  pluginAppOwned,
  pluginClaudeHooks,
  pluginCodeDirectories,
  pluginHostFiles,
  pluginIdProblem,
  pluginImportFindings,
  pluginManifestProblems,
  pluginPlatformProblems,
  pluginRoots,
  pluginSecretProblems,
  pluginSkillDirs,
  pruneCrons,
  pruneWorkerFirst,
  removeBarrelLine,
  removeSteps,
  renderAddPlan,
  renderCatalogue,
  renderDependencyDelta,
  renderDiagnostic,
  renderList,
  renderSteps,
  repoDisplayName,
  reprovisionStep,
  reservedMountPaths,
  resolveSubdir,
  restoreWorkerFirst,
  revertCoreEditsKeeping,
  SKILLS_ROOT,
  setClaudeHooks,
  settleReprovision,
  skillDirProblem,
  skillFileProblems,
  skillTarget,
  stringConstants,
  subHourlyCronProblem,
  surfaceDirectories,
  tableClashes,
  tomlArrayExtent,
  toolProblems,
  undeclaredManifestEvents,
  undeclaredSkillDirs,
  unresolvedPluginImports,
  uploadBodyProblems,
  withoutDependencies,
  workerExportNames,
} from '../src/plugins/internal/plugin-lib.mjs'
import {
  appWrittenAdvice,
  canonicalSpecifier,
  declaredEntryOf,
  missingFrom,
  moduleImports,
  pluginIdOfPath,
  readLedger,
  resolveSpecifier,
  usesDrift,
  usesOf,
  usesOfSources,
} from '../src/plugins/internal/surface.mjs'
import { incomingPluginFindings, readUnits, unitFindings } from '../src/plugins/internal/units.mjs'
import {
  applyPackagePlan,
  copyPackageRelease,
  exitOf,
  exportPackage,
  fetchPackageRelease,
  heldReleaseEntry,
  installedPackage,
  isPackageSource,
  isPackageSurface,
  PACKAGE_PLUGIN_MANIFEST,
  packageBarrelKinds,
  packageBarrelView,
  packageDirOf,
  packageFindings,
  packageState,
  packageUses,
  planPackageAdd,
  planPackageRemove,
  planPackageUpgrade,
  pluginWorkDir,
  readPackageRelease,
  renderPackagePlan,
  renderTreeToPackage,
  surfaceVersionEdits,
  treeFolders,
  treeToPackageReport,
  unsupportedManifestProblems,
  writeDiffs,
} from '../src/plugins/package/plugin-package.mjs'
import { shapeExceptionsOf, shapeProblems } from '../src/plugins/plugin-shape.mjs'
import { scaffoldHashes, sortProblems, withScaffoldHashes } from '../src/plugins/plugin-sort.mjs'
import { readAllowedSecretNames } from '../src/provision/app-secrets.mjs'
import {
  collectChanges,
  dirtyTree,
  ensureMirror,
  makeGit,
  makeWriter,
  mirror,
  mirrorDirFor,
  newestReleases,
  notesBetween,
  PLUGIN_MIRROR_ROOT,
  parseReleaseTag,
  pluginReleaseTag,
  repoReachable,
} from '../src/repository/git-lib.mjs'
import {
  hostKitVersion,
  pluginSurfaces,
  readManifest,
  SIDECAR_FORMAT,
} from '../src/repository/internal/manifest.mjs'
import { containedPath, writePathProblem } from '../src/repository/repo-paths.mjs'
import {
  applyReplacements,
  deriveNames,
  isBinary,
  isLicenceFile,
} from '../src/setup/internal/rename-lib.mjs'
import {
  compareVersions,
  countLines,
  parseNote,
  splitDiff,
  stripIndexLines,
  translateBlock,
} from '../src/upgrade/internal/upgrade-lib.mjs'
import { kitPackageIds } from '../src/upgrade/release-manifest.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'
import { createFilePatch } from '../src/upgrade/unified-diff.mjs'
import { biomeFormatter } from '../src/upgrade/upgrade-plan.mjs'

/** A bare `X.Y.Z`. There is no range language left anywhere in the plugin lifecycle. */
const BARE_VERSION = /^\d+\.\d+\.\d+$/

/**
 * The kit's ledger, or a deliberate stop.
 *
 * `readLedger` answers null when `docs/plugin-surface.json` is absent or not a surface, and **a caller that treats null as "
 * nothing is missing" has disabled its own check** — so every caller here turns it into a refusal
 * that names the fix instead.
 */
function requireLedger() {
  const ledger = readLedger(REPO_ROOT)
  if (!ledger) {
    stop(
      1,
      'error: docs/plugin-surface.json is missing or unreadable, so there is nothing to check a plugin',
      'against. Run `node packages/kit-tools/bin/plugin-api-doc.mjs` and commit what it writes.'
    )
  }
  return ledger
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

// ---------------------------------------------------------------- the API table

let apiTableCache = null
/**
 * This kit's API table (`packages/kit-tools/api.json`, shipped in every app): `{ table, reason }`,
 * the table null and `reason` saying why where there is none (a kit before 1.0).
 */
function apiTable() {
  if (!apiTableCache) apiTableCache = readApiTableState(REPO_ROOT)
  return apiTableCache
}

/** True when a manifest recorded `hashes` (an object, possibly empty). */
const recordsHashes = m =>
  typeof m?.hashes === 'object' && m.hashes !== null && !Array.isArray(m.hashes)

/**
 * Where each of `keys` (`<entry>#<name>`) is imported in `files` (`[{ path, text }]`, `path` the
 * file's place in the host): `Map<key, ['path:line', …]>`, sorted. A file need not exist yet: the
 * specifiers resolve by path alone.
 */
function importSites(files, keys) {
  const want = new Set(keys)
  const sites = new Map()
  if (want.size === 0) return sites
  for (const { path: file, text } of files) {
    if (!/\.(tsx?|jsx?|mts|mjs)$/.test(file)) continue
    let imports
    try {
      imports = moduleImports(text, file)
    } catch {
      continue
    }
    for (const imported of imports) {
      const target = resolveSpecifier(file, imported.specifier)
      if (!target || pluginIdOfPath(target) !== null || !declaredEntryOf(target)) continue
      const entry = canonicalSpecifier(target)
      for (const name of imported.names) {
        const key = `${entry}#${name}`
        if (!want.has(key)) continue
        if (!sites.has(key)) sites.set(key, [])
        sites.get(key).push(`${file}:${imported.line}`)
      }
    }
  }
  for (const list of sites.values()) list.sort()
  return sites
}

/**
 * A plugin manifest against this kit's API table, as `add` and `upgrade` decide it BEFORE any
 * write: `{ refuse: [line], warn: [line], note: [line] }`.
 *
 * - A removed member (or one this kit does not have) the plugin records a hash for: refused, with
 *   the file that imports it and what to do. Nothing overrides it: the plugin's code calls it.
 * - A member whose own signature differs from the recorded hash: refused, unless
 *   named in `--accept-changed=<entry>#<name>` (the person read the release notes), then a warning. A member whose own hash
 *   matches while a type it reaches changed: a warning naming the type.
 * - A deprecated member: a warning naming its replacement, by name, hashes or not.
 * - A plugin with no recorded hashes: compared by name only (the requirements check above it), with
 *   one note telling its author how to record them.
 *
 * `files()` gives the plugin's files as the host would hold them (`[{ path, text }]`), read only
 * when there is something to place.
 */
function apiCompatibility(m, files, args) {
  const verdict = { refuse: [], warn: [], note: [] }
  const { table, reason } = apiTable()
  const bare = args.acceptChanged === 'bare'
  const named = args.acceptChanged instanceof Set ? args.acceptChanged : new Set()
  /** A bare `--accept-changed` with nothing to compare: refused, it accepts nothing it names. */
  const bareWithNothing = why => {
    if (bare) {
      verdict.refuse.push(
        `\`--accept-changed\` names the members it accepts (\`--accept-changed=<entry>#<name>[,…]\`), and ${why}: drop the flag`
      )
    }
  }
  if (!table) {
    verdict.note.push(`api: compared by name only — ${reason}`)
    bareWithNothing('this kit has no API table to compare with')
    return verdict
  }
  const hashed = recordsHashes(m)
  const plugin = { id: m.id, version: m.version ?? null, hashesFrom: m.hashesFrom ?? null }
  const result = compareWithApiTable({ uses: m.uses, hashes: hashed ? m.hashes : null }, table)
  for (const f of result.warnings) {
    if (f.kind === 'deprecated') {
      // A member the app writes is deprecated for its kit-package form, often of the same name:
      // name the form, not the name.
      const use = appWrittenAdvice(f.entry, f.symbol) ?? (f.use ? `use ${f.use}` : null)
      verdict.warn.push(`${f.entry} :: ${f.symbol} is deprecated${use ? ` — ${use}` : ''}`)
    }
  }
  if (!hashed) {
    verdict.note.push(
      `api: ${m.id} records no hashes, so its uses are compared by name only — its author records them with \`pnpm plugin export ${m.id}\``
    )
    bareWithNothing(`${m.id} records no hashes, so no member can have changed`)
    return verdict
  }
  const accepted = result.changed.filter(f => named.has(f.key))
  const blocking = [...result.removed, ...result.changed.filter(f => !named.has(f.key))]
  const sites =
    blocking.length > 0
      ? importSites(
          files(),
          blocking.map(f => f.key)
        )
      : new Map()
  const where = f => {
    const at = sites.get(f.key)
    return at ? `used in ${at.join(', ')}` : 'used by the plugin (its manifest records it)'
  }
  for (const f of blocking) {
    verdict.refuse.push(
      `${describeApiFinding(f, table, plugin)}; ${where(f)}. To go on: ${apiFindingAdvice(f, plugin, table)}`
    )
  }
  const unaccepted = blocking.filter(f => f.kind === 'changed').map(f => f.key)
  if (unaccepted.length > 0) {
    // The exact flag, to copy once the release notes are read: the members found, and only them.
    verdict.refuse.push(
      `${bare ? '`--accept-changed` names the members it accepts. ' : ''}To accept the changed member(s) above once the kit's release notes call the change compatible: ${acceptChangedFlag([...accepted.map(f => f.key), ...unaccepted])}`
    )
  } else {
    bareWithNothing(`no member ${m.id} uses has changed`)
  }
  for (const f of accepted) {
    verdict.warn.push(`${describeApiFinding(f, table, plugin)} — accepted (--accept-changed)`)
  }
  const changedKeys = new Set(result.changed.map(f => f.key))
  for (const key of [...named].filter(k => !changedKeys.has(k)).sort()) {
    verdict.warn.push(
      `--accept-changed names ${key}, which ${m.id} uses unchanged or not at all: nothing accepted for it`
    )
  }
  for (const f of result.warnings) {
    if (
      f.kind === 'unrecorded' ||
      f.kind === 'gone-refs' ||
      f.kind === 'reaches-changed' ||
      f.kind === 'outside-api'
    ) {
      verdict.warn.push(describeApiFinding(f, table, plugin))
    }
  }
  if (verdict.refuse.length === 0) {
    verdict.note.push(
      `api: ${Object.keys(m.hashes).length} recorded hash(es) compared with ${API_TABLE_FILE}${table.kitVersion ? ` (kit ${table.kitVersion})` : ''}${plugin.hashesFrom ? `; exported against kit ${plugin.hashesFrom}` : ''}`
    )
  }
  return verdict
}

// The mirror location is shared with `scripts/release.mjs`, which fetches the same plugin
// repositories to read their manifests — one clone, not two that take turns being stale.
const WORK_DIR = PLUGIN_MIRROR_ROOT

/** The host's own Biome (`packages/kit-tools/src/gate/biome-run.mjs`, shared with `kit:upgrade`). */
const runBiome = (args, options) => runBiomeIn(REPO_ROOT, args, options)

/** Set while a nested audit runs under `--json`, so stdout stays ONE document. */
let muted = false
const out = (...lines) => {
  if (muted) return
  for (const l of lines) process.stdout.write(`${l}\n`)
}
const warn = (...lines) => {
  for (const l of lines) process.stderr.write(`${l}\n`)
}
const abs = rel => path.join(REPO_ROOT, rel)
const { git, quiet: gitQuiet } = makeGit(REPO_ROOT)

export const USAGE = `usage: node packages/kit-tools/bin/plugin.mjs <command> [options]

  add <id|repo|path>[@ref]
                          install a plugin. A bare ID is looked up in the published catalogue
                          (list --available) at its newest release tag; a PATH is read directly
                          (the authoring loop); a repo is mirrored under ${WORK_DIR}/. Prints the
                          plan and stops.
    --subdir <dir>        the plugin lives in a subdirectory of that repository
    --apply               actually install it: copy, write the five barrel lines, add dependencies
                          and record the surface
    --local               record it in the git-ignored .rocketflare.local.json sidecar rather than
                          in .rocketflare.json (implied in the kit itself)
    --no-fetch            use the cached mirror as-is (offline)
    --allow-dirty         install onto a tree with uncommitted changes
    --accept-changed=<entry>#<name>[,…]
                          install although these kit members the plugin uses have a different
                          signature from the hash it recorded (read the kit's release notes
                          first); the refusal prints the flag for the members it found. Never past
                          a member this kit removed

                          A PLUGIN PACKAGE (plugin.json beside package.json) is fetched, checked
                          against its own release.json and installed at packages/plugin-<id>/, its
                          scaffold laid into the app in the app's names; every write is planned
                          first. \`add packages/plugin-<id>\` wires the app's own package (nothing to
                          fetch or verify)

  upgrade <id>            port the plugin's own later releases in, exactly as \`pnpm kit:upgrade\`,
                          and move the host's dependencies to what the new release declares
    --to <ref> / --from <ref> / --apply / --no-fetch / --allow-dirty / --accept-changed=<…>
    --rehearse <path|url> REHEARSAL: read the releases from this repository (a local checkout, an
                          unpushed branch's fork) instead of the recorded repo. Never inferred; the
                          record keeps its repo, and the stamp's history entry names the source
    --continue           after an --apply that left rejects: once every *.rej is resolved and
                          deleted, finish it — re-apply the idempotent parts and stamp the surface

                          A plugin package: each package file merged with the app's edits (a
                          conflict keeps the app's file, held in the lock), the scaffold by the
                          kit's rule (untouched → replaced, changed → left with the diff,
                          deleted → stays deleted, new → added)

  remove <id>             uninstall: delete its directories, its barrel lines and its surface.
                          A plugin package: its package, its scaffold files still as born, barrel
                          lines, dependency, surface and lock row; refused while the plugin's
                          folders hold files you changed or added, or when it is the app's own,
                          unless --force-app-owned
    --apply / --allow-dirty
    --archive             first write a --custom migration copying its tables into schema 'archive'
    --force-app-owned     with --apply, also delete files under the plugin's appOwned paths that
                          you changed or added; without it such a removal stops

  list                    the installed plugins, one line each, with how each fits this kit's API
                          table (api fits / N removed, N changed / api by name: no hashes recorded)
    --available           instead, every plugin the published repositories hold at their newest
                          tag (id, version, installed here or not, description) — read live,
                          never cached; exit 3 when they cannot be reached. A commercial
                          repository is listed only when your git credentials can read it
  check [<id>]            audit every installed plugin; one line per failure, exit 1 on any.
                          With an id: the findings and the exit code are that plugin's, its
                          collisions with others and the host's own; every plugin is still read,
                          and the last line counts the other plugins with findings.
                          add --apply and upgrade --apply run it last, over the whole tree
    --source              also as the plugin's SOURCE (its repository's host, or authored here):
                          warn when scaffold.hashes no longer match the scaffold files (re-export
                          before a release). Never in an app, where a differing file is its edit

  export <dir> [--check]  a plugin package folder: write plugin.json \`uses\` and its release.json
                          (no release note under docs/upgrades/ is listed); \`hashes\` only when
                          plugin.json already records them, or with --hashes. Installed here, the
                          surface record takes the package's version. --check writes nothing and
                          exits 1 when either file is stale
  export <id> <dir>       copy a plugin back out into a plugin repository checkout (authoring);
                          its manifest records \`uses\` re-derived from the source, written to the
                          release manifest AND the anchor copy in the tree, so the two agree.
                          \`hashes\` (the signature hash of what it uses, from this kit's API table,
                          packages/kit-tools/api.json) and \`hashesFrom\` (that kit's version) are
                          recorded wherever the kit has the table
    --hashes              stop when the kit has no API table, rather than record no hashes
    --no-hashes           drop \`hashes\` and \`hashesFrom\` from the manifest
    --in-place            instead of copying, rewrite \`uses\` and \`hashes\` in the installed
                          manifest itself (a plugin authored or vendored here): export <id> --in-place

  convert <id>            turn an installed tree plugin into packages/plugin-<id>/ and its scaffold
                          (bin/plugin-convert.mjs; convert --help)

  --json                  on add, upgrade, remove, check and list --available: the same facts as DATA rather than prose.
                          Every step carries its kind — agent (a command plus the assertion that
                          proves it) or human (a decision the tooling stops for) — so a human step
                          is a field rather than a sentence somebody has to notice.

  -h, --help

Exit 0 ok · 1 error · 2 usage · 3 unreachable with no cached mirror · 4 applied with rejects ·
5 no ${PLUGIN_MANIFEST_FILE} at the source · 6 a requirement is unmet · 7 the target path exists ·
8 applied, but the plugin fails \`plugin check <id>\` (another plugin's failures are reported, not this exit).`

/** A member as `--accept-changed` names it, and as the API table keys it: `<entry>#<name>`. */
const ACCEPTED_MEMBER_RE = /^[^\s#,]+#[^\s#,]+$/

/**
 * The members `--accept-changed=<entry>#<name>[,…]` names, as a Set, or the usage error. Named,
 * not all at once: the person accepts the changes they read about in the kit's release notes.
 */
export function acceptedMembers(value) {
  const names = value.split(',').map(n => n.trim())
  const bad = names.filter(n => !ACCEPTED_MEMBER_RE.test(n))
  if (names.length === 0 || bad.length > 0) {
    return `--accept-changed names members as <entry>#<name>[,…] (\`--accept-changed=@/plugins/api#requestCtx\`); not: ${bad.map(n => `'${n}'`).join(', ') || "''"}`
  }
  return new Set(names)
}

/** The flag that accepts exactly `keys`, to copy. */
export const acceptChangedFlag = keys => `--accept-changed=${[...keys].sort().join(',')}`

export function parseArgs(argv) {
  const args = {
    command: null,
    positional: [],
    subdir: null,
    to: null,
    from: null,
    rehearse: null,
    source: false,
    apply: false,
    local: false,
    archive: false,
    forceAppOwned: false,
    fetch: true,
    allowDirty: false,
    json: false,
    continue: false,
    available: false,
    inPlace: false,
    check: false,
    hashes: null,
    /** null, 'bare' (refused once the changed members are known), or the Set of members named. */
    acceptChanged: null,
  }
  const takesValue = {
    '--subdir': 'subdir',
    '--to': 'to',
    '--from': 'from',
    '--rehearse': 'rehearse',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') return { help: true }
    if (a in takesValue) {
      const v = argv[++i]
      if (!v || v.startsWith('-')) return { error: `${a} needs a value` }
      args[takesValue[a]] = v
      continue
    }
    if (a === '--apply') args.apply = true
    else if (a === '--local') args.local = true
    else if (a === '--archive') args.archive = true
    else if (a === '--force-app-owned') args.forceAppOwned = true
    else if (a === '--no-fetch') args.fetch = false
    else if (a === '--allow-dirty') args.allowDirty = true
    else if (a === '--continue') args.continue = true
    else if (a === '--json') args.json = true
    else if (a === '--available') args.available = true
    else if (a === '--in-place') args.inPlace = true
    else if (a === '--check') args.check = true
    else if (a === '--source') args.source = true
    else if (a === '--hashes') args.hashes = true
    else if (a === '--no-hashes') args.hashes = false
    else if (a === '--accept-changed') args.acceptChanged = 'bare'
    else if (a.startsWith('--accept-changed=')) {
      const members = acceptedMembers(a.slice('--accept-changed='.length))
      if (typeof members === 'string') return { error: members }
      args.acceptChanged = members
    } else if (a.startsWith('-')) return { error: `unknown option '${a}'` }
    else if (!args.command) args.command = a
    else args.positional.push(a)
  }
  if (!args.command) return { error: 'a command is required' }
  return args
}

/** Thrown for every deliberate stop, so `main` has one exit path. */
class Stop extends Error {
  constructor(code, lines) {
    super(lines[0] ?? 'stopped')
    this.code = code
    this.lines = lines
  }
}
const stop = (code, ...lines) => {
  throw new Stop(code, lines)
}

// ---------------------------------------------------------------- the host

/** Everything about THIS checkout a command needs, read once. */
function loadHost() {
  let read
  try {
    read = readManifest(REPO_ROOT)
  } catch (error) {
    // A newer `format` (or a file that is not JSON): refused before anything reads or rewrites it.
    stop(1, `error: ${error instanceof Error ? error.message : String(error)}`)
  }
  const { manifest, isKit, sidecar, manifestPath, sidecarPath } = read
  if (!manifest) {
    stop(
      1,
      'error: .rocketflare.json not found — a plugin is recorded as a surface in it, so there is',
      'nowhere to record one. Run this from the root of a copy of the kit.'
    )
  }
  // A copy's root package.json carries the APP's version (the rename restarts it at 0.1.0); the
  // kit version lives in .rocketflare.json there. `hostKitVersion` is the one place that decides.
  let kitVersion
  try {
    kitVersion = hostKitVersion(
      { manifest, isKit },
      JSON.parse(readFileSync(abs('package.json'), 'utf8')).version
    )
  } catch (error) {
    stop(1, `error: ${error.message}`)
  }
  const names = manifest.app
    ? deriveNames(manifest.app.slug, manifest.app.display, { domain: manifest.app.domain })
    : null
  const tracked = git(['ls-files']).trim().split('\n')
  return {
    manifest,
    isKit,
    sidecar,
    manifestPath,
    sidecarPath,
    kitVersion,
    names,
    tracked,
    label: manifest.app ? `${manifest.app.display} (${manifest.app.slug})` : 'the kit itself',
    kitRepo: manifest.kit.repo,
    plugins: pluginSurfaces(manifest),
    sidecarIds: (sidecar?.surfaces ?? []).map(s => s.id),
    presentSurfaces: manifest.surfaces.filter(s => existsSync(abs(s.anchor))).map(s => s.id),
  }
}

/** The parsed manifest of every installed plugin but `exceptId`; an unreadable one is skipped. */
function installedManifests(host, exceptId) {
  return host.plugins.flatMap(p => {
    if (p.id === exceptId || !existsSync(abs(p.anchor))) return []
    try {
      return [JSON.parse(readFileSync(abs(p.anchor), 'utf8'))]
    } catch {
      return []
    }
  })
}

/**
 * The kit's own copy of `file` at the release this host records, in the host's names — read from
 * the mirror `kit:upgrade` keeps (`.upgrade/kit.git`), never fetched. Null in the kit repository
 * (its checkout is the kit, plugins and all) or when the mirror or the release is not there.
 */
function kitFileText(host, file) {
  if (host.isKit) return null
  const dir = path.join(REPO_ROOT, '.upgrade', 'kit.git')
  if (!existsSync(dir)) return null
  const kit = mirror(dir)
  const ref = [host.manifest.kit?.commit, host.manifest.kit?.version].find(
    r => typeof r === 'string' && r !== '' && kit.resolves(r)
  )
  if (!ref) return null
  const shown = kit.tryShow(ref, file)
  if (!shown.ok) return null
  return host.names ? applyReplacements(shown.out, host.names).text : shown.out
}

/**
 * Revert core edits a plugin no longer declares, keeping every line the host still owns: the
 * kit's release carries it (a line the kit adopted after a plugin first wrote it), the kit reserves
 * its path, or another installed plugin declares it. Returns the lines kept.
 */
function revertCoreEditsInFile(host, file, edits, others) {
  const owner = coreLineOwner(file, {
    kitText: kitFileText(host, file),
    otherEdits: others.flatMap(o => o.coreEdits ?? []),
  })
  const r = revertCoreEditsKeeping(readFileSync(abs(file), 'utf8'), edits, owner)
  writeFileSync(abs(file), r.text)
  return r.kept
}

const wranglerTomls = () =>
  ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'].filter(f => existsSync(abs(f)))

/** Both tomls through `transform`, in memory: a throw leaves every toml as it was. */
const transformWranglerTomls = transform =>
  wranglerTomls().map(f => [f, transform(readFileSync(abs(f), 'utf8'))])

/** `transformWranglerTomls`, or stop with nothing written. */
function transformWranglerTomlsOrStop(transform) {
  try {
    return transformWranglerTomls(transform)
  } catch (error) {
    stop(1, `error: ${error.message} Nothing has been written.`)
  }
}

/** Both tomls with public-site routing restored, and the patterns `prefixes` need that they lost. */
function restoreWranglerTomls(prefixes) {
  const lost = new Set()
  const routed = transformWranglerTomls(text => {
    const restored = restoreWorkerFirst(text, prefixes)
    for (const pattern of restored.lost) lost.add(pattern)
    return restored.text
  })
  return { routed, lost: [...lost] }
}

/**
 * Cron expressions no plugin upgrade or removal may take out of the tomls besides the kit's own
 * (`kitCronsIn`, the kit units of this checkout) and other plugins' (their manifests): those the kit's toml carries at the release
 * this host records, and any of `candidates` an app domain's source names — a domain has no
 * manifest, its expression is a key of its `scheduledTasks`, so a quoted literal is the record.
 */
function protectedCrons(host, candidates) {
  const kept = new Set()
  const kitToml = kitFileText(host, 'apps/web/wrangler.toml')
  if (kitToml) for (const c of tomlCrons(kitToml)) kept.add(c)
  if (candidates.length === 0) return [...kept]
  let domains = []
  try {
    domains = readUnits(REPO_ROOT, { manifest: host.manifest }).filter(u => u.kind === 'domain')
  } catch {
    // No unit lists here: no domain can hold a cron either.
  }
  for (const file of domains.flatMap(d => d.files)) {
    if (!existsSync(abs(file))) continue
    const text = readFileSync(abs(file), 'utf8')
    for (const c of candidates) if (text.includes(`'${c}'`) || text.includes(`"${c}"`)) kept.add(c)
  }
  return [...kept]
}

/** The expressions of a toml's `[triggers] crons`. */
function tomlCrons(text) {
  const extent = tomlArrayExtent(text, 'crons')
  if (!extent) return []
  const body = text.slice(extent.start, extent.end).replace(/#[^\n]*/g, '')
  return [...body.matchAll(/"([^"]*)"/g)].map(x => x[1])
}

/** The crons a plugin stops declaring, net of everything that still needs them. */
function cronsToDrop(host, before, after, others) {
  // The kit's crons as THIS checkout's kit units declare them (an edited unit's included), not
  // the list the kit shipped: a copy that moved the sweep keeps its own expression.
  const kitCrons = kitCronsIn(REPO_ROOT) ?? KIT_CRONS
  const candidates = droppedCrons(before, after, { others, kitCrons })
  if (candidates.length === 0) return []
  return droppedCrons(before, after, {
    others,
    kitCrons,
    protectedCrons: protectedCrons(host, candidates),
  })
}

function writeWranglerTomls(routed) {
  for (const [file, text] of routed) writeFileSync(abs(file), text)
}

/** The host's `.claude/settings.json` as text, or null when it is absent. */
const readClaudeSettings = () =>
  existsSync(abs(CLAUDE_SETTINGS_FILE)) ? readFileSync(abs(CLAUDE_SETTINGS_FILE), 'utf8') : null

/**
 * `.claude/settings.json` with plugin `id`'s hooks set to `hooks`, computed in memory — or a stop
 * with nothing written, when the file is not JSON. `changed` is false when the bytes are the same.
 */
function plannedClaudeSettings(host, id, hooks) {
  const before = readClaudeSettings()
  if (before === null && hooks.length === 0)
    return { before, after: null, changed: false, added: [], removed: [] }
  try {
    const r = setClaudeHooks(before, id, hooks, { installedIds: host.plugins.map(p => p.id) })
    return { before, after: r.text, changed: r.text !== before, added: r.added, removed: r.removed }
  } catch (error) {
    stop(
      1,
      `error: ${CLAUDE_SETTINGS_FILE} cannot be read as JSON (${error instanceof Error ? error.message : String(error)}).`,
      'Fix its syntax first — the plugin merges its Claude Code hooks into it. Nothing has been written.'
    )
  }
}

/** Write (or, for `after === null`, delete) the settings file a plan computed. */
function writeClaudeSettings(plan) {
  if (!plan.changed) return
  if (plan.after === null) rmSync(abs(CLAUDE_SETTINGS_FILE), { force: true })
  else writeInto(CLAUDE_SETTINGS_FILE, plan.after)
}

/** The settings change, as plan lines. */
const renderClaudeSettingsChange = (plan, heading) =>
  plan.changed
    ? [
        '',
        `${heading} (${CLAUDE_SETTINGS_FILE}${plan.before === null ? ', created' : plan.after === null ? ', deleted — nothing else was in it' : ''})`,
        ...plan.removed.map(h => `  - ${describeClaudeHook(h)}`),
        ...plan.added.map(h => `  + ${describeClaudeHook(h)}`),
      ]
    : []

/**
 * The hook problems `add` and `upgrade` refuse: the manifest's own, plus a command naming a script
 * the release does not ship at `skills/<dir>/<script>`.
 */
function claudeHookScriptProblems(manifest, has) {
  return pluginClaudeHooks(manifest).flatMap(h => {
    const parsed = parseClaudeHookCommand(h.command)
    if (!parsed) return []
    const file = `skills/${parsed.dir}/${parsed.script}`
    return has(file) ? [] : [`claudeHooks.${h.event} runs ${file}, which the plugin does not ship`]
  })
}

/** Each host file a manifest seeds, with whether it is there already — what the plan prints. */
function hostSeeds(files) {
  const targets = [...new Set(files.filter(f => f.role === 'seed').map(f => f.target))]
  return targets.map(target => ({ target, state: existsSync(abs(target)) ? 'keep' : 'seed' }))
}

/** A host workspace package's `package.json`, or null. Never throws: a caller is reporting. */
function readHostPackageJson(pkg) {
  const file = abs(path.join(pkg, 'package.json'))
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** The same file as TEXT, so a diagnostic can name the line a range actually sits on. */
const readHostPackageJsonSource = pkg => {
  const file = abs(path.join(pkg, 'package.json'))
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

/** The host `package.json` of every workspace package a manifest's `dependencies` names. */
const packageJsonsFor = manifest =>
  Object.fromEntries(
    Object.keys(manifest?.dependencies ?? {}).map(pkg => [pkg, readHostPackageJson(pkg)])
  )

/** Each installed plugin's OWN declared dependencies, for peer-clash detection. */
function installedDependencyDeclarations(host) {
  return host.plugins
    .filter(p => existsSync(abs(p.anchor)))
    .map(p => {
      try {
        const m = JSON.parse(readFileSync(abs(p.anchor), 'utf8'))
        return { id: p.id, dependencies: m.dependencies ?? {} }
      } catch {
        return { id: p.id, dependencies: {} }
      }
    })
}

function requireClean(args) {
  if (args.allowDirty) return
  const dirty = dirtyTree(REPO_ROOT)
  if (dirty !== '') {
    stop(
      1,
      'error: the git tree is not clean — commit or stash first so the install is one reviewable',
      'diff (or pass --allow-dirty). `git status --short` shows:',
      dirty
    )
  }
}

/**
 * Write `.rocketflare.json` (or the sidecar) back.
 *
 * `JSON.stringify` does not produce the bytes Biome wants — it never collapses a short array onto
 * one line — so the committed manifest is re-formatted afterwards, or the very commit an install
 * produces fails `pnpm lint`. The sidecar is git-ignored, so Biome skips it (`useIgnoreFile`) and
 * plain JSON is correct there.
 */
function writeManifestFile(file, data, { format }) {
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
  if (!format) return
  const r = runBiome(['format', '--write', path.relative(REPO_ROOT, file)], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  if (r.status !== 0) {
    warn(
      `note: could not run Biome on ${path.basename(file)} — run \`pnpm lint:fix\` before committing`
    )
  }
}

/** Add or replace a plugin surface, in the manifest or the sidecar. Returns the file written. */
function recordSurface(host, surface, { local }) {
  if (local) {
    const sidecar = { format: SIDECAR_FORMAT, ...(host.sidecar ?? { surfaces: [] }) }
    sidecar.surfaces = [...(sidecar.surfaces ?? []).filter(s => s.id !== surface.id), surface]
    writeManifestFile(host.sidecarPath, sidecar, { format: false })
    return host.sidecarPath
  }
  const raw = JSON.parse(readFileSync(host.manifestPath, 'utf8'))
  raw.surfaces = [...raw.surfaces.filter(s => s.id !== surface.id), surface]
  writeManifestFile(host.manifestPath, raw, { format: true })
  return host.manifestPath
}

function dropSurface(host, id) {
  const written = []
  if (host.sidecarIds.includes(id)) {
    const sidecar = {
      format: SIDECAR_FORMAT,
      ...host.sidecar,
      surfaces: host.sidecar.surfaces.filter(s => s.id !== id),
    }
    writeManifestFile(host.sidecarPath, sidecar, { format: false })
    written.push(host.sidecarPath)
  }
  const raw = JSON.parse(readFileSync(host.manifestPath, 'utf8'))
  if (raw.surfaces.some(s => s.id === id)) {
    raw.surfaces = raw.surfaces.filter(s => s.id !== id)
    writeManifestFile(host.manifestPath, raw, { format: true })
    written.push(host.manifestPath)
  }
  return written
}

/**
 * Every record of plugin `id`, the one in effect first: the sidecar's (`--local`, gitignored) and
 * the committed manifest's. `[{ file, raw, entry }]`, `raw` the parsed file to write back.
 */
function surfaceRecords(host, id) {
  const records = []
  for (const file of [host.sidecarPath, host.manifestPath]) {
    if (!file || !existsSync(file)) continue
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const entry = (raw.surfaces ?? []).find(s => s.id === id)
    if (entry) records.push({ file, raw, entry })
  }
  return records
}

const findSurface = (host, id) => {
  const surface = host.plugins.find(s => s.id === id)
  if (!surface) {
    stop(
      1,
      `error: no plugin '${id}' is installed. \`pnpm plugin list\` shows:`,
      ...renderList(host.plugins, { sidecarIds: host.sidecarIds }).map(l => `  ${l}`)
    )
  }
  return surface
}

// ---------------------------------------------------------------- the source

const pluginMirrorDir = repo => mirrorDirFor(repo, abs(WORK_DIR))

/** `<repo|path>[@ref]`, without mistaking the `@` of `git@github.com:…` for a ref. */
export function splitRef(spec) {
  if (existsSync(spec)) return { target: spec, ref: null }
  const at = spec.lastIndexOf('@')
  const tail = spec.slice(at + 1)
  if (at > 0 && !tail.includes('/') && !tail.includes(':')) {
    return { target: spec.slice(0, at), ref: tail }
  }
  return { target: spec, ref: null }
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', '.wrangler', '.upgrade'])

function walk(root, prefix = '') {
  const found = []
  for (const entry of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) found.push(...walk(root, rel))
    } else if (entry.isFile()) found.push(rel)
  }
  return found.sort()
}

/**
 * A plugin's tree, from a working directory or from a bare mirror, behind one seam:
 * `{ files(), read(rel), repo, ref, commit }` with `read` answering BYTES.
 *
 * A local path is read directly and never mirrored — that is the authoring loop
 * (`pnpm plugin add ../rocketflare-plugin-approvals --local`, edit in place, `plugin export`), and
 * a mirror there would serve the last commit rather than the edit being tested. A local path with
 * `@ref` is the exception: the ref is what was asked for, so it is mirrored and read at that ref.
 */
function openSource(spec, args) {
  const { target, ref } = splitRef(spec)
  const subdir = (args.subdir ?? '').replace(/^\/|\/$/g, '')
  // Its working tree holds whatever is checked out: read there, a ref would be ignored and the
  // plan would name a release it never read.
  if (existsSync(target) && statSync(target).isDirectory() && !ref) {
    const root = path.resolve(target, subdir)
    if (!existsSync(root)) stop(1, `error: ${root} does not exist`)
    const { quiet } = makeGit(path.resolve(target))
    const head = quiet(['rev-parse', 'HEAD'])
    return {
      kind: 'local',
      origin: path.resolve(target),
      remote: quiet(['remote', 'get-url', 'origin']).out.trim() || null,
      subdir,
      ref: null,
      commit: head.ok ? head.out.trim() : null,
      files: () => walk(root),
      read: rel => readFileSync(path.join(root, rel)),
      has: rel => existsSync(path.join(root, rel)),
    }
  }
  // A local repository is mirrored by its absolute path: the mirror's `origin` is resolved from
  // inside the mirror, where a relative path would name something else.
  const repo = existsSync(target) ? path.resolve(target) : target
  const m = ensureMirror(repo, pluginMirrorDir(repo), {
    fetch: args.fetch,
    cwd: REPO_ROOT,
    warn,
  })
  const full = p => (subdir === '' ? p : `${subdir}/${p}`)
  // Per-plugin tags (#181) are named for the plugin's id, which the directory usually is; a root
  // plugin, or a directory named otherwise, is asked of its manifest on the default branch.
  const id = pluginIdIn(m, subdir, full(PLUGIN_MANIFEST_FILE))
  const at =
    m.releaseRef(id, ref) ?? m.latestTagFor(id, { manifest: full(PLUGIN_MANIFEST_FILE) }) ?? 'HEAD'
  if (!m.resolves(at)) stop(1, `error: '${at}' is not in ${target}`)
  return {
    kind: 'git',
    origin: target,
    remote: target,
    subdir,
    ref: at,
    commit: m.commitOf(at),
    mirror: m,
    files: () => m.listFiles(at, subdir).map(p => (subdir === '' ? p : p.slice(subdir.length + 1))),
    read: rel => m.showRaw(at, full(rel)),
    has: rel => m.tryShow(at, full(rel)).ok,
  }
}

/**
 * The plugin id its own `<id>-vX.Y.Z` release tags would carry: the directory's name when it is a
 * valid id, else the `id` of the manifest at the mirror's HEAD, else null (lockstep tags only).
 */
function pluginIdIn(m, subdir, manifestPath) {
  const dirName = subdir.split('/').at(-1) ?? ''
  if (/^[a-z][a-z0-9-]*$/.test(dirName)) return dirName
  const shown = m.tryShow('HEAD', manifestPath)
  if (!shown.ok) return null
  try {
    const id = JSON.parse(shown.out)?.id
    return typeof id === 'string' && /^[a-z][a-z0-9-]*$/.test(id) ? id : null
  } catch {
    return null
  }
}

/**
 * Bytes → the text that lands in the host, translated when the host has been renamed. A licence
 * file (`rel`, the path inside the plugin) is never translated: it is legal text naming its
 * licensor, and the rename would put the app's name on it.
 */
function materialise(buffer, names, rel) {
  if (isBinary(buffer)) return buffer
  if (rel && isLicenceFile(rel)) return buffer
  const text = buffer.toString('utf8')
  return names ? applyReplacements(text, names).text : text
}

function writeInto(rel, content) {
  const file = containedPath(REPO_ROOT, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
}

/**
 * Stop, before a single byte moves, if any path a manifest or a release steers is one this command
 * may not touch: a manifest path outside the plugin or the repository, or a target that passes
 * through a symlink. Each `targets` entry is a repo-relative path about to be written or removed.
 */
function refuseUnsafePaths(id, manifests, targets) {
  const lines = manifests
    .flatMap(m => manifestPathProblems(m, id))
    .map(p => `  ${p.field}: ${p.path} ${p.problem}`)
  if (lines.length === 0) {
    for (const rel of new Set(targets)) {
      const problem = writePathProblem(REPO_ROOT, rel)
      if (problem) lines.push(`  ${rel} ${problem}`)
    }
  }
  if (lines.length === 0) return
  stop(
    1,
    `error: ${id} names paths this command may not touch:`,
    ...lines,
    '',
    `A plugin writes only inside its own roots (${pluginRoots(id).join(', ')}), its declared`,
    'skills and the core edits it declares, never through a symlink. Nothing has been written.'
  )
}

/** Every repo-relative path `add` or `upgrade` writes for one manifest, the release's files aside. */
const manifestWriteTargets = m => [
  ...coreEditsByFile(m).keys(),
  ...Object.keys(m.dependencies ?? {}).map(pkg => `${pkg}/package.json`),
]

// ---------------------------------------------------------------- add

/** The "## Verify" section of the note that matches this version, or of the newest one. */
function verifyText(source, version) {
  const candidates = source.has(`docs/upgrades/${version}.md`)
    ? [`docs/upgrades/${version}.md`]
    : []
  for (const f of source.files()) {
    if (/^docs\/upgrades\/\d+\.\d+\.\d+\.md$/.test(f) && !candidates.includes(f)) candidates.push(f)
  }
  for (const f of candidates.slice(0, 1)) {
    const parsed = parseNote(source.read(f).toString('utf8'))
    const body = parsed?.body.split('## Verify')[1]?.trim()
    if (body) return body
  }
  return null
}

function cmdAdd(args, host) {
  const spec = args.positional[0]
  if (!spec) stop(2, 'error: add needs a repository or a path', '', USAGE)
  if (args.apply) requireClean(args)

  const resolved = isBareId(spec) ? resolveBareId(spec, args) : null
  if (resolved) {
    if (!args.json) out(`${spec} → ${resolved.spec} --subdir ${resolved.subdir || '.'}`)
    args.subdir = resolved.subdir
  }
  const source = openSource(resolved?.spec ?? spec, args)
  if (isPackageAt(source)) return cmdAddPackage(args, host, source)
  if (!source.has(PLUGIN_MANIFEST_FILE)) {
    stop(
      5,
      `error: no ${PLUGIN_MANIFEST_FILE} at ${source.origin}${source.subdir ? `/${source.subdir}` : ''}` +
        `${source.ref ? ` (${source.ref})` : ''}.`,
      'That file is what makes a repository a plugin: it declares the id, the version, the oldest',
      'kit it supports (minKit), the host surface it uses, and everything the host has to place',
      'for it (bindings, crons, vars).'
    )
  }
  const m = JSON.parse(source.read(PLUGIN_MANIFEST_FILE).toString('utf8'))
  const idProblem = pluginIdProblem(m.id)
  if (idProblem) stop(1, `error: ${idProblem}`)
  const repo = m.repo ?? source.remote
  if (!repo) {
    stop(
      1,
      `error: ${PLUGIN_MANIFEST_FILE} declares no "repo", and ${source.origin} has no git remote.`,
      'A plugin you cannot fetch again cannot be upgraded, so the surface has nowhere to point.'
    )
  }
  // The flag somebody TYPED wins over the manifest, which wins over where the source was opened.
  // `??` here read the manifest first and fell through only on nullish — so a plugin shipping
  // `"subdir": ""`, which every root-level plugin does, beat an explicit `--subdir` and recorded a
  // root-relative surface. Nothing failed at install; the next `plugin upgrade` diffed against that
  // path and found the plugin nowhere.
  const subdir = resolveSubdir({ flag: args.subdir, manifest: m.subdir, source: source.subdir })
  const vendored = isVendored({ repo, subdir }, host.kitRepo)

  // Every path, and the refusal that is the whole point of classifying them.
  const skills = pluginSkillDirs(m)
  const hostFiles = pluginHostFiles(m)
  const files = source
    .files()
    .map(p => ({ path: p, ...classifyPluginFile(p, m.id, { skills, hostFiles }) }))
  // Claude Code hooks run on the developer's machine, inside their coding agent, so the command is
  // held to one shape — a script this plugin ships in a declared skill — and refused otherwise.
  // Host files must land in the plugin's own namespaced host roots.
  const seamProblems = [
    ...claudeHookProblems(m),
    ...claudeHookScriptProblems(m, rel => source.has(rel)),
    ...hostFileProblems(m),
    ...hostFiles
      .filter(e => !files.some(f => f.role === 'seed' && f.hostFile === e.path))
      .map(e => `hostFiles from ${JSON.stringify(e.from)} matches no file in the plugin`),
  ]
  if (seamProblems.length > 0) {
    stop(
      1,
      `error: ${m.id} declares hooks or host files this kit cannot install:`,
      ...seamProblems.map(p => `  ${p}`),
      '',
      'That is a bug in the plugin. Nothing has been written.'
    )
  }

  const refused = files.filter(f => f.role === 'refused')
  if (refused.length > 0) {
    stop(
      1,
      `error: ${refused.length} file(s) in this plugin write outside its own roots:`,
      ...refused.map(f => `  ${f.path}`),
      '',
      `A plugin owns ${pluginRoots(m.id).join(', ')} and nothing else — that is what makes an`,
      'install reversible by deleting a directory — plus the skills its manifest declares',
      '(skills/<dir>/ → .claude/skills/<dir>/) and the host files it seeds ("hostFiles").',
      'This is a bug in the plugin, not in your tree.'
    )
  }

  // A skill is read by Claude Code on its NAME and DESCRIPTION alone, so one that is misnamed or
  // undescribed is not a cosmetic fault: it is a skill that never triggers, or one that answers to
  // another plugin's name. Refused here, before anything is copied.
  const skillProblems = skills.flatMap(dir => {
    const prefix = skillDirProblem(m.id, dir)
    if (prefix) return [prefix]
    const file = `skills/${dir}/SKILL.md`
    return skillFileProblems(dir, source.has(file) ? source.read(file).toString('utf8') : null)
  })
  if (skillProblems.length > 0) {
    stop(
      1,
      `error: ${m.id} declares skills this kit cannot install:`,
      ...skillProblems.map(p => `  ${p}`),
      '',
      'That is a bug in the plugin. Nothing has been written.'
    )
  }

  // A binding type provisioning cannot create is refused HERE rather than at `provision
  // cloudflare`, which runs days later and for somebody else: a plugin declaring one would install
  // cleanly, deploy, and 503 on its first request to whatever reads it off `Cloudflare.Env`.
  const platformProblems = pluginPlatformProblems(m)
  if (platformProblems.length > 0) {
    stop(
      1,
      `error: ${m.id} declares platform resources this kit cannot provision:`,
      ...platformProblems.map(p => `  ${p}`),
      '',
      'That is a bug in the plugin. Nothing has been written.'
    )
  }

  const anchorPath = pluginAnchor(m)
  refuseUnsafePaths(
    m.id,
    [m],
    [
      ...files
        .filter(f => f.role === 'copy' || f.role === 'note' || f.role === 'seed')
        .map(f => f.target),
      anchorPath,
      ...manifestWriteTargets(m),
      ...(pluginClaudeHooks(m).length > 0 ? [CLAUDE_SETTINGS_FILE] : []),
    ]
  )

  // Target collisions. Both halves matter: a directory that is already there, and an id already
  // recorded — the second is how a re-run of `--apply` would otherwise silently reinstall.
  if (host.plugins.some(s => s.id === m.id)) {
    stop(
      7,
      `error: plugin '${m.id}' is already installed — \`pnpm plugin upgrade ${m.id}\` moves it forward`
    )
  }
  // A skill directory that is already there belongs to the kit (`rf-*`), to another plugin or to
  // the person — and an install that overwrote it could not be undone by `remove`.
  const collisions = [...pluginRoots(m.id), ...skills.map(skillTarget)].filter(r =>
    existsSync(abs(r))
  )
  if (collisions.length > 0) {
    stop(7, `error: these directories already exist:`, ...collisions.map(r => `  ${r}`))
  }

  // **The compatibility answer, computed BEFORE a single byte is copied.** `m.uses` is what this
  // plugin names of the host surface — derived from its own imports by its release, never typed by
  // an author — and the ledger is what this kit provides. The difference is a set difference over
  // strings: it cannot throw, and whatever is missing names itself and carries its replacement.
  const problems = checkRequirements({
    requires: m.requires,
    minKit: floorOf(m),
    uses: m.uses,
    ledger: requireLedger(),
    kitVersion: host.kitVersion,
    presentSurfaces: host.presentSurfaces,
    installedPlugins: host.plugins.map(p => ({ id: p.id, version: p.source?.version ?? null })),
    vendored,
  })

  // A dependency this plugin wants at a range the host — or another installed plugin — already
  // pins differently. `pnpm add` would overwrite it without a word, and `package.json` is `manual`
  // in `.rocketflare.json`, so no kit upgrade ever reconciles it. It WARNS rather than refusing (a
  // clash is often the intended change) and is surfaced as a HUMAN step, which is where the
  // taxonomy makes a decision unmissable.
  problems.push(...imagesBindingProblems(m, installedManifests(host)))
  // A plugin never edits a kit file: `coreEdits` is refused by name, before anything is copied, and
  // a malformed `dev` block with it — the rest of the manifest is `plugin check`'s, at the end.
  for (const p of pluginManifestProblems(m)) {
    if (p.field === 'coreEdits' || p.field === 'dev' || p.field.startsWith('dev.')) {
      problems.push(`${p.field}: ${p.problem} — ${p.fix}`)
    }
  }
  // A secret named after a kit key, a provisioning token or a well-known credential is refused
  // before anything is copied: provisioning reads a secret's value by its name.
  for (const p of pluginSecretProblems(m, {
    allowedSecretNames: readAllowedSecretNames(REPO_ROOT),
  })) {
    problems.push(`${p.field}: ${p.problem} — ${p.fix}`)
  }
  // The app's own domains share every namespace with plugins: an id or a table a domain already
  // holds is refused here, before anything is copied (docs/CONCEPTS.md §17).
  for (const f of incomingPluginFindings(REPO_ROOT, m, { kitManifest: host.manifest })) {
    problems.push(`${f.problem} — ${f.fix}`)
  }
  const clashes = dependencyClashes(m, {
    packageJsons: packageJsonsFor(m),
    installed: installedDependencyDeclarations(host),
  })
  // The recorded hashes against this kit's API table (`apiCompatibility`), before any write: a
  // removed member refuses, a changed signature refuses unless accepted, a deprecated one warns.
  // A manifest with no `hashes` (every release exported before they were recorded) is compared by
  // name only, above.
  const api = apiCompatibility(
    m,
    () =>
      files
        .filter(f => f.role === 'copy')
        .map(f => ({ path: f.target, text: source.read(f.path).toString('utf8') })),
    args
  )
  problems.push(...api.refuse)
  const hashWarnings = api.warn
  const byRoot = {}
  for (const root of [...pluginRoots(m.id), ...skills.map(skillTarget)]) {
    byRoot[root] = files.filter(f => f.role === 'copy' && f.root === root).length
  }
  const local = args.local || host.isKit
  const barrels = BARREL_KINDS.filter(k =>
    files.some(f => f.path === barrelTarget(k, m.id, m).half)
  )
  const seeds = hostSeeds(files)
  const settings = plannedClaudeSettings(host, m.id, pluginClaudeHooks(m))
  const plan = {
    manifest: m,
    source: { repo, subdir, ref: source.ref, commit: source.commit },
    host: {
      label: host.label,
      kitVersion: host.kitVersion,
      recordsIn: local ? path.basename(host.sidecarPath) : path.basename(host.manifestPath),
      translated: Boolean(host.names),
    },
    vendored,
    problems,
    hashWarnings,
    apiNotes: api.note,
    clashes,
    files,
    byRoot,
    barrels,
    hostSeeds: seeds,
    settingsExists: settings.before !== null,
    verify: verifyText(source, m.version),
  }
  if (args.json) out(JSON.stringify(addPlanJson(plan), null, 2))
  else out(...renderAddPlan(plan))

  if (problems.length > 0) {
    warn('', `error: ${problems.length} requirement(s) unmet — nothing written.`)
    return 6
  }
  if (!args.apply) {
    if (!args.json) out('', 'Nothing written. Read the plan, then re-run with --apply to install.')
    return 0
  }

  // --- apply
  // Computed before the first copy: a toml with no array to rewrite must stop an install whole.
  const routed = declaresPublicSites(m) ? transformWranglerTomlsOrStop(applyWorkerFirstAll) : []
  let written = 0
  const targets = []
  for (const f of files) {
    if (f.role !== 'copy' && f.role !== 'note') continue
    writeInto(f.target, materialise(source.read(f.path), host.names, f.path))
    targets.push(f.target)
    written += 1
  }
  // Host files: only where nothing is there. A file the developer already has — from an earlier
  // install, or their own — is theirs, and is never overwritten.
  const seededTargets = []
  for (const f of files) {
    if (f.role !== 'seed' || existsSync(abs(f.target))) continue
    writeInto(f.target, materialise(source.read(f.path), host.names, f.path))
    seededTargets.push(f.target)
  }
  writeClaudeSettings(settings)
  // **The anchor is a COPY, not a second thing an author keeps in step.** It used to be a file the
  // plugin shipped alongside its release manifest, and the two drifted the moment a release stamped
  // one and not the other: every install of `analytics` 2.0.1 then failed the audit with "plugin.json
  // says X and the surface says Y", over code that was perfectly correct. Writing it from the source
  // manifest here makes that state unrepresentable.
  writeInto(anchorPath, materialise(source.read(PLUGIN_MANIFEST_FILE), host.names))
  if (!targets.includes(anchorPath)) targets.push(anchorPath)
  for (const kind of barrels) {
    const file = abs(BARRELS[kind].file)
    writeFileSync(file, addBarrelLine(readFileSync(file, 'utf8'), kind, m.id, m))
  }
  // A plugin's dev wiring is its manifest's `dev` block, read by the kit at start-up: no core file
  // is written. A manifest declaring `coreEdits` was refused above.
  writeWranglerTomls(routed)
  // Said again at the moment it happens, not only in the plan: `pnpm add` is about to overwrite
  // the range, and stderr is what a log keeps.
  for (const c of clashes) warn(`warning: ${describeClash(c)}`)
  const addedDependencies = installDependencies(m, 'add')
  const formatted = formatWritten([
    // Skills are markdown for an agent, not code Biome formats.
    ...targets.filter(t => !t.startsWith(SKILLS_ROOT)),
    ...seededTargets,
    ...barrels.map(k => BARRELS[k].file),
  ])
  const recordedIn = recordSurface(
    host,
    buildPluginSurface(m, {
      repo,
      subdir,
      commit: source.commit,
      at: new Date().toISOString().slice(0, 10),
      addedDependencies,
    }),
    { local }
  )
  out(
    '',
    `✔ ${written} file(s) copied${host.names ? ' and translated' : ''}`,
    `✔ ${barrels.length} barrel line(s) written`,
    ...(seeds.length > 0
      ? [
          `✔ host files: ${seededTargets.length} seeded, ${seeds.filter(s => s.state === 'keep').length} kept (already there) — yours from now on`,
        ]
      : []),
    ...(settings.changed
      ? [`✔ ${settings.added.length} Claude Code hook(s) merged into ${CLAUDE_SETTINGS_FILE}`]
      : []),
    ...(routed.length > 0
      ? ['✔ run_worker_first and not_found_handling set in both tomls for public sites']
      : []),
    ...(formatted ? [`✔ ${formatted}`] : []),
    `✔ surface '${m.id}' recorded in ${path.relative(REPO_ROOT, recordedIn)}`,
    ...writeDeclarations(m),
    '',
    'Now work the steps above — the schema migration first; nothing else can run until the tables',
    'exist. Each AGENT step names the assertion that proves it; each HUMAN step is a decision.'
  )
  return auditAfterApply(args, m.id)
}

/**
 * The plugin's toml declarations — binding blocks with placeholder ids, crons, vars — through the
 * one writer provisioning uses (`pnpm provision declarations`), so a plugin's KV and R2 work under
 * `pnpm dev` the moment it lands instead of 503ing until someone hand-writes a block. Best-effort:
 * a host without the provisioning scripts (or a failure) is a note with the command to run.
 */
/**
 * The egress value check's report: `apps/web/scripts/tool-egress.ts` calls every unit's
 * `tools(ctx)` with a stub context under tsx and prints one JSON document. `null` when it cannot
 * run here (no script, no tsx, a crash) — the caller then reads every plugin statically.
 */
function readToolEgressReport() {
  if (!existsSync(abs('apps/web/scripts/tool-egress.ts'))) return null
  const r = spawnSync('pnpm', ['--dir', 'apps/web', 'exec', 'tsx', 'scripts/tool-egress.ts'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
  if (r.error || r.status !== 0) return null
  try {
    const report = JSON.parse(r.stdout)
    return Array.isArray(report?.tools) && Array.isArray(report?.unreadable) ? report : null
  } catch {
    return null
  }
}

/**
 * What `m` declares that is not in BOTH tomls yet, one line each: a cron of `[triggers] crons`, a
 * binding name, a non-secret `[vars]` key. A toml that cannot be read counts as holding nothing.
 */
function missingDeclarations(m) {
  const tomls = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'].map(f =>
    existsSync(abs(f)) ? readFileSync(abs(f), 'utf8') : ''
  )
  const inBoth = test => tomls.every(test)
  const out = []
  for (const c of manifestCrons(m))
    if (!inBoth(t => tomlCrons(t).includes(c))) out.push(`cron "${c}" ([triggers] crons)`)
  for (const b of m.bindings ?? []) {
    const name = b?.binding ?? b?.className
    if (!name) continue
    const line = new RegExp(`^\\s*(binding|name|class_name)\\s*=\\s*"${name}"`, 'm')
    if (!inBoth(t => line.test(t))) out.push(`binding ${name} (${b.type ?? 'binding'})`)
  }
  for (const v of m.vars ?? []) {
    const key = typeof v === 'string' ? v : (v?.key ?? v?.name)
    if (!key || (typeof v === 'object' && v?.secret)) continue
    const line = new RegExp(`^\\s*${key}\\s*=`, 'm')
    if (!inBoth(t => line.test(t))) out.push(`var ${key} ([vars])`)
  }
  return out
}

function writeDeclarations(m) {
  const declares = ['bindings', 'crons', 'vars'].some(k => (m[k] ?? []).length > 0)
  if (!declares) return []
  if (!existsSync(abs('packages/kit-tools/bin/provision.ts'))) return []
  const r = spawnSync(
    'pnpm',
    [
      '--dir',
      'apps/web',
      'exec',
      'tsx',
      '../../packages/kit-tools/bin/provision.ts',
      'declarations',
    ],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    }
  )
  if (r.error || r.status !== 0) {
    // Say exactly what is missing — nothing when both tomls already hold every declaration (an
    // upgrade that changed none of them) — and why the writer did not run.
    const missing = missingDeclarations(m)
    if (missing.length === 0) return []
    const lastLine = text =>
      String(text ?? '')
        .trim()
        .split('\n')
        .filter(Boolean)
        .at(-1)
    const why =
      r.error?.message ?? lastLine(r.stderr) ?? lastLine(r.stdout) ?? `exit status ${r.status}`
    warn(
      `note: ${m.id ?? 'the plugin'} declares what the tomls do not hold yet, and writing it failed`,
      `  (\`pnpm provision declarations\`: ${why}):`,
      ...missing.map(x => `  ${x}`),
      '  That command writes them into both tomls, offline (binding ids stay placeholders until',
      '  `/rf-provision`): run it once the error is fixed.'
    )
    return []
  }
  return [
    '✔ bindings (placeholder ids), crons and vars written to both tomls — `/rf-provision` fills the ids',
  ]
}

/**
 * `plugin check` over the tree an `--apply` just wrote — the last step of `add` and `upgrade`.
 *
 * The audit's findings (imports past the declared entries, namespacing, a table two plugins
 * declare) are invisible to the compiler and to the tests: an undeclared import compiles, and only
 * breaks at the NEXT upgrade. So they are checked where they can still be acted on — the moment
 * the plugin lands — rather than in every commit's gate. The files stay written either way: a
 * failure names the file, the line and the edit, and `pnpm plugin remove` undoes the install.
 */
function auditAfterApply(args, id = null) {
  // Scoped to the plugin just written: its findings, its collisions and the host's own decide the
  // exit code, and another plugin's are counted in the scope line (`check <id>`), never this
  // command's failure — an upgrade cannot fix a neighbour, and exiting 8 for one says it should.
  const host = loadHost()
  const scope = id && host.plugins.some(p => p.id === id) ? id : null
  out('', `— pnpm plugin check${scope ? ` ${scope}` : ''} —`)
  muted = Boolean(args.json)
  let code
  try {
    code = cmdCheck(
      { ...args, positional: scope ? [scope] : [], json: false, pendingMigrations: true },
      host
    )
  } finally {
    muted = false
  }
  if (code === 0) return 0
  warn(
    '',
    `error: written, but the tree fails \`pnpm plugin check${scope ? ` ${scope}` : ''}\`` +
      (args.json ? ' — run it for the findings.' : ' (above).') +
      ` Fix what it names, or \`pnpm plugin remove${scope ? ` ${scope}` : ''}\` the plugin.`
  )
  return 8
}

/**
 * Biome over what was just written — a translated plugin file is not formatted for the app's
 * names (`formatWritten` in `packages/kit-tools/src/gate/biome-run.mjs`, which `kit:upgrade` runs too).
 */
const formatWritten = paths => formatWrittenIn(REPO_ROOT, paths, { warn })

/**
 * Dependencies are the HOST's: a plugin declares them, the host installs them into its own
 * packages. `remove` deliberately only PRINTS the inverse — `pnpm remove` on a package something
 * else has meanwhile started importing is a broken build that re-running the command cannot undo.
 */
function installDependencies(m, verb) {
  if (verb !== 'add') {
    for (const [pkg, deps] of Object.entries(m.dependencies ?? {})) {
      const names = Object.keys(deps ?? {})
      if (names.length > 0) out(`  pnpm --dir ${pkg} remove ${names.join(' ')}`)
    }
    return
  }
  // Only what the host does not already hold inside the declared range — re-adding the rest would
  // let `pnpm add` move an operator's pin, and makes a re-run write nothing. Returns what the host
  // did not declare at all before, for the surface's `addedDependencies`.
  const packageJsons = packageJsonsFor(m)
  const install = dependenciesToInstall(m, packageJsons)
  changeDependencies(install)
  return newlyAddedDependencies(install, packageJsons)
}

/**
 * The one place a host `package.json` is changed for a plugin — `add` and `upgrade` both.
 *
 * `remove` (per package, names) is dropped by editing the file; `install` (per package, name →
 * range) goes through `pnpm add` and then has the DECLARED range written back, because `pnpm add
 * name@^2.2.4` saves `^<resolved>` (`^2.3.0` once 2.3.0 is out), not what the plugin asked for.
 * Then ONE `pnpm install --no-frozen-lockfile` re-keys the lockfile to what the files now say —
 * `--no-frozen-lockfile` because CI sets frozen by default and this run is, by definition, the one
 * changing the lockfile; the resolved versions stay. Nothing to do runs nothing.
 */
function changeDependencies(install = {}, remove = {}) {
  let rekey = false
  for (const [pkg, names] of Object.entries(remove)) {
    if (names.length === 0) continue
    const file = abs(path.join(pkg, 'package.json'))
    const before = readFileSync(file, 'utf8')
    const after = withoutDependencies(before, names)
    if (after === before) continue
    out(`  ${pkg}/package.json: remove ${names.join(' ')}`)
    writeFileSync(file, after)
    rekey = true
  }
  for (const [pkg, deps] of Object.entries(install)) {
    const specs = Object.entries(deps).map(([n, v]) => `${n}@${v}`)
    if (specs.length === 0) continue
    out(`  pnpm --dir ${pkg} add ${specs.join(' ')}`)
    const r = spawnSync('pnpm', ['--dir', pkg, 'add', ...specs], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    })
    if (r.status !== 0)
      stop(1, `error: \`pnpm --dir ${pkg} add\` failed — install it yourself, then re-run`)
    const file = abs(path.join(pkg, 'package.json'))
    const before = readFileSync(file, 'utf8')
    const after = pinDeclaredRanges(before, deps)
    if (after === before) continue
    writeFileSync(file, after)
    rekey = true
  }
  if (!rekey) return
  out('  pnpm install --no-frozen-lockfile   # the lockfile, in step with the declared ranges')
  const i = spawnSync('pnpm', ['install', '--no-frozen-lockfile'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  })
  if (i.status !== 0)
    stop(1, '`pnpm install` failed after changing package.json — run it yourself, then re-run')
}

// ---------------------------------------------------------------- upgrade

/** The frontmatter fields a PLUGIN note may carry beyond the kit's own. */
const PLUGIN_NOTE_FIELDS = [
  'requires_kit',
  'requires_plugins',
  'migrations',
  'data_migrations',
  'touches_registries',
]

/** This checkout's own remotes' URLs, read once: an app's own plugin may record one as its repo. */
let ownRemotes = null
function appRemotes() {
  ownRemotes ??= gitQuiet(['remote', '-v'])
    .out.split('\n')
    .map(line => line.split(/\s+/)[1])
    .filter(Boolean)
  return ownRemotes
}

/** Why `surface` is a tree plugin this app wrote itself (no release to read), or null. */
function appOwnedReason(host, surface) {
  if (isPackageSurface(surface) || isVendored(surface.source ?? {}, host.kitRepo)) return null
  return appOwnedTreeReason(surface, { kitRepo: host.kitRepo, remotes: appRemotes() })
}

function cmdUpgrade(args, host) {
  const id = args.positional[0]
  if (!id) stop(2, 'error: upgrade needs a plugin id', '', USAGE)
  const surface = findSurface(host, id)
  const source = surface.source ?? {}

  // A vendored plugin ships INSIDE the kit, so its history is the kit's history and porting it
  // separately would apply the same bytes twice, from two chains that cannot both be right. The
  // same for a vendored package: the kit's release manifest seals it, and `kit:upgrade` replaces it.
  if (isVendored(source, host.kitRepo)) {
    out(
      `${id} is vendored — it ships inside ${host.kitRepo} with no subdirectory, so the kit release`,
      'that moves it forward is the one that moves it. Upgrade it with `pnpm kit:upgrade`.'
    )
    return 0
  }
  if (isPackageSurface(surface)) return cmdUpgradePackage(args, host, surface)
  // The app's own plugin has no release anywhere: nothing to upgrade from, and its recorded repo
  // (often absent, `.`, or the app's own remote) is no place to look for one. Unless a rehearsal
  // names where to read releases from.
  const ownReason = args.rehearse ? null : appOwnedReason(host, surface)
  if (ownReason) {
    const dirs = surfaceDirectories(surface).filter(d => existsSync(abs(d)))
    out(
      `${id} is this app's own plugin (${ownReason}): no release of it exists anywhere else, so there is nothing to upgrade it from.`,
      `  To change it, edit it in place: ${dirs.length > 0 ? dirs.map(d => `${d}/`).join(', ') : path.dirname(surface.anchor)}.`,
      `  To make it a plugin package (packages/plugin-${id}/, sealed by its own release.json): \`pnpm plugin convert ${id}\` (a plan; --apply writes it).`
    )
    return 0
  }
  // `--continue` finishes an apply that left rejects, so the tree is dirty by definition. The plan
  // is recomputed from the same recorded `from` (an unfinished apply never stamps), which is what
  // makes it the same plan.
  if (args.continue) args.apply = true
  else if (args.apply) requireClean(args)

  // An app records its OWN in-tree plugins too, often with a repo that does not exist or that
  // this machine cannot read. Said once, before any clone, rather than after two failed clones
  // and git's own error text — which never mention that the plugin lives only here.
  const unreachable = () =>
    stop(
      3,
      `error: ${id} has no reachable source (repo ${source.repo ?? 'not recorded'}).`,
      `If it is your own plugin, it lives only in this app: edit it in place under ${surface.anchor ? path.dirname(surface.anchor) : `apps/web/src/plugins/${id}`}/.`,
      'If it is published, check the repo URL recorded for it and your access, then re-run.'
    )
  // **A rehearsal reads another repository, and says so.** `--rehearse` is the only way to read
  // releases from anywhere but the recorded `repo` — a local checkout holding an unpushed branch,
  // to try a release before it is published. It is never inferred, it has its own mirror (so the
  // published one is never repointed), the recorded `repo` is never rewritten, and the stamp's
  // history entry names it.
  const rehearsal = args.rehearse
    ? existsSync(args.rehearse)
      ? path.resolve(args.rehearse)
      : args.rehearse
    : null
  const readFrom = rehearsal ?? source.repo
  const mirrorDir = !readFrom
    ? null
    : rehearsal
      ? mirrorDirFor(
          rehearsal,
          abs(
            path.join(
              WORK_DIR,
              'rehearsal',
              createHash('sha256').update(rehearsal).digest('hex').slice(0, 12)
            )
          )
        )
      : pluginMirrorDir(source.repo)
  if (!mirrorDir) unreachable()
  if (!existsSync(mirrorDir) && args.fetch && !repoReachable(readFrom, REPO_ROOT)) {
    if (rehearsal) stop(3, `error: --rehearse ${rehearsal} cannot be read as a git repository.`)
    unreachable()
  }
  let m
  try {
    m = ensureMirror(readFrom, mirrorDir, { fetch: args.fetch, cwd: REPO_ROOT, warn })
  } catch (err) {
    if (err?.exitCode === 3 && !rehearsal) unreachable()
    throw err
  }
  if (rehearsal) {
    warn(
      `note: rehearsal — reading ${id}'s releases from ${rehearsal}, not ${source.repo ?? 'its recorded repo'}.`,
      '      The record keeps its repo; a later `plugin upgrade` without --rehearse reads that again.'
    )
  }
  const subdir = (source.subdir ?? '').replace(/^\/|\/$/g, '')
  const relative = subdir === '' ? null : subdir
  const manifestInRepo = subdir === '' ? PLUGIN_MANIFEST_FILE : `${subdir}/${PLUGIN_MANIFEST_FILE}`
  const from = m.releaseRef(id, args.from) ?? source.commit
  if (!from) {
    stop(
      1,
      `error: ${id}'s surface records no source commit, so there is no baseline to diff from.`,
      'Pass --from <ref> with the release it was installed at (its CHANGELOG is the best guess).'
    )
  }
  if (!m.resolves(from)) stop(1, `error: '${from}' is not in ${readFrom}`)
  const to = m.releaseRef(id, args.to) ?? m.latestTagFor(id, { manifest: manifestInRepo }) ?? 'HEAD'
  if (!m.resolves(to)) stop(1, `error: '${to}' is not in ${readFrom}`)
  if (m.commitOf(from) === m.commitOf(to)) {
    out(`${id} is already at ${to} — nothing to do.`)
    return 0
  }
  const toVersion = parseReleaseTag(to)?.version ?? null
  // The next major may be a plugin package: a different shape, never ported over the tree.
  const packageAtTarget = name => m.tryShow(to, subdir === '' ? name : `${subdir}/${name}`).ok
  if (
    packageAtTarget(PACKAGE_PLUGIN_MANIFEST) &&
    packageAtTarget('package.json') &&
    !packageAtTarget(PLUGIN_MANIFEST_FILE)
  )
    return refuseTreeToPackage(id, surface, toVersion ?? to, { m, from, to, subdir, host })

  const notes = notesBetween(m, to, {
    after: source.version ?? null,
    through: toVersion,
    dir: subdir === '' ? 'docs/upgrades' : `${subdir}/docs/upgrades`,
  })

  // The plugin's OWN manifest, at the version being installed — read BEFORE anything is applied,
  // because the anchor `plugin.json` in the tree is one of the files the patch overwrites.
  //
  // It is what `requires` and `coreEdits` must come from. The surface records what the plugin said
  // on the day it was first installed, and leaving either frozen there is how a plugin that raised
  // its floor, or that started needing a line in a core file, arrives silently broken.
  const pluginManifestPath =
    subdir === '' ? PLUGIN_MANIFEST_FILE : `${subdir}/${PLUGIN_MANIFEST_FILE}`
  const shownManifest = m.tryShow(to, pluginManifestPath)
  let targetManifest = null
  if (shownManifest.ok) {
    try {
      targetManifest = JSON.parse(shownManifest.out)
    } catch {
      stop(1, `error: ${pluginManifestPath} at ${to} is not valid JSON — a bug in the plugin.`)
    }
  }
  const others = installedManifests(host, id)
  // Checked as `plugin check` checks the installed one, before a byte of the release is written.
  const targetProblems = targetManifest
    ? [
        ...pluginManifestProblems(targetManifest, {
          allowedSecretNames: readAllowedSecretNames(REPO_ROOT),
        }).map(p => `${p.field}: ${p.problem}`),
        ...imagesBindingProblems(targetManifest, others),
      ]
    : []
  if (targetProblems.length > 0) {
    stop(
      1,
      `error: ${pluginManifestPath} at ${to} cannot be installed — a bug in the plugin:`,
      ...targetProblems.map(p => `  ${p}`),
      'Nothing has been written.'
    )
  }
  const installedManifest = existsSync(abs(surface.anchor))
    ? JSON.parse(readFileSync(abs(surface.anchor), 'utf8'))
    : {}
  // The release against this kit's API table, before a byte of it is written: a member it records
  // a hash for that this kit removed or changed stops the upgrade here (`apiCompatibility`).
  if (targetManifest) {
    const api = apiCompatibility(
      targetManifest,
      () =>
        m.listFiles(to, subdir).flatMap(p => {
          const rel = subdir === '' ? p : p.slice(subdir.length + 1)
          const c = classifyPluginFile(rel, id)
          return c.role === 'copy'
            ? [{ path: c.target, text: m.showRaw(to, p).toString('utf8') }]
            : []
        }),
      args
    )
    const tell = args.json ? () => {} : out
    for (const n of api.note) tell(n)
    for (const w of api.warn) tell(`warning: ${w}`)
    if (api.refuse.length > 0) {
      warn(
        '',
        `error: ${id} ${toVersion ?? to} does not fit this kit's API:`,
        ...api.refuse.map(r => `  ✖ ${r}`),
        '',
        'Nothing written.'
      )
      return 6
    }
  }

  // Classified against every skill either side declares: one the new release adds is declared by
  // it, and one it stops declaring still has to be recognised so its directory can be removed
  // below rather than refused as a stranger or left to rot.
  const targetSkills = pluginSkillDirs(targetManifest ?? installedManifest)
  const droppedSkills = pluginSkillDirs(installedManifest).filter(d => !targetSkills.includes(d))
  // Both sides: a release that adds the field is already protected, and one that drops it has not
  // made the developer's files the plugin's again.
  const appOwned = [
    ...new Set([...pluginAppOwned(installedManifest), ...pluginAppOwned(targetManifest)]),
  ]
  // Host files of BOTH sides are the developer's: a release changing one upstream is reported and
  // never applied, and one a release stops declaring is not made the plugin's again.
  const installedHostFiles = pluginHostFiles(installedManifest)
  const targetHostFiles = pluginHostFiles(targetManifest ?? installedManifest)
  const allHostFiles = [
    ...targetHostFiles,
    ...installedHostFiles.filter(e => !targetHostFiles.some(t => t.from === e.from)),
  ]
  const changes = collectChanges(m, from, to, { relative })
  const files = changes.map(c => ({
    ...c,
    ...classifyPluginFile(c.path, id, {
      skills: [...targetSkills, ...droppedSkills],
      hostFiles: allHostFiles,
    }),
  }))
  const refused = files.filter(f => f.role === 'refused')
  if (refused.length > 0) {
    stop(
      1,
      `error: ${refused.length} changed file(s) fall outside ${id}'s roots:`,
      ...refused.map(f => `  ${f.path}`)
    )
  }
  // A host-file entry this release ADDS is seeded where nothing is there — the same rule `add`
  // follows. One the installed release already declared is never written again, even if the
  // developer deleted it: that deletion was theirs to make.
  const newHostFiles = targetHostFiles.filter(e => !installedHostFiles.some(i => i.path === e.path))
  const toFiles =
    newHostFiles.length > 0
      ? m.listFiles(to, subdir).map(p => (subdir === '' ? p : p.slice(subdir.length + 1)))
      : []
  const newSeeds = [
    ...new Map(
      toFiles.flatMap(p => {
        const c = classifyPluginFile(p, id, { hostFiles: newHostFiles })
        return c.role === 'seed' ? [[c.target, { path: p, target: c.target }]] : []
      })
    ).values(),
  ].filter(s => !existsSync(abs(s.target)))
  // The release's hooks replace the installed ones: computed now, so the plan can show the change
  // and a settings file that is not JSON stops the upgrade before anything is written.
  const settings = targetManifest
    ? plannedClaudeSettings(host, id, pluginClaudeHooks(targetManifest))
    : { changed: false, added: [], removed: [] }
  const targetHookProblems = targetManifest
    ? claudeHookScriptProblems(
        targetManifest,
        rel => m.tryShow(to, subdir === '' ? rel : `${subdir}/${rel}`).ok
      )
    : []
  if (targetHookProblems.length > 0) {
    stop(
      1,
      `error: ${pluginManifestPath} at ${to} cannot be installed — a bug in the plugin:`,
      ...targetHookProblems.map(p => `  ${p}`),
      'Nothing has been written.'
    )
  }
  refuseUnsafePaths(
    id,
    [targetManifest ?? {}, installedManifest, { anchor: surface.anchor, paths: surface.paths }],
    [
      ...files
        .filter(f => (f.role === 'copy' || f.role === 'note') && f.change !== 'deleted')
        .map(f => f.target),
      ...newSeeds.map(s => s.target),
      ...files.filter(f => f.role === 'copy' && f.change !== 'added').map(f => f.target),
      ...manifestWriteTargets(targetManifest ?? {}),
      ...manifestWriteTargets(installedManifest),
      ...(settings.changed ? [CLAUDE_SETTINGS_FILE] : []),
    ]
  )

  // Every note's `requires_kit` is checked against THIS kit, because a plugin release may raise
  // its floor and the whole point of the range is that nobody finds out at the gate.
  const workRoot = abs(path.join(WORK_DIR, 'work', id, toVersion ?? to.slice(0, 12)))
  const artifacts = makeWriter(workRoot)
  artifacts.reset()

  const patches = []
  const added = []
  const warnings = []
  const skillDeletes = []
  const appOwnedLeft = []
  const hostFilesLeft = []
  // Files the release no longer ships (deleted, or moved: `--no-renames` sees a move as a delete
  // and an add). One unchanged since install is REMOVED; one the app changed is reported and left.
  const goneRemoved = []
  const editedGone = []
  // Files the app has not changed since install: written whole from the target (`added` too).
  const replaced = []
  // Files the app changed and the release changed too, merged three ways (base: the installed
  // release's file, ours: the app's, theirs: the new release's). A clean merge is written; a
  // conflict leaves the app's file as it is, with the release's change beside it in `<file>.rej`.
  const merged = []
  const alreadyMerged = []
  const conflicts = []
  // Every changed file of the release, by what this upgrade does with it: the plan's counts are
  // these, so they add up to the number of files the release changed.
  const disposition = new Map()
  const settle = (f, what) => {
    if (!disposition.has(f.path)) disposition.set(f.path, what)
  }
  const inRepo = rel => (subdir === '' ? rel : `${subdir}/${rel}`)
  const deletedHere = []
  /** A conflict: the app's file is kept as it is, the release's change goes beside it as a reject. */
  const conflict = (f, reject) => {
    conflicts.push({ path: f.target, reject })
    settle(f, 'conflicting with your changes (kept as yours, *.rej beside the file)')
  }
  /**
   * **One file the release ships, against what the app has at its path.** Absent: written when the
   * release adds it, left out when the installed release shipped it (the app deleted it). The
   * release's bytes already, or the installed release's bytes (raw, or formatted as `add` left
   * them, line endings aside): replaced. Anything else — an edit, the app's own file at a path the
   * release now uses, a symlink — is the app's: merged three ways (base: the installed release's
   * file, or nothing for a file new in the release), a clean merge written in the file's own line
   * endings, a conflict kept as the app's with the release's change in `<file>.rej`. Nothing is
   * ever written through a symlink. Only where `git merge-file` cannot run on text is a patch
   * made, applied with `--reject`.
   */
  const decide = (f, { format }) => {
    const theirs = Buffer.from(materialise(m.showRaw(to, inRepo(f.path)), host.names, f.path))
    const shownBase = m.tryShow(from, inRepo(f.path))
    const base = shownBase.ok
      ? Buffer.from(materialise(m.showRaw(from, inRepo(f.path)), host.names, f.path))
      : null
    const target = abs(f.target)
    if (!existsSync(target) && !isSymlink(target)) {
      if (base) {
        deletedHere.push(f.target)
        settle(f, 'deleted here (left deleted)')
        return
      }
      artifacts.write(path.join('added', f.target), theirs)
      added.push(f.target)
      settle(f, 'added')
      return
    }
    if (isSymlink(target) || lstatSync(target).isDirectory()) {
      conflict(f, rejectText(f.target, base, theirs))
      return
    }
    const ours = readFileSync(target)
    const shape = bytes => (format && !isBinary(bytes) ? formattedLikeAdd(f.target, bytes) : bytes)
    const same = (x, y) => x.equals(y) || (!isBinary(x) && !isBinary(y) && sameText(x, y))
    if (same(ours, theirs) || same(ours, Buffer.from(shape(theirs)))) {
      alreadyMerged.push(f.target)
      settle(f, 'already in your copy')
      return
    }
    if (base && (same(ours, base) || same(ours, Buffer.from(shape(base))))) {
      artifacts.write(path.join('added', f.target), inEolOf(ours, theirs))
      added.push(f.target)
      replaced.push(f.target)
      settle(f, 'replaced')
      return
    }
    if ([ours, theirs, ...(base ? [base] : [])].some(x => isBinary(x))) {
      conflict(
        f,
        `binary file: the release's version is at ${path.relative(REPO_ROOT, path.join(workRoot, 'theirs', f.target))}\n`
      )
      artifacts.write(path.join('theirs', f.target), theirs)
      return
    }
    const result = mergeThreeWay(path.join(workRoot, 'merge', f.target), {
      base: base === null ? Buffer.alloc(0) : lf(shape(base)),
      ours: lf(ours),
      theirs: lf(shape(theirs)),
    })
    if (result?.state === 'same') {
      alreadyMerged.push(f.target)
      settle(f, 'already in your copy')
      return
    }
    if (result?.state === 'clean') {
      artifacts.write(path.join('merged', f.target), inEolOf(ours, result.bytes))
      merged.push(f.target)
      settle(f, 'merged with your changes')
      return
    }
    if (result?.state === 'conflict') {
      // The merge with its conflict markers, for reference; the app's file is not touched.
      artifacts.write(path.join('conflicts', f.target), result.bytes)
      conflict(f, rejectText(f.target, base === null ? null : shape(base), shape(theirs)))
      return
    }
    patchOne(f)
  }
  /** `git merge-file` could not run: the release's diff as a patch, applied with --reject. */
  const patchOne = f => {
    const raw = m.run([
      'diff',
      '--no-renames',
      ...(relative ? [`--relative=${relative}`] : []),
      from,
      to,
      '--',
      inRepo(f.path),
    ])
    const blocks = splitDiff(raw)
    if (blocks.length === 0) {
      settle(f, 'skipped')
      return
    }
    settle(f, 'patched')
    try {
      const translated = blocks
        .map(b => {
          // The kit itself (no `app`) has no names to translate into: null leaves every line as
          // the plugin wrote it.
          const t = translateBlock(b, host.names, { translate: Boolean(host.names) })
          if (countLines(stripIndexLines(b.raw)) !== countLines(t)) {
            throw new Error(`translation changed the line count of ${f.path}`)
          }
          return t
        })
        .join('')
      artifacts.write(path.join('files', `${f.target}.patch`), translated)
      patches.push({ path: f.target, text: translated })
    } catch (err) {
      warnings.push(`${f.path}: ${err.message}`)
    }
  }
  for (const f of files) {
    if (f.role === 'seed') {
      hostFilesLeft.push(f.target)
      settle(f, 'host files left alone')
      continue
    }
    if (f.target && isAppOwnedPath(f.target, appOwned)) {
      appOwnedLeft.push(f.target)
      settle(f, 'appOwned left alone')
      continue
    }
    if (f.role === 'note') {
      if (f.change !== 'deleted')
        artifacts.write(path.join('notes', path.basename(f.path)), m.show(to, inRepo(f.path)))
      settle(f, 'release notes (docs/plugins/<id>/upgrades/)')
      continue
    }
    if (f.role === 'fragment' || f.role === 'meta') {
      if (f.change !== 'deleted')
        artifacts.write(path.join('reference', f.path), m.show(to, inRepo(f.path)))
      settle(f, 'reference only (not installed)')
      continue
    }
    if (f.role === 'repo-only') {
      settle(f, "the plugin repository's own (not installed)")
      continue
    }
    // A file the release no longer ships (deleted, a dropped skill's, or a binary that is gone):
    // removed when unchanged since install, left when the app changed it.
    const gone =
      (f.role === 'copy' || f.skill) &&
      (f.change === 'deleted' ||
        (f.skill && droppedSkills.includes(f.skill)) ||
        !m.tryShow(to, inRepo(f.path)).ok)
    if (gone) {
      const left = goneFileState(f, { m, from, inRepo, names: host.names })
      if (left === 'unchanged') (f.skill ? skillDeletes : goneRemoved).push(f.target)
      else if (left === 'edited') editedGone.push(f.target)
      settle(
        f,
        left === 'unchanged'
          ? 'removed'
          : left === 'edited'
            ? 'no longer shipped, but edited here (left)'
            : 'no longer shipped, already gone here'
      )
      continue
    }
    if (f.role !== 'copy' && !f.skill) {
      settle(f, 'skipped')
      continue
    }
    // **The anchor is never patched.** `add` writes it from the release's
    // `rocketflare-plugin.json`, not from the copy in the plugin's tree; it is written below from
    // the target's manifest, with the keys the app changed kept.
    if (f.target === surface.anchor) {
      settle(f, 'the anchor (written from the release manifest)')
      continue
    }
    // A skill is the plugin's instructions, formatted by nobody; code is formatted as `add` does.
    decide(f, { format: !f.skill })
  }
  artifacts.write('apply.patch', patches.map(p => p.text).join(''))

  // **The plugin's notes in this app.** `docs/plugins/<id>/upgrades/` holds the release notes
  // (what the next upgrade's `from` is read against) and the unversioned files `add` copies
  // (`README.md`, `unreleased.md`) — and an app records its own local changes to the plugin in
  // `unreleased.md`. So a note file the app changed is merged like code, never overwritten.
  const notesDir = subdir === '' ? 'docs/upgrades' : `${subdir}/docs/upgrades`
  const listedNotes = m.quiet(['ls-tree', '--name-only', `${to}:${notesDir}`]).out.trim()
  const noteWrites = [
    ...notes.map(n => ({ name: path.basename(n.file), text: n.text })),
    ...(listedNotes === '' ? [] : listedNotes.split('\n'))
      .filter(f => f.endsWith('.md') && !/^\d+\.\d+\.\d+\.md$/.test(f))
      .map(f => ({ name: f, text: m.quiet(['show', `${to}:${notesDir}/${f}`]).out })),
  ].flatMap(({ name, text }) => {
    const target = `docs/plugins/${id}/upgrades/${name}`
    const disk = existsSync(abs(target)) ? readFileSync(abs(target)) : null
    const theirs = Buffer.from(text)
    if (disk?.equals(theirs)) return []
    const shownBase = m.tryShow(from, `${notesDir}/${name}`)
    const base = shownBase.ok ? Buffer.from(shownBase.out) : null
    if (disk === null || (base && disk.equals(base))) return [{ target, bytes: theirs }]
    const result = mergeThreeWay(path.join(workRoot, 'merge', target), {
      base: base ?? Buffer.alloc(0),
      ours: disk,
      theirs,
    })
    if (result?.state === 'same') return []
    if (result?.state === 'clean') {
      artifacts.write(path.join('merged', target), result.bytes)
      merged.push(target)
      return []
    }
    conflicts.push({ path: target, reject: rejectText(target, base, theirs) })
    return []
  })

  // **A removal nothing still imports.** A file the release stops shipping is removed only when
  // it is unchanged since install AND no file of the app, as this upgrade leaves it, imports it:
  // a copy's own code may have started importing a plugin file the release then dropped. The
  // app's files are the tracked ones and the untracked ones git does not ignore (`--allow-dirty`
  // lets a draft hold an import); a file kept because something imports it is an importer in turn,
  // so the check runs to a fixpoint (`a.ts` kept re-exports `b.ts`: `b.ts` is kept too).
  const afterUpgrade = rel => {
    for (const dir of ['merged', 'added']) {
      const file = path.join(workRoot, dir, rel)
      if ((dir === 'merged' ? merged : added).includes(rel) && existsSync(file))
        return readFileSync(file, 'utf8')
    }
    const file = abs(rel)
    return existsSync(file) && !lstatSync(file).isDirectory() ? readFileSync(file, 'utf8') : null
  }
  const importedGone = []
  if (goneRemoved.length > 0) {
    const untracked = git(['ls-files', '--others', '--exclude-standard'])
      .split('\n')
      .filter(Boolean)
    const appFiles = [...new Set([...host.tracked, ...untracked, ...added])].filter(
      f => !skillDeletes.includes(f)
    )
    for (;;) {
      const removing = new Set(goneRemoved)
      const found = importersOf(
        goneRemoved,
        appFiles.filter(f => !removing.has(f)),
        afterUpgrade
      )
      if (found.size === 0) break
      for (const [file, importers] of found) {
        importedGone.push({ path: file, importers })
        goneRemoved.splice(goneRemoved.indexOf(file), 1)
        const f = files.find(x => x.target === file)
        if (f) disposition.set(f.path, 'no longer shipped, but still imported here (left)')
      }
    }
  }

  const noteFacts = notes.map(n => {
    const data = parseNote(n.text)?.data ?? {}
    return {
      version: n.version,
      ...Object.fromEntries(PLUGIN_NOTE_FIELDS.map(k => [k, data[k] ?? null])),
    }
  })
  // **Dependencies move with the release.** The plugin's declarations at the version installed —
  // read from the mirror at `from`, which only moves when the surface is stamped, so a re-run after
  // rejects (whose anchor may already be patched forward) still diffs from the right baseline —
  // against the new ones. Without this a release that added, re-ranged or dropped a dependency
  // left the host failing `plugin check` until somebody edited `package.json` by hand.
  const shownFrom = m.tryShow(from, pluginManifestPath)
  let fromManifest = installedManifest
  if (shownFrom.ok) {
    try {
      fromManifest = JSON.parse(shownFrom.out)
    } catch {
      // Unreadable at `from`: the installed anchor is the next-best statement of what was declared.
    }
  }
  const deps = targetManifest
    ? dependencyDelta(fromManifest, targetManifest, {
        packageJsons: { ...packageJsonsFor(fromManifest), ...packageJsonsFor(targetManifest) },
        installed: installedDependencyDeclarations(host),
        // Only a package a plugin brought in may go: one the host declared first (the kit's own,
        // at the very range the plugin happened to declare too) is the host's.
        addedByPlugins: addedByPlugins(host.plugins, id),
      })
    : { changes: [], install: {}, remove: {}, clashes: [] }

  // Crons this release stops declaring that nothing else in the app still runs.
  const staleCrons = targetManifest
    ? cronsToDrop(
        host,
        { crons: [...manifestCrons(installedManifest), ...manifestCrons(fromManifest)] },
        targetManifest,
        others
      )
    : []
  // **The anchor keeps the app's own keys.** It is written from the new release's manifest, merged
  // key by key with the one on disk: a key the app changed (or added) and the release did not
  // touch keeps the app's value; one both changed takes the release's, and the plan says so.
  const anchor = targetManifest
    ? mergedAnchor({
        disk: installedManifest,
        base: shownFrom.ok
          ? parseJsonOrNull(materialise(Buffer.from(shownFrom.out), host.names))
          : null,
        theirs: String(materialise(m.showRaw(to, pluginManifestPath), host.names)),
      })
    : null
  const planDoc = {
    format: PLUGIN_JSON_OUTPUT_FORMAT,
    id,
    from: m.commitOf(from),
    rehearsal,
    to: { ref: to, commit: m.commitOf(to), version: toVersion },
    files,
    notes: noteFacts,
    appOwnedLeft,
    replaced,
    merged,
    alreadyMerged,
    conflicts: [...new Set([...conflicts.map(c => c.path), ...patches.map(p => p.path)])],
    removed: goneRemoved,
    removedButEdited: editedGone,
    removedButImported: importedGone,
    deletedHere,
    anchor: anchor ? { keptFromApp: anchor.kept, replacedAppEdits: anchor.replaced } : null,
    counts: Object.fromEntries(countsOf(disposition)),
    hostFiles: { left: hostFilesLeft, seeded: newSeeds.map(s => s.target) },
    claudeHooks: { file: CLAUDE_SETTINGS_FILE, added: settings.added, removed: settings.removed },
    warnings,
    dependencies: deps.changes,
    dependencyClashes: deps.clashes,
    cronsRemoved: staleCrons,
  }
  artifacts.write('plan.json', `${JSON.stringify(planDoc, null, 2)}\n`)
  if (args.json) out(JSON.stringify(planDoc, null, 2))
  // Under --json stdout is the ONE document above; the prose plan is the same facts.
  const say = args.json ? () => {} : out

  say(
    `${id}  ${source.version ?? '?'} → ${toVersion ?? to}`,
    `  source    ${readFrom}${rehearsal ? ' (rehearsal)' : ''}${subdir ? `#${subdir}` : ''}`,
    `  files     ${files.length} changed in the release:`,
    ...countsOf(disposition).map(([what, n]) => `    ${String(n).padStart(4)}  ${what}`),
    `  artifacts ${path.relative(REPO_ROOT, workRoot)}`
  )
  if (merged.length > 0) {
    say(
      '',
      'Merged (you changed these, and so did the release; the two changes merge cleanly):',
      ...merged.map(f => `  ${f}`)
    )
  }
  const conflictPaths = [...new Set([...conflicts.map(c => c.path), ...patches.map(p => p.path)])]
  if (conflictPaths.length > 0) {
    say(
      '',
      'Conflicts (you changed these, and the release changed the same lines, or added a file where',
      "you have one: your file is kept as it is, the release's change goes to <file>.rej for you",
      'to apply by hand):',
      ...conflictPaths.map(f => `  ${f}`)
    )
  }
  if (importedGone.length > 0) {
    say(
      '',
      'Left in place (this release no longer ships them, but your code still imports them — move',
      'what you need into your own files, then `git rm` them):',
      ...importedGone.map(g => `  ${g.path}  ← ${g.importers.join(', ')}`)
    )
  }
  if (notes.length > 0) {
    say('', 'Release notes:')
    for (const n of noteFacts) {
      say(`  ${n.version}`)
      for (const key of PLUGIN_NOTE_FIELDS) {
        const v = n[key]
        if (v && (!Array.isArray(v) || v.length > 0))
          say(`    ${key}: ${Array.isArray(v) ? v.join('; ') : v}`)
      }
    }
  }
  if (goneRemoved.length > 0) {
    say(
      '',
      'Removed (this release no longer ships them, and they are unchanged since install):',
      ...goneRemoved.map(f => `  ${f}`)
    )
  }
  if (anchor && anchor.kept.length > 0) {
    say('', `The anchor (${surface.anchor}) keeps your changes to: ${anchor.kept.join(', ')}`)
  }
  if (anchor && anchor.replaced.length > 0) {
    say(
      '',
      `The anchor (${surface.anchor}): the release changed keys you also changed, and its values`,
      `replace yours: ${anchor.replaced.join(', ')} — your version is in git; re-apply what you need.`
    )
  }
  if (deletedHere.length > 0) {
    say(
      '',
      'Left deleted (you deleted these, and the release changed them — restore one from the',
      "release's tree if you want it back):",
      ...deletedHere.map(f => `  ${f}`)
    )
  }
  if (editedGone.length > 0) {
    say(
      '',
      'Left in place (this release no longer ships them, and you changed them — keep them as',
      'your own code, or `git rm` them):',
      ...editedGone.map(f => `  ${f}`)
    )
  }
  if (appOwnedLeft.length > 0) {
    say(
      '',
      'Left alone (appOwned paths are yours; the release changed these upstream):',
      ...appOwnedLeft.map(f => `  ${f}`)
    )
  }
  if (hostFilesLeft.length > 0) {
    say(
      '',
      'Left alone (host files are yours; the release changed these upstream — compare by hand):',
      ...hostFilesLeft.map(f => `  ${f}`)
    )
  }
  if (newSeeds.length > 0) {
    say(
      '',
      'Host files this release adds (seeded, then yours):',
      ...newSeeds.map(s => `  ${s.target}`)
    )
  }
  say(...renderClaudeSettingsChange(settings, 'Claude Code hooks replaced'))
  if (staleCrons.length > 0) {
    say(
      '',
      'Crons removed from both tomls (this release no longer declares them, and nothing else does):',
      ...staleCrons.map(c => `  "${c}"`)
    )
  }
  say('', ...renderDependencyDelta(deps))
  // Two sources for one question: a release may raise its floor in a NOTE, or simply by changing
  // the manifest — and the manifest's is the one that ends up recorded on the surface, so checking
  // only the notes would let an upgrade stamp a range this kit does not satisfy.
  const below = floor =>
    Boolean(floor) && (!BARE_VERSION.test(floor) || compareVersions(host.kitVersion, floor) < 0)
  const floors = noteFacts.filter(n => below(n.requires_kit))
  const declaredFloor = floorOf(targetManifest)
  const manifestFloor = below(declaredFloor) ? declaredFloor : null
  if (floors.length > 0 || manifestFloor) {
    warn(
      '',
      `error: this kit is ${host.kitVersion}, and ${id} needs more:`,
      ...floors.map(n => `  ${n.version} needs kit ${n.requires_kit} or newer`),
      ...(manifestFloor ? [`  ${toVersion ?? to} declares minKit ${manifestFloor}`] : []),
      '',
      'Upgrade the kit first (`pnpm kit:upgrade`), then come back to this.'
    )
    return 6
  }
  const touched = [...new Set(noteFacts.flatMap(n => n.touches_registries ?? []))]
  if (touched.length > 0) {
    say(
      '',
      `touches_registries: ${touched.join(', ')} — re-check those barrel lines after applying.`
    )
  }
  for (const w of warnings) say(`  warning: ${w}`)
  // A range another installed plugin cannot live with is REFUSED here, unlike `add`'s warning:
  // `add` is choosing to bring a plugin in, while an upgrade writing it would quietly turn a
  // working peer red at its next `plugin check`. Nothing has been written yet.
  if (deps.clashes.length > 0) {
    warn(
      '',
      `error: ${id} ${toVersion ?? to} declares dependency ranges another installed plugin cannot use:`,
      ...deps.clashes.map(c => `  ${describeClash(c)}`),
      '',
      'Nothing written. Upgrade the other plugin first, or agree a range both declare.'
    )
    return 6
  }

  if (!args.apply) {
    say('', 'Nothing written to your tree. Re-run with --apply.')
    return 0
  }

  // A release can start or stop serving public sites, and the tomls have to follow it. Computed
  // before the first write: a toml with no array to rewrite must stop an upgrade whole.
  let routed = []
  let lostPatterns = []
  if (targetManifest && declaresPublicSites(targetManifest)) {
    routed = transformWranglerTomlsOrStop(applyWorkerFirstAll)
  } else if (
    targetManifest &&
    declaresPublicSites(installedManifest) &&
    !others.some(declaresPublicSites)
  ) {
    const prefixes = [...others, targetManifest].flatMap(o => o.apiPrefixes ?? [])
    ;({ routed, lost: lostPatterns } = restoreWranglerTomls(prefixes))
  }

  // On `--continue` the files are already there, resolved by hand: patching them again would only
  // reject again, and rewriting an added file would undo whatever was done to it since.
  const pendingRejects = args.continue
    ? [...patches, ...conflicts].map(p => `${p.path}.rej`).filter(r => existsSync(abs(r)))
    : []
  if (pendingRejects.length > 0) {
    stop(
      4,
      `error: ${pendingRejects.length} reject(s) remain — resolve each by hand and delete it:`,
      ...pendingRejects.map(r => `  ${r}`)
    )
  }
  if (!args.continue) {
    for (const rel of added) writeInto(rel, readFileSync(path.join(workRoot, 'added', rel)))
    for (const rel of merged) writeInto(rel, readFileSync(path.join(workRoot, 'merged', rel)))
    for (const c of conflicts) writeInto(`${c.path}.rej`, c.reject)
  }
  for (const s of args.continue ? [] : newSeeds) {
    writeInto(
      s.target,
      materialise(m.showRaw(to, subdir === '' ? s.path : `${subdir}/${s.path}`), host.names, s.path)
    )
  }
  writeClaudeSettings(settings)
  for (const rel of skillDeletes) rmSync(abs(rel), { force: true })
  for (const rel of goneRemoved) {
    rmSync(abs(rel), { force: true })
    pruneEmptyDirs(rel, surface.paths ?? [])
  }
  // A skill the new release no longer declares: only the files the installed release shipped went (above); a directory left empty goes too,
  // and one holding the app's own files stays.
  for (const dir of droppedSkills) removeEmptyDirs(skillTarget(dir).replace(/\/$/, ''))
  let rejected = args.continue ? 0 : conflicts.length
  const rejectedPaths = args.continue ? [] : conflicts.map(c => c.path)
  if (patches.length > 0 && !args.continue) {
    const combined = path.join(workRoot, 'apply.patch')
    const check = gitQuiet([
      '-c',
      'core.autocrlf=false',
      'apply',
      '--check',
      '--whitespace=nowarn',
      '-p1',
      combined,
    ])
    if (check.ok) {
      git(['-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', '-p1', combined])
    } else {
      for (const p of patches) {
        const one = path.join(workRoot, 'files', `${p.path}.patch`)
        const r = gitQuiet([
          '-c',
          'core.autocrlf=false',
          'apply',
          '--reject',
          '--whitespace=nowarn',
          '-p1',
          one,
        ])
        if (!r.ok) {
          rejected += 1
          rejectedPaths.push(p.path)
        }
      }
    }
  }
  // The plugin's own notes are kept beside it, in the host's vocabulary-free corner: they describe
  // the PLUGIN's releases, which is what the next upgrade's `from` is read against. `add` copies
  // every note file, the unversioned ones too; each was decided above (merged where the app
  // changed it, a conflict left as the app's).
  if (!args.continue) for (const w of noteWrites) writeInto(w.target, w.bytes)

  // The anchor: the same copy `add` writes — the target's `rocketflare-plugin.json`, translated,
  // then formatted below with the rest. Never patched (above), so it is never a reject. `remove`
  // and the next upgrade read this file, so a stale one would have them act on the manifest of the
  // release before this.
  const anchorWritten = Boolean(targetManifest)
  if (anchorWritten) {
    writeInto(surface.anchor, anchor.text)
  }

  // The new release declares no `coreEdits` (refused above), so every line the INSTALLED release
  // wrote is reverted here, from its own manifest: a host moving to a release with a `dev` block
  // ends up with the kit's files as the kit wrote them.
  const coreEditFiles = []
  const coreEditKept = []
  if (targetManifest) {
    for (const [file, edits] of coreEditsByFile(installedManifest)) {
      if (edits.length === 0 || !existsSync(abs(file))) continue
      for (const line of revertCoreEditsInFile(host, file, edits, others)) {
        coreEditKept.push(`${file}: ${line}`)
      }
      coreEditFiles.push(file)
    }
  }

  writeWranglerTomls(routed)

  // API prefixes the installed release declared and the target does not — and no other installed
  // plugin still needs — come out of `run_worker_first`, or they stay there for ever beside the
  // kit's own entries (analytics 3.4.x's `/mcp`, #178). Provisioning only ever adds patterns.
  const droppedPrefixes = targetManifest
    ? (installedManifest.apiPrefixes ?? []).filter(
        p =>
          !(targetManifest.apiPrefixes ?? []).includes(p) &&
          !others.some(o => (o.apiPrefixes ?? []).includes(p))
      )
    : []
  const prunedPatterns = new Set()
  if (droppedPrefixes.length > 0) {
    writeWranglerTomls(
      transformWranglerTomls(text => {
        const pruned = pruneWorkerFirst(text, droppedPrefixes)
        for (const p of pruned.removed) prunedPatterns.add(p)
        return pruned.text
      })
    )
  }

  // Crons the installed release declared and the target does not come out of `[triggers] crons`
  // in both tomls, or a copy keeps firing the old schedule beside the new one (connectors went
  // "*/15 * * * *" → "17 * * * *" and copies ran both). Provisioning only ever adds crons. Read
  // from both the anchor and the release at `from`: on `--continue` the anchor is already new.
  const prunedCrons = new Set()
  if (staleCrons.length > 0) {
    writeWranglerTomls(
      transformWranglerTomls(text => {
        const pruned = pruneCrons(text, staleCrons)
        for (const c of pruned.removed) prunedCrons.add(c)
        return pruned.text
      })
    )
  }

  // What this upgrade wrote, in the host's layout: translation lengthens names (an app slug longer
  // than the kit's pushes a line past the column limit, or reorders imports), so an upgrade that
  // skipped this failed the copy's `pnpm lint` on files nobody had touched. A file with a reject
  // beside it is left as it is, so its hunks still line up with the `.rej`.
  formatWritten(
    [
      ...new Set([
        ...added,
        ...merged,
        ...patches.map(p => p.path).filter(p => !rejectedPaths.includes(p)),
        ...coreEditFiles,
        ...(anchorWritten ? [surface.anchor] : []),
      ]),
    ].filter(p => !p.startsWith(SKILLS_ROOT) && existsSync(abs(p)))
  )

  // After the files, so a failed `pnpm add` stops with the plugin's code in place and the surface
  // unstamped — and a re-run diffs from the same `from`, finding done what is done.
  changeDependencies(deps.install, deps.remove)
  const kept = deps.changes.filter(c => c.action === 'keep')
  const installs = deps.changes.filter(c => c.action === 'install').length
  const removals = deps.changes.filter(c => c.action === 'remove').length

  out(
    '',
    `✔ ${added.length - replaced.length} added, ${replaced.length} replaced, ${merged.length} merged, ${patches.length - rejectedPaths.filter(p => patches.some(x => x.path === p)).length} patched` +
      (goneRemoved.length > 0 ? `, ${goneRemoved.length} removed` : '') +
      (rejected > 0 ? `, ${rejected} with rejects (*.rej beside the file)` : '') +
      (importedGone.length > 0
        ? `, ${importedGone.length} no longer shipped but still imported (left)`
        : '') +
      (appOwnedLeft.length > 0 ? `, ${appOwnedLeft.length} appOwned left alone` : '') +
      (hostFilesLeft.length > 0 ? `, ${hostFilesLeft.length} host file(s) left alone` : '') +
      (newSeeds.length > 0 ? `, ${newSeeds.length} host file(s) seeded` : ''),
    ...(editedGone.length > 0
      ? [
          `  ${editedGone.length} file(s) this release no longer ships were left in place, because you changed them:`,
          ...editedGone.map(f => `    ${f}`),
        ]
      : []),
    ...(settings.changed ? [`✔ Claude Code hooks replaced in ${CLAUDE_SETTINGS_FILE}`] : []),
    ...(coreEditFiles.length > 0
      ? [`✔ old core edit(s) reverted in ${coreEditFiles.join(', ')}`]
      : []),
    ...coreEditKept.map(k => `  kept (the kit or another plugin owns it): ${k}`),
    ...(prunedPatterns.size > 0
      ? [
          `✔ run_worker_first: removed ${[...prunedPatterns].join(', ')} from both tomls — ` +
            'API prefixes this release no longer declares',
        ]
      : []),
    ...(prunedCrons.size > 0
      ? [
          `✔ [triggers] crons: removed ${[...prunedCrons].map(c => `"${c}"`).join(', ')} from both tomls — ` +
            'crons this release no longer declares',
        ]
      : []),
    ...(installs + removals > 0
      ? [`✔ dependencies: ${installs} installed or re-ranged, ${removals} removed`]
      : []),
    ...kept.map(c => `  kept ${c.pkg} ${c.name} — ${c.reason}`),
    ...(lostPatterns.length > 0
      ? renderSteps([reprovisionStep(lostPatterns)], 'Steps that remain')
      : [])
  )
  // **Every record of the surface is stamped.** A plugin can be recorded in the committed
  // `.rocketflare.json` AND the gitignored sidecar (installed `--local`, then committed, or the
  // other way round): stamping only the one in effect leaves the committed record at the old
  // release, and the next clone — which has no sidecar — upgrades from the wrong `from`.
  const records = surfaceRecords(host, id)
  const effective = records[0].entry
  // Recorded whether or not rejects remain: `package.json` has already changed, and a re-run finds
  // those installs satisfied ('none'), so this run is the only one that knows it put them there.
  // A surface with no record yet starts one here — its older packages stay unrecorded, so kept.
  const nextAdded = nextAddedDependencies(effective.addedDependencies, deps)
  const recordChanged = records.some(
    r => JSON.stringify(nextAdded) !== JSON.stringify(r.entry.addedDependencies ?? null)
  )
  for (const { entry } of records) entry.addedDependencies = nextAdded
  const writeRecords = () => {
    for (const r of records)
      writeManifestFile(r.file, r.raw, { format: r.file !== host.sidecarPath })
  }
  if (rejected === 0) {
    for (const { entry } of records) {
      entry.history = [
        ...(entry.history ?? []),
        {
          from: source.commit ?? from,
          to: m.commitOf(to),
          at: new Date().toISOString().slice(0, 10),
          ...(rehearsal ? { rehearsal } : {}),
        },
      ]
      // A tag names its version; a branch (or a bare commit) does not, so the version recorded is
      // the one the target's own manifest declares — never the old one beside the new commit.
      entry.source = {
        ...entry.source,
        version: toVersion ?? targetManifest?.version ?? entry.source?.version,
        commit: m.commitOf(to),
      }
      // `requires` is REFRESHED from the manifest at the version just installed, never left at what
      // the plugin said on the day it was first installed. Frozen, a plugin that raised its floor or
      // gained a plugin dependency stays recorded as wanting the old one — and `plugin check`,
      // `kit:upgrade` and `kit:release` all read the surface, so all three would keep agreeing with
      // a statement that is no longer true. Nothing ELSE on the entry is rewritten here.
      if (targetManifest) {
        entry.minKit = floorOf(targetManifest)
        entry.requires = {
          surfaces: targetManifest.requires?.surfaces ?? [],
          plugins: targetManifest.requires?.plugins ?? [],
        }
        // The skill directories are the one part of `paths` a release can move: it may add a skill
        // or stop shipping one, and `remove` deletes exactly what the surface names.
        entry.paths = [
          ...new Set([
            ...(entry.paths ?? []).filter(p => !p.startsWith(SKILLS_ROOT)),
            ...targetSkills.map(d => `${skillTarget(d)}**`),
          ]),
        ]
        // Every host file either release declared stays recorded: an entry a release drops is still
        // the developer's file on disk, and nothing else would say whose it is.
        const hostGlobs = allHostFiles.flatMap(e => [e.path, `${e.path}/**`])
        if (hostGlobs.length > 0)
          entry.hostFiles = [...new Set([...(entry.hostFiles ?? []), ...hostGlobs])]
      }
    }
    writeRecords()
    out(
      `✔ surface '${id}' stamped at ${toVersion ?? `${targetManifest?.version ? `${targetManifest.version}, ` : ''}${m.commitOf(to).slice(0, 12)}`}` +
        (records.length > 1 ? ` in ${records.map(r => path.basename(r.file)).join(' and ')}` : '')
    )
    out(...writeDeclarations(targetManifest ?? {}))
  } else {
    if (recordChanged) writeRecords()
    out(
      'The surface is NOT stamped while rejects remain. Resolve each *.rej by hand, delete it, then',
      `run \`pnpm plugin upgrade ${id}${args.to ? ` --to ${args.to}` : ''} --continue\`.`
    )
  }
  const migrations = noteFacts.flatMap(n => n.migrations ?? [])
  if (migrations.length > 0) {
    out(
      '',
      'This upgrade changes the schema. The HOST generates the migration:',
      `  pnpm db:generate --name plugin-${id}-${toVersion ?? 'upgrade'}`,
      ...migrations.map(x => `    ${x}`)
    )
  }
  if (rejected > 0) {
    out('', 'Verify, once the rejects are resolved: pnpm plugin check && pnpm gate')
    return 4
  }
  const audit = auditAfterApply(args, id)
  if (audit === 0) out('', 'Verify: pnpm gate')
  return audit
}

// ---------------------------------------------------------------- remove

/**
 * A file the new release no longer ships, as it stands in the host: `absent` (already gone),
 * `unchanged` (its bytes are the installed release's, as `add` wrote them: translated into the
 * app's names, and formatted) or `edited` (the app changed it, or the installed release's bytes
 * cannot be read to compare — never deleted on a guess).
 */
function goneFileState(f, { m, from, inRepo, names }) {
  if (!existsSync(abs(f.target))) return 'absent'
  const shown = m.tryShow(from, inRepo(f.path))
  if (!shown.ok) return 'edited'
  const disk = lstatSync(abs(f.target)).isSymbolicLink()
    ? Buffer.from(readlinkSync(abs(f.target)))
    : readFileSync(abs(f.target))
  const pristine = Buffer.from(materialise(m.showRaw(from, inRepo(f.path)), names, f.path))
  if (disk.equals(pristine)) return 'unchanged'
  if (isBinary(pristine) || isBinary(disk)) return 'edited'
  // Line endings aside: a checkout with `core.autocrlf` (or an editor) may have rewritten them.
  if (sameText(disk, pristine)) return 'unchanged'
  return sameText(disk, Buffer.from(formattedLikeAdd(f.target, pristine))) ? 'unchanged' : 'edited'
}

/** Whether `rel` (absolute) is a symlink, dangling or not. */
function isSymlink(file) {
  try {
    return lstatSync(file).isSymbolicLink()
  } catch {
    return false
  }
}

/** Text with CRLF line endings made LF. */
const lf = bytes => Buffer.from(Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n'))

/** The same text once line endings are set aside. */
const sameText = (a, b) => lf(a).equals(lf(b))

/** `bytes` in the line endings of `like`: CRLF when most of `like`'s lines end so, else as given. */
function inEolOf(like, bytes) {
  const text = Buffer.from(like).toString('utf8')
  const crlf = (text.match(/\r\n/g) ?? []).length
  const all = (text.match(/\n/g) ?? []).length
  if (all === 0 || crlf * 2 <= all || isBinary(Buffer.from(bytes))) return Buffer.from(bytes)
  return Buffer.from(lf(bytes).toString('utf8').replace(/\n/g, '\r\n'))
}

/**
 * A three-way merge of one file the app changed and the release changed too: `base` the installed
 * release's bytes (as `add` left them in this app), `ours` the app's, `theirs` the new release's.
 * `git merge-file` decides: `{ state: 'same' }` when the app already holds the result,
 * `{ state: 'clean', bytes }` when the two changes merge, `{ state: 'conflict', bytes }` (with
 * conflict markers) when they do not. Null for a binary file or when git cannot run: the caller
 * falls back to a patch. Nothing is written in the tree; the three inputs go under `dir`.
 */
function mergeThreeWay(dir, { base, ours, theirs }) {
  const bufs = [base, ours, theirs].map(b => Buffer.from(b))
  if (bufs.some(b => isBinary(b))) return null
  mkdirSync(dir, { recursive: true })
  const [basePath, oursPath, theirsPath] = ['base', 'ours', 'theirs'].map(n => path.join(dir, n))
  writeFileSync(basePath, bufs[0])
  writeFileSync(oursPath, bufs[1])
  writeFileSync(theirsPath, bufs[2])
  const r = spawnSync(
    'git',
    [
      'merge-file',
      '-p',
      '-L',
      'this app',
      '-L',
      'installed release',
      '-L',
      'new release',
      oursPath,
      basePath,
      theirsPath,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  // The exit status is the number of conflicts (at most 127); a negative one (255) is an error.
  if (r.error || r.status === null || r.status > 127) return null
  if (r.status > 0) return { state: 'conflict', bytes: r.stdout }
  return r.stdout.equals(bufs[1]) ? { state: 'same' } : { state: 'clean', bytes: r.stdout }
}

/** `[what, count]` for each disposition in `map` (path → what), the largest first. */
function countsOf(map) {
  const counts = new Map()
  for (const what of map.values()) counts.set(what, (counts.get(what) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

/**
 * The release's change to one file, written beside it as `<file>.rej` when it could not be merged
 * into the app's copy: a unified diff from the installed release's text to the new one's, which is
 * what a person applies by hand. The app's file is left exactly as it is.
 */
function rejectText(rel, base, theirs) {
  return createFilePatch(
    rel,
    base == null ? null : Buffer.from(base).toString('utf8'),
    Buffer.from(theirs).toString('utf8')
  )
}

/**
 * Remove the directories a removal left empty, from the file's up, stopping at the first that
 * holds anything and never above the plugin's own roots (the literal start of each `paths` glob).
 */
function pruneEmptyDirs(rel, paths) {
  const roots = paths.map(p => p.replace(/\/?\*.*$/, '').replace(/\/$/, '')).filter(Boolean)
  let dir = path.posix.dirname(rel)
  while (dir && dir !== '.' && roots.some(r => dir.startsWith(`${r}/`))) {
    const full = abs(dir)
    if (!existsSync(full) || readdirSync(full).length > 0) return
    rmSync(full, { recursive: true, force: true })
    dir = path.posix.dirname(dir)
  }
}

/** `text` parsed as JSON, or null. */
function parseJsonOrNull(text) {
  try {
    return JSON.parse(String(text))
  } catch {
    return null
  }
}

/**
 * The anchor an upgrade writes: the new release's manifest (`theirs`, translated text), merged key
 * by key with the app's (`disk`) against the installed release's (`base`). A key the app changed
 * or added that the release left as it was keeps the app's value (`kept`); a key both changed
 * takes the release's (`replaced`). No base, or no readable anchor: the release's, as `add` writes.
 */
function mergedAnchor({ disk, base, theirs }) {
  const next = parseJsonOrNull(theirs)
  if (!next || !disk || !base) return { text: theirs, kept: [], replaced: [] }
  const same = (a, b) => isDeepStrictEqual(a, b)
  const kept = []
  const replaced = []
  const out = { ...next }
  for (const key of Object.keys(disk)) {
    if (same(disk[key], base[key])) continue
    if (same(next[key], base[key])) {
      out[key] = disk[key]
      kept.push(key)
    } else if (!same(next[key], disk[key])) replaced.push(key)
  }
  // A key the app removed that the release did not change stays removed.
  for (const key of Object.keys(base)) {
    if (!(key in disk) && key in next && same(next[key], base[key])) {
      delete out[key]
      kept.push(key)
    }
  }
  if (kept.length === 0) return { text: theirs, kept, replaced }
  return { text: `${JSON.stringify(out, null, 2)}\n`, kept: kept.sort(), replaced: replaced.sort() }
}

/** Remove `rel` (host-relative) and the directories under it when they hold no file. */
function removeEmptyDirs(rel) {
  const full = abs(rel)
  if (!existsSync(full) || isSymlink(full) || !lstatSync(full).isDirectory()) return
  for (const e of readdirSync(full, { withFileTypes: true }))
    if (e.isDirectory()) removeEmptyDirs(`${rel}/${e.name}`)
  if (readdirSync(full).length === 0) rmSync(full, { recursive: true, force: true })
}

/** Every file on disk under a host-relative path. */
function filesUnder(rel) {
  if (!existsSync(abs(rel))) return []
  if (!lstatSync(abs(rel)).isDirectory()) return [rel]
  return readdirSync(abs(rel), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? filesUnder(`${rel}/${e.name}`) : [`${rel}/${e.name}`]
  )
}

/** What `add` would have left on disk for these bytes: it runs biome over what it copies. */
function formattedLikeAdd(rel, bytes) {
  const r = runBiome(['check', '--write', `--stdin-file-path=${rel}`], {
    input: bytes,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  return r.status === 0 && r.stdout?.length > 0 ? r.stdout : bytes
}

/**
 * Files under a plugin's appOwned paths that a developer changed or added since the pinned commit.
 * When the pinned commit cannot be read every file is reported `unverified`: a removal must not
 * assume a file it could not compare is safe to delete.
 */
function changedAppOwnedFiles(manifest, surface, host, args) {
  const owned = pluginAppOwned(manifest)
  // The app's own plugin: every file is the app's, and there is no release to compare with (its
  // recorded repo may be the app itself). The plan says so instead.
  if (owned.length === 0 || appOwnedReason(host, surface)) return []
  const onDisk = owned.flatMap(filesUnder)
  const source = surface.source ?? {}
  const subdir = (source.subdir ?? '').replace(/^\/|\/$/g, '')
  const inRepo = rel => (subdir === '' ? rel : `${subdir}/${rel}`)
  let m = null
  try {
    m = source.commit
      ? ensureMirror(source.repo, pluginMirrorDir(source.repo), {
          fetch: args.fetch,
          cwd: REPO_ROOT,
          warn,
        })
      : null
  } catch {
    m = null
  }
  if (!m?.resolves(source.commit)) {
    return onDisk.map(file => ({ path: file, reason: 'unverified' }))
  }
  const pinned = new Set(owned.flatMap(p => m.listFiles(source.commit, inRepo(p))))
  return onDisk.flatMap(rel => {
    if (!pinned.has(inRepo(rel))) return [{ path: rel, reason: 'added' }]
    // A symlink is its target, as git stores it; reading through one to a directory throws.
    const disk = lstatSync(abs(rel)).isSymbolicLink()
      ? Buffer.from(readlinkSync(abs(rel)))
      : readFileSync(abs(rel))
    const pristine = Buffer.from(
      materialise(m.showRaw(source.commit, inRepo(rel)), host.names, rel)
    )
    return disk.equals(pristine) || disk.equals(Buffer.from(formattedLikeAdd(rel, pristine)))
      ? []
      : [{ path: rel, reason: 'changed' }]
  })
}

function cmdRemove(args, host) {
  const id = args.positional[0]
  if (!id) stop(2, 'error: remove needs a plugin id', '', USAGE)
  const surface = findSurface(host, id)
  if (isPackageSurface(surface)) {
    const dependents = host.plugins.filter(
      p => p.id !== id && (p.requires?.plugins ?? []).some(r => parsePluginRequirement(r).id === id)
    )
    if (dependents.length > 0) {
      warn(
        `error: ${dependents.map(d => `'${d.id}'`).join(', ')} require '${id}'. Remove them first.`
      )
      return 6
    }
    return cmdRemovePackage(args, host, surface)
  }
  if (args.apply) requireClean(args)

  // A plugin another plugin depends on is not removable, and the check is not advisory: the
  // dependent's code imports the four published entries of this one, so removing it is a build
  // failure with no obvious cause.
  const dependents = host.plugins.filter(
    p => p.id !== id && (p.requires?.plugins ?? []).some(r => parsePluginRequirement(r).id === id)
  )
  if (dependents.length > 0) {
    warn(
      `error: ${dependents.map(d => `'${d.id}'`).join(', ')} ${dependents.length === 1 ? 'requires' : 'require'} '${id}'.`,
      'Remove them first, or drop the requirement from their manifests.'
    )
    return 6
  }

  const directories = surfaceDirectories(surface).filter(d => existsSync(abs(d)))
  const ownReason = appOwnedReason(host, surface)
  const anchorManifest = existsSync(abs(surface.anchor))
    ? JSON.parse(readFileSync(abs(surface.anchor), 'utf8'))
    : {}
  // Either form of a line: the assembly file the manifest names, or the fixed layout.
  const barrels = BARREL_KINDS.filter(k => {
    const text = readFileSync(abs(BARRELS[k].file), 'utf8')
    return hasBarrelLine(text, k, id, anchorManifest) || hasBarrelLine(text, k, id)
  })
  // Exactly this plugin's hooks come out of the settings file, found by the skill directory their
  // command names, so a hook the developer or another plugin added is never touched.
  const settings = plannedClaudeSettings(host, id, [])
  // Host files stay: they were seeded for the developer and are theirs. Listed, never deleted.
  const hostFilesLeft = pluginHostFiles(anchorManifest)
    .map(e => e.path)
    .filter(p => existsSync(abs(p)))
  refuseUnsafePaths(
    id,
    [{ anchor: surface.anchor, paths: surface.paths, coreEdits: anchorManifest.coreEdits }],
    [
      ...directories,
      ...coreEditsByFile(anchorManifest).keys(),
      ...(settings.changed ? [CLAUDE_SETTINGS_FILE] : []),
    ]
  )
  const tables = anchorManifest.schema?.tables ?? []
  const appOwnedEdits = changedAppOwnedFiles(anchorManifest, surface, host, args)
  // Another installed plugin still serving public sites still needs every request.
  const remaining = installedManifests(host, id)
  const restoreRouting = declaresPublicSites(anchorManifest) && !remaining.some(declaresPublicSites)
  const remainingPrefixes = remaining.flatMap(m => m.apiPrefixes ?? [])
  // Restoring marks a list that lost prefixes; a mark nothing is missing for any more goes.
  const { routed, lost: lostPatterns } = restoreRouting
    ? restoreWranglerTomls(remainingPrefixes)
    : { routed: transformWranglerTomls(t => settleReprovision(t, remainingPrefixes)), lost: [] }
  // The plugin's crons go with it, unless another unit, an app domain or the kit still runs a task
  // on the same expression (two plugins may share "17 * * * *"). Both tomls, so they stay equal.
  const staleCrons = cronsToDrop(host, anchorManifest, null, remaining)
  const cronsRemoved = new Set()
  const tomls = routed.map(([file, text]) => {
    const pruned = pruneCrons(text, staleCrons)
    for (const c of pruned.removed) cronsRemoved.add(c)
    return [file, pruned.text]
  })

  const say = (...lines) => {
    if (!args.json) out(...lines)
  }
  say(
    `Remove ${id}@${surface.source?.version ?? '?'} from ${host.label}`,
    '',
    'Deletes',
    ...directories.map(d => `  ${d}`),
    ...(directories.length === 0 ? ['  (no directories — already gone)'] : []),
    ...(ownReason
      ? [
          '',
          `${id} is this app's own plugin (${ownReason}): no release holds a copy, so once it is removed only git history has it.`,
        ]
      : []),
    ...(appOwnedEdits.length > 0
      ? [
          '',
          'Your files under appOwned paths (deleted only with --force-app-owned)',
          ...appOwnedEdits.map(e => `  ${e.reason.padEnd(11)}${e.path}`),
        ]
      : []),
    '',
    'Barrel lines removed',
    ...barrels.map(
      k => `  ${BARRELS[k].file}  —  ${barrelLines(k, id, anchorManifest).join('  +  ')}`
    ),
    ...(barrels.length === 0 ? ['  (none)'] : []),
    ...renderClaudeSettingsChange(settings, 'Claude Code hooks removed'),
    ...(cronsRemoved.size > 0
      ? ['', 'Crons removed from both tomls', ...[...cronsRemoved].map(c => `  "${c}"`)]
      : []),
    ...(hostFilesLeft.length > 0
      ? [
          '',
          'Left in place — host files the plugin seeded are yours; delete them by hand if you',
          'no longer want them:',
          ...hostFilesLeft.map(p => `  ${p}`),
        ]
      : []),
    '',
    `Surface '${id}' dropped from ${path.basename(host.sidecarIds.includes(id) ? host.sidecarPath : host.manifestPath)}`
  )
  // What is LEFT, classified. Most of it is `human`, and that is the honest answer rather than a
  // gap: a migration full of `DROP TABLE`, an `--archive` copy taken or knowingly skipped, a
  // `deleted_classes` migration that deletes a Durable Object namespace and everything in it, and
  // live Cloudflare resources that may still hold somebody's data. Provisioning creates a plugin's
  // resources (decision 12) and deliberately never deletes one.
  const steps = removeSteps(anchorManifest, {
    archive: args.archive,
    // Read from the toml rather than assumed: the tag is append-only, so the next one is the next
    // free number after every `plugin-<id>-v<n>` this Worker has already told Cloudflare about.
    migrationTag: nextPluginMigrationTag(tomlMigrationTags(), id),
    lostPatterns,
  })
  if (args.json) {
    out(
      JSON.stringify(
        {
          format: PLUGIN_JSON_OUTPUT_FORMAT,
          plugin: {
            id,
            version: surface.source?.version ?? null,
            appsOwnPlugin: Boolean(ownReason),
          },
          deletes: { directories, barrels: barrels.map(k => BARRELS[k].file), tables },
          claudeHooks: { file: CLAUDE_SETTINGS_FILE, removed: settings.removed },
          cronsRemoved: [...cronsRemoved],
          hostFilesLeft,
          appOwned: appOwnedEdits,
          steps,
        },
        null,
        2
      )
    )
  } else {
    out(...renderSteps(steps, 'Steps — nothing below is done for you'))
  }

  if (!args.apply) {
    say('', 'Nothing written. Re-run with --apply to remove it.')
    if (appOwnedEdits.length > 0) say('That also needs --force-app-owned; see the list above.')
    return 0
  }

  if (appOwnedEdits.length > 0 && !args.forceAppOwned) {
    warn(
      '',
      `error: ${appOwnedEdits.length} file(s) under ${id}'s appOwned paths are yours, and removing the plugin would delete them.`,
      'Nothing written. Copy out what you want to keep, then re-run with --apply --force-app-owned.'
    )
    return 6
  }

  if (args.archive && tables.length > 0) writeArchiveMigration(id, tables)
  for (const d of directories) rmSync(abs(d), { recursive: true, force: true })
  for (const kind of barrels) {
    const file = abs(BARRELS[kind].file)
    const text = removeBarrelLine(readFileSync(file, 'utf8'), kind, id, anchorManifest)
    writeFileSync(file, removeBarrelLine(text, kind, id))
  }
  // The exact inverse of what `add` wrote, so uninstalling does not strand an alias pointing at
  // a directory that has just been deleted.
  const removedEdits = coreEditsByFile(anchorManifest)
  const keptEdits = []
  for (const [file, edits] of removedEdits) {
    if (!existsSync(abs(file))) continue
    for (const line of revertCoreEditsInFile(host, file, edits, remaining)) {
      keptEdits.push(`${file}: ${line}`)
    }
  }
  writeWranglerTomls(tomls)
  writeClaudeSettings(settings)
  const dropped = dropSurface(host, id)
  say(
    '',
    `✔ ${directories.length} director(ies) deleted`,
    `✔ ${barrels.length} barrel line(s) removed`,
    ...(removedEdits.size > 0
      ? [`✔ core edit(s) reverted in ${[...removedEdits.keys()].join(', ')}`]
      : []),
    ...keptEdits.map(k => `  kept (the kit or another plugin owns it): ${k}`),
    ...(restoreRouting ? ['✔ run_worker_first and not_found_handling restored in both tomls'] : []),
    ...(cronsRemoved.size > 0
      ? [
          `✔ [triggers] crons: removed ${[...cronsRemoved].map(c => `"${c}"`).join(', ')} from both tomls`,
        ]
      : []),
    ...(settings.changed
      ? [`✔ ${settings.removed.length} Claude Code hook(s) removed from ${CLAUDE_SETTINGS_FILE}`]
      : []),
    ...(hostFilesLeft.length > 0
      ? [`  left in place (yours): ${hostFilesLeft.join(', ')} — \`rm -r\` them if unwanted`]
      : []),
    `✔ surface dropped from ${dropped.map(f => path.basename(f)).join(', ') || '(nowhere — it was not recorded)'}`,
    ...renderSteps(steps, 'Steps that remain')
  )
  return 0
}

/**
 * `pnpm db:generate --custom` then fill the file it made.
 *
 * The journal is what names the file, and drizzle-kit chooses that name — so the new entry is
 * found by diffing the journal around the call rather than by predicting it.
 */
function writeArchiveMigration(id, tables) {
  const journalPath = abs('apps/web/migrations/meta/_journal.json')
  const before = new Set(JSON.parse(readFileSync(journalPath, 'utf8')).entries.map(e => e.tag))
  const r = spawnSync(
    'pnpm',
    ['--dir', 'apps/web', 'db:generate', '--custom', '--name', `plugin-${id}-archive`],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    }
  )
  if (r.status !== 0)
    stop(1, 'error: `pnpm db:generate --custom` failed — nothing has been deleted')
  const tag = JSON.parse(readFileSync(journalPath, 'utf8'))
    .entries.map(e => e.tag)
    .find(t => !before.has(t))
  if (!tag) stop(1, 'error: db:generate wrote no new journal entry — nothing has been deleted')
  const file = `apps/web/migrations/${tag}.sql`
  writeFileSync(abs(file), archiveSql(id, tables))
  out(
    `✔ ${file} carries the archive copy of ${tables.join(', ')} — run pnpm db:migrate BEFORE the drop`
  )
}

/**
 * Every `[[migrations]]` tag already in the production toml. Read textually rather than parsed: the
 * tomls are patched at the string level everywhere else for the same reason (`patch-toml.ts`), and
 * this script has no TOML dependency.
 */
function tomlMigrationTags() {
  const file = abs('apps/web/wrangler.toml')
  if (!existsSync(file)) return []
  return [...readFileSync(file, 'utf8').matchAll(/^tag\s*=\s*"([^"]+)"/gm)].map(m => m[1])
}

// ---------------------------------------------------------------- list / check

function cmdList(args, host) {
  if (args.available) return cmdListAvailable(args, host)
  const api = new Map(host.plugins.map(s => [s.id, apiFit(s)]))
  // A shape column only once a plugin package is installed: a tree-only app lists as it did.
  const kinds = new Map(
    host.plugins.flatMap(s => {
      const state = packageState(s)
      return state ? [[s.id, state]] : []
    })
  )
  const appOwned = new Set(host.plugins.filter(s => appOwnedReason(host, s)).map(s => s.id))
  out(...renderList(host.plugins, { sidecarIds: host.sidecarIds, api, kinds, appOwned }))
  return 0
}

/**
 * One word or two for `list`: how an installed plugin fits this kit's API table, from its anchor
 * manifest. `fits` (every recorded hash matches), `by name` (no hashes recorded, or no table),
 * `N removed`, `N changed`.
 */
function apiFit(surface) {
  let anchor = null
  try {
    anchor = JSON.parse(readFileSync(abs(surface.anchor), 'utf8'))
  } catch {
    return 'no manifest'
  }
  const { table } = apiTable()
  if (!table || !recordsHashes(anchor)) return 'api by name'
  const r = compareWithApiTable({ uses: anchor.uses, hashes: anchor.hashes }, table)
  if (r.status === 'compatible') return 'api fits'
  return `api: ${[
    ...(r.removed.length ? [`${r.removed.length} removed`] : []),
    ...(r.changed.length ? [`${r.changed.length} changed`] : []),
  ].join(', ')}`
}

/**
 * The repositories to read. `PLUGIN_CATALOGUES` (a JSON array of `{ repo, commercial }`) replaces
 * the published ones — the test seam, and a way to point at a private mirror; unset, it is the
 * published list.
 */
function catalogueSources() {
  const override = process.env.PLUGIN_CATALOGUES
  if (!override) return PLUGIN_CATALOGUES
  try {
    const parsed = JSON.parse(override)
    if (Array.isArray(parsed) && parsed.every(s => typeof s?.repo === 'string')) return parsed
  } catch {}
  stop(2, 'error: PLUGIN_CATALOGUES must be a JSON array of { "repo", "commercial" }')
}

/**
 * One repository read at its newest release tag through the same mirror `add` uses, or null when
 * it cannot be read. Always fetched (`fresh`): a cached mirror would be a stale list.
 */
function readCatalogue(source, { fetch = true } = {}) {
  let m
  try {
    m = ensureMirror(source.repo, pluginMirrorDir(source.repo), {
      fresh: fetch,
      fetch,
      quiet: true,
      cwd: REPO_ROOT,
    })
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
  // Each plugin at its newest release (#181): the newest lockstep `X.Y.Z` tag for every plugin
  // in it, and a plugin's own `<id>-vX.Y.Z` tag where that is at least as new.
  const tags = m.run(['tag', '--list']).trim().split('\n').filter(Boolean)
  // Every file the catalogue may read at `ref`, in one `cat-file --batch` (a `git show` each cost
  // a process apiece: most of a bare-id `add`'s second); a file not at `ref` is null without
  // asking git, and any other is read alone.
  const readAt = ref => {
    const files = m.listFiles(ref)
    const wanted = catalogueReads(files)
    m.prefetch(ref, wanted)
    const texts = m.showMany(wanted.map(rel => `${ref}:${rel}`))
    const present = new Set(files)
    const read = rel => {
      const spec = `${ref}:${rel}`
      if (texts.has(spec)) return texts.get(spec)
      if (!present.has(rel)) return null
      const r = m.tryShow(ref, rel)
      return r.ok ? r.out : null
    }
    return { files, read }
  }
  const { lockstep } = newestReleases(tags)
  const atLockstep = lockstep ? readAt(lockstep) : null
  const plugins = new Map(
    (atLockstep ? catalogueEntries(atLockstep.files, atLockstep.read) : []).map(p => [
      p.id,
      { ...p, tag: lockstep },
    ])
  )
  const { own } = newestReleases(tags, { inLockstep: id => plugins.has(id) })
  const tag = lockstep ?? [...own.values()][0] ?? null
  if (!tag) return { error: `${source.repo} has no release tag` }
  const base = atLockstep ?? readAt(tag)
  for (const [id, ownTag] of own) {
    const at = readAt(ownTag)
    const entry = catalogueEntries(at.files, at.read).find(p => p.id === id)
    if (entry) plugins.set(id, { ...entry, tag: ownTag })
  }
  return {
    repo: source.repo,
    tag,
    commercial: Boolean(source.commercial),
    licence: source.commercial
      ? licenceTerms(base.files, base.read, { repo: source.repo, ref: tag })
      : null,
    plugins: [...plugins.values()].sort((a, b) => a.id.localeCompare(b.id)),
    tags,
  }
}

/** A bare plugin id (`analytics`, `analytics@3.13.0`): no path, no URL, no `owner/repo`. */
export function isBareId(spec) {
  const { target } = splitRef(spec)
  return /^[a-z][a-z0-9-]*$/.test(target) && !existsSync(target)
}

/**
 * `add <id>`: the id looked up in the same catalogue `list --available` reads, as the repository,
 * the ref (the one typed, else the repository's newest release tag) and `--subdir` (the one
 * typed, else where the catalogue found it). The open repository failing is exit 3; a commercial
 * one failing is read as "not licensed" and skipped; an id in neither is not published.
 */
function resolveBareId(spec, args) {
  const { target: id, ref } = splitRef(spec)
  process.env.GIT_TERMINAL_PROMPT = '0'
  for (const source of catalogueSources()) {
    const c = readCatalogue(source, { fetch: args.fetch })
    if (c.error) {
      if (source.commercial) continue
      stop(
        3,
        `error: cannot read the plugin catalogue to find '${id}' (${c.error}) — check the network and your git access to ${repoDisplayName(source.repo)}, or pass the repository`
      )
    }
    const entry = c.plugins.find(p => p.id === id)
    if (!entry) continue
    // A typed bare version is the plugin's own `<id>-vX.Y.Z` when that tag exists (#181).
    const typed =
      ref && c.tags.includes(pluginReleaseTag(id, ref)) ? pluginReleaseTag(id, ref) : ref
    return {
      spec: `${c.repo}@${typed ?? entry.tag ?? c.tag}`,
      subdir: args.subdir ?? entry.subdir,
    }
  }
  stop(
    1,
    `error: '${id}' is not a published plugin (\`pnpm plugin list --available\` lists them) and not a path.`,
    'Pass its repository: pnpm plugin add <repo>[@ref] [--subdir <dir>]'
  )
}

/**
 * `list --available`: every plugin the published repositories hold at their newest tag. The
 * open repository failing is an error (exit 3, one line); a commercial one failing is silence —
 * the person is simply not licensed to read it.
 */
function cmdListAvailable(args, host) {
  if (!args.fetch) stop(2, 'error: list --available always reads the repositories; drop --no-fetch')
  process.env.GIT_TERMINAL_PROMPT = '0'
  const catalogues = []
  for (const source of catalogueSources()) {
    const c = readCatalogue(source)
    if (c.error) {
      if (source.commercial) continue
      stop(
        3,
        `error: cannot read the plugin catalogue (${c.error}) — check the network and your git access to ${repoDisplayName(source.repo)}`
      )
    }
    catalogues.push(c)
  }
  if (args.json) out(JSON.stringify(catalogueJson(catalogues, host.plugins), null, 2))
  else out(...renderCatalogue(catalogues, host.plugins))
  return 0
}

/**
 * Audit every installed plugin. One line per failure and exit 1 on any — this is the thing
 * `/rf-preflight` and CI run, so it says what is wrong rather than how to fix it.
 */
/** The directories under `.claude/skills/` in this host — every skill, kit and plugin alike. */
function hostSkillDirs() {
  const root = abs(SKILLS_ROOT)
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => e.name)
    .sort()
}

/**
 * **`uses` is re-derived, not trusted** — the recorded `uses` was a measurement of the plugin's
 * tree at export, and a tree edited since (an import added in the plugin's repository after
 * publishing) is invisible to a check that reads only the record. So, per installed plugin:
 *
 * 1. **Deep imports** — every module specifier in the plugin's own files (a `typeof import('…')`
 *    included), by the one rule (`pluginImportFindings`, `isDeclaredForPlugins`). Each FAILS,
 *    except a published crossing recorded for this release, which is reported.
 * 2. **The record against the source** (`usesDrift`). Used and not recorded, on a declared entry:
 *    the manifest is older than the code. It FAILS for a manifest whose export recorded `hashes`
 *    (written by this kit's `plugin export`, which writes `uses` and `hashes` together, so a stale
 *    record is the author's to regenerate) and is a WARNING for one without (every plugin
 *    published before hashes were recorded: they cannot change retroactively). Recorded and not
 *    used: a warning (it claims more than it uses, which hides nothing). A derived symbol this kit
 *    does not provide FAILS like a recorded one.
 * 3. **Hashes** (`compareWithApiTable`), when the manifest recorded them, against this kit's API
 *    table (`packages/kit-tools/api.json`, in every app): a used member the table records as
 *    removed, or does not have, FAILS, naming the file that imports it and what to do; a changed
 *    shape, or a changed or vanished type it reaches, WARNS. Whether a change is compatible is
 *    declared by the release that made it (the deprecation rule). A manifest with no `hashes` is
 *    compared by name only, and a note says how its author records them.
 * 4. **Deprecations**, by name over the derived `uses` against the API table, hashes or not: each
 *    deprecated member the source uses WARNS with its replacement; never a failure.
 * 5. **App-written members** (`APP_WRITTEN_MEMBERS`): each one the source uses WARNS
 *    (`app-written`) with the kit-package form a sealed plugin calls instead, in place of its
 *    `deprecated` warning; never a failure while the old forms ship.
 */
function checkUses(s, anchor, anchorSource, { add, notes, ledger }) {
  const id = s.id
  const version = s.source?.version ?? anchor.version ?? null
  const usesLine = jsonKeyLine(anchorSource, 'uses')
  const files = pluginCodeDirectories(s)
    .filter(d => existsSync(abs(d)))
    .flatMap(d => walk(abs(d)).map(f => `${d}/${f}`))
  for (const f of pluginImportFindings(files, file => readFileSync(abs(file), 'utf8'), {
    pluginId: id,
    version,
  })) {
    if (f.recorded) {
      add('warn', `${id}:recorded-crossing:${f.file}:${f.line}`, {
        file: f.file,
        line: f.line,
        problem: `imports '${f.specifier}', a recorded crossing for ${id} ${f.recorded.through} and earlier (${f.recorded.reason})`,
        fix: `its next release imports a declared entry instead: ${f.message.split(' — ').pop()}`,
      })
    } else {
      add('fail', `${id}:deep-import:${f.file}:${f.line}`, {
        file: f.file,
        line: f.line,
        problem: `imports '${f.specifier}', past the declared entries — a plugin imports only from them`,
        fix: f.message.split(' — ').pop(),
      })
    }
  }

  const derived = usesOf(REPO_ROOT, id)
  const exportedWithHashes = anchor.hashes !== undefined && anchor.hashes !== null
  const drift = usesDrift(anchor.uses, derived)
  for (const u of drift.unrecorded) {
    add(exportedWithHashes ? 'fail' : 'warn', `${id}:uses-unrecorded:${u.entry}:${u.symbol}`, {
      file: s.anchor,
      line: usesLine,
      problem: `does not record ${u.symbol} from ${u.entry}, which the plugin's source imports`,
      fix: exportedWithHashes
        ? `re-run \`pnpm plugin export ${id} <dir>\` (or \`--in-place\` for a plugin authored here) and commit the manifest it writes`
        : 'nothing to do for a published release; its next `pnpm plugin export` records it',
    })
  }
  for (const u of drift.unused) {
    add('warn', `${id}:uses-unused:${u.entry}:${u.symbol}`, {
      file: s.anchor,
      line: usesLine,
      problem: `records ${u.symbol} from ${u.entry}, which the plugin's source no longer imports`,
      fix: `its next \`pnpm plugin export ${id}\` drops it`,
    })
  }
  const recordedKeys = new Set(
    missingFrom(anchor.uses, ledger).map(m => `${m.entry} :: ${m.symbol}`)
  )
  for (const gone of missingFrom(derived, ledger)) {
    if (recordedKeys.has(`${gone.entry} :: ${gone.symbol}`)) continue
    add('fail', `${id}:surface:${gone.entry}:${gone.symbol}`, {
      file: s.anchor,
      line: usesLine,
      problem: `its source uses ${gone.symbol} from ${gone.entry}, which this kit no longer provides`,
      fix:
        gone.suggestion ??
        `${gone.symbol} is gone from the kit's public API — see docs/plugin-api.md for what replaces it`,
    })
  }

  // A member the APP writes (`APP_WRITTEN_MEMBERS`) WARNS with the kit-package form that replaces
  // it: a sealed plugin package cannot import an app file. Read from the source, ledger or not, so
  // a copy (which has no ledger) is told too; it stands in for that member's `deprecated` row.
  const appWritten = new Set()
  for (const [entry, names] of Object.entries(derived ?? {})) {
    for (const symbol of names ?? []) {
      const advice = appWrittenAdvice(entry, symbol)
      if (!advice) continue
      appWritten.add(`${entry}#${symbol}`)
      add('warn', `${id}:app-written:${entry}:${symbol}`, {
        file: s.anchor,
        line: usesLine,
        problem: `uses ${symbol} from ${entry}, which the app writes: a plugin package cannot import it`,
        fix: advice,
      })
    }
  }

  // A deprecated row the source uses WARNS, by name, whether or not the manifest recorded hashes
  // (every plugin published before they were recorded included). Never a failure: a deprecated
  // form keeps working until the release that removes it.
  const { table, reason } = apiTable()
  for (const d of deprecatedByName(derived, table)) {
    if (appWritten.has(`${d.entry}#${d.symbol}`)) continue
    add('warn', `${id}:deprecated:${d.entry}:${d.symbol}`, {
      file: s.anchor,
      line: usesLine,
      problem: `uses ${d.symbol} from ${d.entry}, which is deprecated`,
      fix: d.use ? `use ${d.use} instead` : 'see docs/plugin-api.md for its replacement',
    })
  }

  if (!exportedWithHashes) {
    notes.push(
      `${id}: records no hashes, so its uses are compared by name only — record them with \`pnpm plugin export ${id}\``
    )
    return
  }
  if (!table) {
    notes.push(`${id}: records hashes, but ${reason}, so they are compared by name only`)
    return
  }
  const plugin = { id, version, hashesFrom: anchor.hashesFrom ?? null }
  const result = compareWithApiTable({ uses: anchor.uses, hashes: anchor.hashes }, table)
  const hashesLine = jsonKeyLine(anchorSource, 'hashes')
  const sites = importSites(
    files.map(f => ({ path: f, text: readFileSync(abs(f), 'utf8') })),
    result.removed.map(f => f.key)
  )
  for (const f of result.removed) {
    const at = sites.get(f.key)?.[0] ?? null
    add('fail', `${id}:api-${f.kind}:${f.entry}:${f.symbol}`, {
      file: at ? at.slice(0, at.lastIndexOf(':')) : s.anchor,
      line: at ? Number(at.slice(at.lastIndexOf(':') + 1)) : hashesLine,
      problem: describeApiFinding(f, table, plugin),
      fix: apiFindingAdvice(f, plugin, table),
    })
  }
  for (const c of result.changed) {
    add('warn', `${id}:hash-changed:${c.entry}:${c.symbol}`, {
      file: s.anchor,
      line: hashesLine,
      problem: describeApiFinding(c, table, plugin),
      fix: `if the kit's release notes do not call the change compatible, rebuild the plugin against this kit, run its tests, and re-export (\`pnpm plugin export ${id}\`)`,
    })
  }
  for (const w of result.warnings) {
    if (!['unrecorded', 'gone-refs', 'reaches-changed'].includes(w.kind)) continue
    add('warn', `${id}:hash-${w.kind}${w.key ? `:${w.entry}:${w.symbol}` : ''}`, {
      file: s.anchor,
      line: hashesLine,
      problem: describeApiFinding(w, table, plugin),
      fix: `rebuild the plugin against this kit, run its tests, and re-export (\`pnpm plugin export ${id}\`)`,
    })
  }
}

/** The used members the API table marks deprecated, by name: `[{ entry, symbol, use }]`. */
function deprecatedByName(uses, table) {
  return compareWithApiTable({ uses }, table)
    .warnings.filter(w => w.kind === 'deprecated')
    .map(w => ({ entry: w.entry, symbol: w.symbol, use: w.use }))
}

/**
 * **The shape a plugin takes before it is split into a package and examples** (`./lib/plugin-shape.mjs`,
 * docs/CONCEPTS.md §16): the kit's own thin-route and thin-page rules over the
 * plugin's trees, the platform it reaches past the context, the roles it names, the calls that
 * record no actor and the deprecated members no ledger row names. Every finding WARNS — a
 * released plugin cannot satisfy a rule retroactively — and becomes a failure when plugins move
 * into packages. Read from the plugin's source, so a copy's own plugin gets the same warnings.
 */
function checkShape(s, anchor, { add, notes, ledger, kitBindings }) {
  const id = s.id
  const files = pluginCodeDirectories(s)
    .filter(d => existsSync(abs(d)))
    .flatMap(d => walk(abs(d)).map(f => `${d}/${f}`))
  const sources = files
    .filter(f => /\.[cm]?[jt]sx?$/.test(f))
    .map(file => ({ file, text: readFileSync(abs(file), 'utf8') }))
  const deprecated = new Set(
    deprecatedByName(usesOf(REPO_ROOT, id), apiTable().table).map(d => `${d.entry}#${d.symbol}`)
  )
  const actorForms = []
  for (const [entry, names] of Object.entries(usesOf(REPO_ROOT, id) ?? {})) {
    for (const symbol of names ?? []) {
      if (deprecated.has(`${entry}#${symbol}`)) continue
      if (ledger.has(entry, `${symbol}As`))
        actorForms.push({ entry, symbol, replacement: `${symbol}As` })
    }
  }
  const ownBindings = new Set(
    (Array.isArray(anchor.bindings) ? anchor.bindings : [])
      .map(b => b?.binding ?? b?.name)
      .filter(b => typeof b === 'string')
  )
  // A recorded exception (`shapeExceptions`) turns its file's finding into a note naming the
  // reason; one that excuses nothing warns, so a stale record does not outlive its cause.
  const exceptions = shapeExceptionsOf(anchor)
  const excused = new Set()
  for (const p of shapeProblems(id, sources, { kitBindings, ownBindings, actorForms })) {
    const recorded = exceptions.find(e => e.rule === p.rule && e.file === p.file)
    if (recorded) {
      excused.add(recorded)
      notes.push(
        `${id}: shape:${p.rule} in ${p.file} recorded as not a role use — ${recorded.reason}`
      )
      continue
    }
    add('warn', `${id}:shape:${p.rule}:${p.file}`, {
      file: p.file,
      line: p.line,
      problem: p.problem,
      fix: p.fix,
    })
  }
  for (const e of exceptions) {
    if (excused.has(e)) continue
    add('warn', `${id}:shape:exception-unused:${e.file}`, {
      file: s.anchor,
      line: null,
      problem: `records a ${e.rule} exception for ${e.file}, which ${e.rule} no longer finds anything in`,
      fix: 'delete the entry from "shapeExceptions"',
    })
  }
  if (kitBindings.size === 0) {
    notes.push(
      `${id}: no binding names to judge (apps/web/worker-configuration.d.ts is missing: run \`pnpm types\`), so platform reads were not checked`
    )
  }
}

/**
 * **The engine / scaffold sort** (`./lib/plugin-sort.mjs`, docs/CONCEPTS.md §16): which files
 * become the plugin's sealed package and which are copied into the app as an example domain when
 * plugins move into packages. One `unsorted` warning for a manifest that declares neither
 * `scaffold` nor `entries`; otherwise the boundary between the two, each finding a WARNING under
 * `<id>:shape:<kind>:<file>`. Exit code unchanged.
 */
function checkSort(s, anchor, { add }) {
  const id = s.id
  const sources = pluginCodeFiles(s).map(file => ({
    file,
    text: /\.[cm]?[jt]sx?$/.test(file) ? readFileSync(abs(file), 'utf8') : '',
  }))
  for (const p of sortProblems(id, anchor, sources, { anchor: s.anchor })) {
    add('warn', `${id}:shape:${p.kind}:${p.file}`, {
      file: p.file,
      line: p.line,
      problem: p.problem,
      fix: p.fix,
    })
  }
}

/**
 * `check --source`: the recorded `scaffold.hashes` against the scaffold files as they are, for a
 * plugin's SOURCE (its own repository's host, or a plugin authored in this checkout). One warning
 * per plugin naming every file whose hash differs, is missing, or has none. Never run in an app's
 * plain `check`: there a differing scaffold file is the app's edit, which is the point of the hashes.
 */
function checkScaffoldHashes(s, anchor, anchorSource, { add }) {
  const recorded = anchor?.scaffold?.hashes
  if (!recorded || typeof recorded !== 'object') return
  const current = currentScaffoldHashes(s, anchor) ?? {}
  const files = [...new Set([...Object.keys(recorded), ...Object.keys(current)])].sort()
  const stale = files.filter(f => recorded[f] !== current[f])
  if (stale.length === 0) return
  const what = f => (!(f in current) ? `${f} (gone)` : !(f in recorded) ? `${f} (new)` : f)
  add('warn', `${s.id}:scaffold-hashes`, {
    file: s.anchor,
    line: jsonKeyLine(anchorSource, 'scaffold'),
    problem: `records scaffold.hashes that no longer match ${stale.length} scaffold file(s): ${stale.map(what).join(', ')}`,
    fix: `re-export before the release: \`pnpm plugin export ${s.id} <plugin repo>\` (or \`pnpm plugin export ${s.id} --in-place\` for a plugin authored in this checkout)`,
  })
}

/** Every file under an installed plugin's code trees, repo-relative. */
function pluginCodeFiles(surface) {
  return pluginCodeDirectories(surface)
    .filter(d => existsSync(abs(d)))
    .flatMap(d => walk(abs(d)).map(f => `${d}/${f}`))
}

/** `scaffold.hashes` for an installed plugin's manifest (null when it declares no scaffold). */
function currentScaffoldHashes(surface, manifest) {
  return scaffoldHashes(manifest, pluginCodeFiles(surface), file => readFileSync(abs(file)))
}

function cmdCheck(args, host) {
  const findings = []
  // `check <id>`: every plugin is still read (a collision needs them all), but the findings shown
  // and the exit code are the named plugin's, its collisions with others, and the host's own.
  const only = args.positional[0] ?? null
  if (only) findSurface(host, only)
  const ledger = requireLedger()
  // The binding names the kit declares, read once and only when a plugin is checked.
  let bindings = null
  const kitBindings = () => {
    if (bindings === null) {
      try {
        bindings = bindingNames(REPO_ROOT)
      } catch {
        bindings = new Set()
      }
    }
    return bindings
  }
  /**
   * One finding, carrying the EDIT rather than only the complaint.
   *
   * `fail` changes the exit code; `warn` reports and does not. **There is no longer a tier a
   * plugin opts into**: the two PREDICTED numbers that used to decide it — a kit range and a
   * contract version — are gone, and nothing left here is a rule a released plugin cannot
   * retroactively satisfy. Every plugin is checked strictly; `warn` is kept for the findings that
   * are not faults in the plugin at all.
   */
  const add = (severity, key, d) => {
    // Right after `add|upgrade --apply` the host has not generated the migration yet — that is the
    // plan's NEXT step (`pnpm db:generate`), not a fault in what was just written. So the audit an
    // apply ends with says it as a note; `pnpm plugin check` on its own stays strict.
    if (args.pendingMigrations && key.endsWith(':migration')) {
      notes.push(`next: ${d.fix}`)
      return
    }
    findings.push({
      id: key,
      severity,
      kind: 'agent',
      assert: 'pnpm plugin check',
      file: d.file,
      line: d.line ?? null,
      problem: d.problem,
      fix: d.fix,
      message: renderDiagnostic(d),
      // The units a finding is about: the key's own (`<id>:…`) and, for a collision, the others
      // in it. None: the host's own (its settings file), in scope for any `check <id>`.
      parties: [
        ...new Set([...(key.includes(':') ? [key.split(':')[0]] : []), ...(d.others ?? [])]),
      ],
    })
  }
  // Things worth SAYING that are not faults — a state the kit itself is legitimately in, or a
  // silence somebody should know about. Printed either way; they never change the exit code.
  const notes = []
  // Every plugin's parsed manifest, kept for the checks that are about the COMBINATION rather than
  // about one plugin: two plugins cannot share a table name, and neither of them is wrong alone.
  const anchors = []
  // The host's Claude Code settings, read once: every plugin's hooks are checked against it.
  const settingsText = readClaudeSettings()
  let claudeSettings = null
  try {
    claudeSettings = settingsText === null ? {} : JSON.parse(settingsText)
  } catch (err) {
    add('fail', 'claude-settings', {
      file: CLAUDE_SETTINGS_FILE,
      problem: `is not valid JSON (${err instanceof Error ? err.message : String(err)})`,
      fix: 'fix the syntax — Claude Code ignores a settings file it cannot parse, hooks included',
    })
  }
  for (const s of host.plugins) {
    const id = s.id
    const vendored = isVendored(s.source, host.kitRepo)
    if (!existsSync(abs(s.anchor))) {
      add('fail', `${id}:anchor`, {
        file: s.anchor,
        problem: `is missing, and the surface says '${id}' is installed`,
        fix:
          `reinstall it with \`pnpm plugin add ${s.source?.repo ?? '<repo>'} --apply\`, or drop ` +
          `the '${id}' surface from ${path.basename(host.manifestPath)}`,
      })
      continue
    }
    // Two plugins are not held to a kit range, for the same reason in two shapes.
    //
    // A VENDORED plugin is version-locked to the kit it ships inside, so its range describes that
    // kit rather than a claim about compatibility. Checking it makes the kit fail against itself
    // for the whole of the release in which the range is raised.
    //
    // A plugin being AUTHORED — recorded in the sidecar, inside the kit itself — is in exactly the
    // same position: the working tree it is written against is the release that has not been cut
    // yet, so its floor is always one bump ahead of `package.json` until `pnpm kit:release` runs.
    // That is the authoring loop working, not a fault, and failing it here would mean the gate
    // could never be green on the branch that raises the floor. In an APP (where `isKit` is false)
    // a `--local` plugin is still checked: there the range is a real claim about somebody's kit.
    // Narrower than it looks: the range is still CHECKED, and a plugin whose range this kit
    // already satisfies passes on its own merits. What is skipped is the failure an uncut release
    // guarantees — and only in the kit, for a plugin recorded in the sidecar, which is exactly the
    // authoring loop.
    // Read ONCE, and before anything that reports against it: every diagnostic below wants a line
    // number in this file, and a manifest that will not parse has to be a finding rather than a
    // stack trace out of `cmdCheck` that says nothing about which plugin it came from.
    const anchorSource = readFileSync(abs(s.anchor), 'utf8')
    let anchor
    try {
      anchor = JSON.parse(anchorSource)
    } catch (err) {
      add('fail', `${id}:manifest-json`, {
        file: s.anchor,
        problem: `is not valid JSON (${err instanceof Error ? err.message : String(err)})`,
        fix: 'fix the syntax — every other check on this plugin reads this file',
      })
      continue
    }
    anchors.push({ surface: s, source: anchorSource, manifest: anchor })

    // A plugin package is held to the package rules, its lock row and its barrel lines; the rules
    // below are about a plugin copied into the app's tree.
    if (isPackageSurface(s)) {
      checkPackagePlugin(s, anchor, add, host)
      continue
    }

    // Every field, naming the field and its legal values.
    for (const p of pluginManifestProblems(anchor, {
      allowedSecretNames: readAllowedSecretNames(REPO_ROOT),
    })) {
      add('fail', `${id}:manifest:${p.field || 'root'}`, {
        file: s.anchor,
        line: p.field ? jsonKeyLine(anchorSource, p.field) : null,
        problem: p.problem,
        fix: p.fix,
      })
    }
    // Hourly at a minimum by default: a warning, not a failure — a released plugin cannot change
    // its schedule retroactively, and a few genuinely need one. An app's own domain is held to it
    // strictly (`tests/config/units.test.ts`), the way #244 treated cron tasks.
    for (const expression of manifestCrons(anchor)) {
      const sub = subHourlyCronProblem(expression)
      if (sub)
        add('warn', `${id}:cron:${expression}`, {
          file: s.anchor,
          line: jsonKeyLine(anchorSource, 'crons'),
          ...sub,
        })
    }

    const authoredHere = host.isKit && host.sidecarIds.includes(id)
    for (const problem of checkRequirements({
      requires: s.requires,
      // A plugin AUTHORED here names the floor of a release that has not been cut yet, so it is
      // always one bump ahead of `package.json` until `pnpm kit:release` runs. That is the
      // authoring loop working, not a fault — and only in the kit, for a sidecar plugin.
      minKit: authoredHere ? null : floorOf(s),
      kitVersion: host.kitVersion,
      presentSurfaces: host.presentSurfaces,
      installedPlugins: host.plugins.map(p => ({ id: p.id, version: p.source?.version ?? null })),
      vendored,
    })) {
      add('fail', `${id}:requires`, {
        file: s.anchor,
        line: jsonKeyLine(anchorSource, 'requires'),
        problem,
        fix: `satisfy it, or amend "requires" in ${s.anchor} to describe what this plugin needs`,
      })
    }
    // A plugin that declares no floor is beyond every gate there is — `checkRequirements` skips
    // it, `unsupportedForKit` skips it, and `kit:upgrade` would carry it across a major version
    // without a word. That is the plugin's choice to make, but not silently.
    if (!vendored && floorOf(s) === null) {
      notes.push(`${id}: declares no minKit, so no kit version is ever checked against it`)
    }

    // **Compatibility, OBSERVED.** Every symbol the plugin names of the host surface, against what
    // this kit's ledger actually provides. This is the check the two predicted numbers were
    // standing in for, and unlike them it cannot be stale: `uses` is derived from the plugin's own
    // imports and the ledger is generated from the kit's own source.
    for (const gone of missingFrom(anchor.uses, ledger)) {
      add('fail', `${id}:surface:${gone.entry}:${gone.symbol}`, {
        file: s.anchor,
        line: jsonKeyLine(anchorSource, 'uses'),
        problem: `uses ${gone.symbol} from ${gone.entry}, which this kit no longer provides`,
        fix:
          gone.suggestion ??
          `${gone.symbol} is gone from the kit's public API — see docs/plugin-api.md for what replaces it, then release the plugin`,
      })
    }
    checkUses(s, anchor, anchorSource, { add, notes, ledger })
    checkShape(s, anchor, { add, notes, ledger, kitBindings: kitBindings() })
    checkSort(s, anchor, { add })
    if (args.source) checkScaffoldHashes(s, anchor, anchorSource, { add })
    for (const kind of BARREL_KINDS) {
      // A plugin with a scaffold assembly is wired through it (`barrelTarget`).
      const { half } = barrelTarget(kind, id, anchor)
      const ships = existsSync(abs(half))
      const wired = hasBarrelLine(readFileSync(abs(BARRELS[kind].file), 'utf8'), kind, id, anchor)
      if (ships && !wired) {
        add('fail', `${id}:barrel:${kind}`, {
          file: BARRELS[kind].file,
          problem: `has no line for '${id}', and ${half} is on disk`,
          fix: `add:  ${barrelLines(kind, id, anchor).join('  +  ')}`,
        })
      }
      if (!ships && wired) {
        add('fail', `${id}:barrel:${kind}`, {
          file: BARRELS[kind].file,
          problem: `names '${id}', and ${half} is not on disk`,
          fix: `remove:  ${barrelLines(kind, id, anchor).join('  +  ')}`,
        })
      }
    }
    const rejects = surfaceDirectories(s)
      .filter(d => existsSync(abs(d)))
      .flatMap(d => walk(abs(d)).map(f => `${d}/${f}`))
      .filter(f => f.endsWith('.rej'))
    for (const f of rejects) {
      add('fail', `${id}:reject`, {
        file: f,
        problem: 'is a rejected hunk an upgrade left behind',
        fix: `apply it into ${f.replace(/\.rej$/, '')} by reading both, then delete ${f}`,
      })
    }

    // **Skills, both ways.** A declared skill missing from `.claude/skills/` is one nobody's agent
    // will ever find; one that is there but misnamed or undescribed never triggers; and a
    // directory under this plugin's namespace that it does NOT declare is invisible to `remove`,
    // so uninstalling would leave instructions behind for code that no longer exists.
    const declaredSkills = pluginSkillDirs(anchor)
    for (const dir of declaredSkills) {
      const file = `${skillTarget(dir)}SKILL.md`
      const problems = skillFileProblems(
        dir,
        existsSync(abs(file)) ? readFileSync(abs(file), 'utf8') : null
      )
      for (const problem of problems) {
        add('fail', `${id}:skill:${dir}`, {
          file: existsSync(abs(file)) ? file : s.anchor,
          line: existsSync(abs(file)) ? 1 : jsonKeyLine(anchorSource, 'skills'),
          problem,
          fix: existsSync(abs(file))
            ? `set the frontmatter to "name: ${dir}" and a one-paragraph "description:" saying when to use it`
            : `reinstall it with \`pnpm plugin upgrade ${id}\` (or \`plugin remove\` + \`add\`), or drop "${dir}" from "skills"`,
        })
      }
    }
    for (const dir of undeclaredSkillDirs(
      id,
      declaredSkills,
      hostSkillDirs(),
      host.plugins.map(p => p.id)
    )) {
      add('fail', `${id}:skill-undeclared:${dir}`, {
        file: skillTarget(dir),
        problem: `is in '${id}'s namespace and '${id}' does not declare it in "skills"`,
        fix: `add "${dir}" to "skills" in ${s.anchor} (and ship it at skills/${dir}/), or delete ${skillTarget(dir)}`,
      })
    }

    // **Claude Code hooks, both ways**, like skills. A declared hook missing from the settings file
    // never runs; one the settings file attributes to this plugin that it does not declare is
    // invisible to the next upgrade's replacement; one whose script is gone fails on every event.
    if (claudeSettings) {
      const declaredHooks = pluginClaudeHooks(anchor)
      const key = h => JSON.stringify([h.event, h.matcher ?? null, h.command, h.timeout ?? null])
      const present = ownedClaudeHooks(
        claudeSettings,
        id,
        host.plugins.map(p => p.id)
      )
      for (const h of declaredHooks.filter(d => !present.some(p => key(p) === key(d)))) {
        add('fail', `${id}:claude-hook:${h.event}`, {
          file: CLAUDE_SETTINGS_FILE,
          problem: `lacks the ${h.event} hook '${id}' declares (${h.command})`,
          fix: `reinstall it with \`pnpm plugin upgrade ${id}\` (or \`plugin remove\` + \`add\`), or drop it from "claudeHooks" in ${s.anchor}`,
        })
      }
      for (const h of present.filter(p => !declaredHooks.some(d => key(d) === key(p)))) {
        add('fail', `${id}:claude-hook-undeclared:${h.event}`, {
          file: CLAUDE_SETTINGS_FILE,
          problem: `carries a ${h.event} hook running '${id}'s skill (${h.command}) that '${id}' does not declare`,
          fix: `delete that hook from ${CLAUDE_SETTINGS_FILE}, or declare it in "claudeHooks" in ${s.anchor}`,
        })
      }
      for (const h of declaredHooks) {
        const parsed = parseClaudeHookCommand(h.command)
        if (!parsed) continue
        const script = `${skillTarget(parsed.dir)}${parsed.script}`
        if (!existsSync(abs(script))) {
          add('fail', `${id}:claude-hook-script:${h.event}`, {
            file: script,
            problem: `is missing, and '${id}'s ${h.event} hook runs it`,
            fix: `reinstall it with \`pnpm plugin upgrade ${id}\`, or drop the hook from "claudeHooks"`,
          })
        }
      }
    }

    // A DO or Workflow class reaches the Worker through the sixth barrel and nowhere else, so
    // `workerExports` is checkable rather than advisory — and it is checked BOTH ways. A name in
    // the manifest that the file does not export is a binding pointed at nothing, and
    // `wrangler deploy` refuses the whole script for it; a class the file exports that the
    // manifest does not name is invisible to `pnpm provision cloudflare <env>`, which reads that
    // list to write the `[[durable_objects.bindings]]` / `[[workflows]]` block — so it deploys
    // with no binding at all.
    const declaredExports = anchor.workerExports ?? []
    const workerHalf = BARRELS.worker.half(id)
    const shipsWorkerHalf = existsSync(abs(workerHalf))
    if (declaredExports.length > 0 && !shipsWorkerHalf) {
      add('fail', `${id}:worker-half`, {
        file: workerHalf,
        problem: `is missing, and ${s.anchor} declares workerExports (${declaredExports.join(', ')})`,
        fix:
          `create it, re-exporting ${declaredExports.join(', ')} — Cloudflare resolves a binding's ` +
          'class_name against the named exports of src/worker.ts, which this barrel half feeds',
      })
    }
    if (shipsWorkerHalf) {
      // `opaque` is an `export *`, whose names need the module resolved to enumerate. Both
      // directions are skipped for one rather than guessed: reporting "declares OrdersHub and does
      // not export it" against a star re-export that plainly does teaches an author to distrust
      // the whole audit.
      const { names, opaque } = workerExportNames(readFileSync(abs(workerHalf), 'utf8'))
      if (declaredExports.length === 0) {
        add('fail', `${id}:worker-undeclared`, {
          file: s.anchor,
          line: jsonKeyLine(anchorSource, 'workerExports'),
          problem: `declares no workerExports, and ${workerHalf} is on disk`,
          fix:
            `set "workerExports" to [${names.map(n => `"${n}"`).join(', ')}] — provisioning reads ` +
            'that list to write the binding block, so a class missing from it gets no binding',
        })
      }
      if (!opaque) {
        for (const name of declaredExports.filter(n => !names.includes(n))) {
          add('fail', `${id}:worker-missing:${name}`, {
            file: workerHalf,
            problem: `does not export ${name}, which ${s.anchor} declares in workerExports`,
            fix:
              `add \`export { ${name} } from './<module>'\` here, or drop "${name}" from ` +
              'workerExports — wrangler deploy refuses the script for a class_name nothing exports',
          })
        }
        for (const name of names.filter(n => !declaredExports.includes(n))) {
          add('fail', `${id}:worker-extra:${name}`, {
            file: s.anchor,
            line: jsonKeyLine(anchorSource, 'workerExports'),
            problem: `does not declare ${name}, which ${workerHalf} exports`,
            fix:
              `add "${name}" to "workerExports" — a class the manifest does not name is invisible ` +
              'to `pnpm provision cloudflare <env>`, which writes its binding block',
          })
        }
      }
    }

    // **A Durable Object is state the FK cascade cannot reach.** Deleting a tenant is one SQL
    // DELETE plus the `tenant.purge` job (D7), and that job is the ONLY thing that ever visits a
    // deleted tenant's state outside Postgres — through each plugin's `onTenantDeleted`. A plugin
    // that keeps a DO and declares no hook leaves one organisation's data live for ever, silently,
    // and no other check can see it: its TABLES are gone, so everything else reads as clean.
    const doBindings = (anchor.bindings ?? []).filter(b => b?.type === 'durable_object')
    if (doBindings.length > 0) {
      const tree = `apps/web/src/plugins/${id}`
      const declaresHook =
        existsSync(abs(tree)) &&
        walk(abs(tree)).some(
          f =>
            /\.tsx?$/.test(f) &&
            declaresProperty(readFileSync(abs(`${tree}/${f}`), 'utf8'), 'onTenantDeleted')
        )
      if (!declaresHook) {
        const which = doBindings.map(b => b.binding ?? b.className ?? '?').join(', ')
        add('fail', `${id}:on-tenant-deleted`, {
          file: `${tree}/index.ts`,
          problem: `declares the durable_object binding(s) ${which} and no hooks.onTenantDeleted`,
          fix:
            'add `hooks: { onTenantDeleted: async (db, tenantId, env) => { … } }` to the ' +
            "ServerPlugin and delete this plugin's Durable Object state there. Derive every " +
            'instance name from the tenant id and loop the names you DECLARE — nothing enumerates ' +
            'the instances of a namespace, so only derived keys are reachable',
        })
      }
    }

    // A member the kit renamed still works — the host reads the old name when the new one is
    // absent — so this is a warning, never a failure: a released plugin keeps passing until the
    // kit release that removes the old name, whose porting note says so.
    const serverTree = `apps/web/src/plugins/${id}`
    if (existsSync(abs(serverTree))) {
      const seen = new Map()
      for (const f of walk(abs(serverTree))) {
        if (!/\.tsx?$/.test(f) || /(^|\/)tests?\//.test(f)) continue
        for (const m of deprecatedServerMembers(readFileSync(abs(`${serverTree}/${f}`), 'utf8')))
          if (!seen.has(m.name)) seen.set(m.name, { ...m, file: `${serverTree}/${f}` })
      }
      for (const m of seen.values())
        add('warn', `${id}:deprecated:${m.name}`, {
          file: m.file,
          problem: `declares \`${m.name}\`, which the kit renamed \`${m.replacement}\``,
          fix: m.fix,
        })
    }

    // **The MCP server's paths are core's.** The host refuses a plugin mounted there at load, but
    // that is a crash on boot; this says the same thing before anything runs. A plugin's tools
    // reach MCP clients through `ServerPlugin.tools` — it never needs a mount or auth of its own.
    if (existsSync(abs(serverTree))) {
      for (const f of walk(abs(serverTree))) {
        if (!/\.tsx?$/.test(f) || /(^|\/)tests?\//.test(f)) continue
        for (const path of reservedMountPaths(readFileSync(abs(`${serverTree}/${f}`), 'utf8')))
          add('fail', `${id}:reserved-path:${path}`, {
            file: `${serverTree}/${f}`,
            problem: `mounts ${path}, which core reserves for the MCP server and its authorization server`,
            fix:
              'move the mount under /api/<plugin id>, and give an MCP client this data as a tool ' +
              "in ServerPlugin.tools (surfaces: ['mcp', …]) — the host's /mcp lists it for you",
          })
      }
    }

    // Two separate things a plugin with tables owes, and neither is visible from the other side.
    const tables = (anchor.schema?.tables ?? []).filter(
      t => !(anchor.schema?.rlsExcluded ?? []).includes(t)
    )
    if ((anchor.schema?.tables ?? []).length > 0) {
      const tags = JSON.parse(
        readFileSync(abs('apps/web/migrations/meta/_journal.json'), 'utf8')
      ).entries.map(e => e.tag)
      if (!tags.some(t => t.includes(`plugin-${id}`))) {
        add('fail', `${id}:migration`, {
          file: 'apps/web/migrations/meta/_journal.json',
          problem: `names no migration for '${id}', which declares tables (${anchor.schema.tables.join(', ')})`,
          fix: `pnpm db:generate --name plugin-${id}-${anchor.version ?? '0.0.0'} && pnpm db:migrate`,
        })
      }
    }

    // **Declared dependencies are really installed.** `plugin add --apply` runs `pnpm --dir <pkg>
    // add <name>@<range>` and nothing ever looked again — so an install whose `pnpm add` failed
    // part-way, or a `remove` whose printed `pnpm remove` somebody ran, leaves a plugin whose
    // imports cannot resolve while every other check here reads as perfectly clean.
    for (const d of missingDependencies(anchor, packageJsonsFor(anchor))) {
      if (d.have === null) {
        add('fail', `${id}:dependency:${d.name}`, {
          file: `${d.pkg}/package.json`,
          problem: `does not list ${d.name}, which ${s.anchor} declares at ${d.range}`,
          fix: `pnpm --dir ${d.pkg} add ${d.name}@${d.range}`,
        })
        continue
      }
      // A range OUTSIDE the declared one is not the same fault: `package.json` is `manual` in
      // `.rocketflare.json`, so an operator is entitled to have pinned it themselves and no kit
      // upgrade reconciles it. One inside it (`^2.3.0` for `^2.2.4`) never reaches here. The fix
      // names the edit, not `pnpm add <name>@<range>`, which writes `^<resolved>` instead.
      add('fail', `${id}:dependency-range:${d.name}`, {
        file: `${d.pkg}/package.json`,
        line: jsonKeyLine(readHostPackageJsonSource(d.pkg), d.name),
        problem: `pins ${d.name} at ${d.have}, outside the ${d.range} ${s.anchor} declares`,
        fix:
          `set "${d.name}": "${d.range}" (or a range inside it) in ${d.pkg}/package.json and run ` +
          `\`pnpm install\`, or set "dependencies"."${d.pkg}"."${d.name}" in ${s.anchor} to ` +
          `${d.have} — whichever range both can live with`,
      })
    }

    // **Plugin imports resolve.** An import that resolves to nothing types as `any`, and every
    // type-level check over it then passes without checking anything — so an unresolved import
    // fails here instead (and a tree with no node_modules fails as one: run `pnpm install`).
    // Only the trees the host compiles: an example under `docs/plugins/<id>/` imports relative to
    // where a reader will copy it, and nothing ever builds it where it sits.
    const pluginSourceFiles = pluginCodeDirectories(s)
      .filter(d => existsSync(abs(d)))
      .flatMap(d => walk(abs(d)).map(f => `${d}/${f}`))
      .filter(f => /\.[cm]?[jt]sx?$/.test(f))
    if (pluginSourceFiles.length > 0) {
      for (const d of unresolvedPluginImports(pluginSourceFiles, { repoRoot: REPO_ROOT })) {
        add('fail', `${id}:unresolved-dependency:${d.file}`, {
          file: d.file,
          line: d.line,
          problem: d.message,
          fix: `install the missing module with \`pnpm add\` or update the import in ${d.file}`,
        })
      }
    }

    // **The tenant-isolation test the kit cannot write for you.** A plugin's tables are
    // tenant-scoped like every other, and no kit suite can see them — which is why both
    // `docs/CONCEPTS.md` §16 and `.claude/rules/kit/testing-plugins.md` say a plugin MUST own this test, and
    // why nothing verified it until now. With agents writing plugins, the one area the kit treats
    // as non-negotiable was the one with no enforcement at all.
    if (tables.length > 0) {
      const testDir = `apps/web/src/plugins/${id}/tests/api`
      const testFiles = existsSync(abs(testDir))
        ? walk(abs(testDir)).filter(f => /\.tsx?$/.test(f))
        : []
      // A helper that makes the organisations may live in a test-support file the test imports
      // (one or two hops, inside the plugin's own tests tree), and counts there.
      const testsTree = `apps/web/src/plugins/${id}/tests/`
      const readTest = rel => (existsSync(abs(rel)) ? readFileSync(abs(rel), 'utf8') : null)
      const proven = testFiles.some(
        f =>
          isolationEvidenceFollowing(`${testDir}/${f}`, readTest, {
            within: rel => rel.startsWith(testsTree),
          }).ok
      )
      if (!proven) {
        add('fail', `${id}:isolation`, {
          file: `${testDir}/`,
          problem: `has no test proving another organisation cannot read ${tables.join(', ')}`,
          fix:
            'add a case that creates a SECOND tenant and drives the real mount as it — copy the ' +
            "describe('tenant isolation') block from apps/web/src/plugins/example-feature/tests/" +
            'api/routes/notes.test.ts. This proves such a test EXISTS, not that it is correct',
        })
      }
    }
  }
  // **Tool names (MCP).** One list goes to chat, agents and every MCP client, so a name is unique
  // across core and every plugin and is one every surface accepts. The tool builder keeps the first
  // and drops the rest at runtime; this names them before that silently happens. Best effort: a
  // name a static read cannot resolve is left to the runtime check.
  const toolDeclarations = []
  const egressDeclarations = []
  const toolBuilders = []
  for (const { manifest } of anchors) {
    const tree = pluginSourceDirs(manifest).server
    if (!existsSync(abs(tree))) continue
    const sources = walk(abs(tree))
      .filter(f => /\.tsx?$/.test(f) && !/(^|\/)tests?\//.test(f))
      .map(f => ({ file: `${tree}/${f}`, text: readFileSync(abs(`${tree}/${f}`), 'utf8') }))
    const sharedDir = pluginSourceDirs(manifest).contracts
    const sharedText = existsSync(abs(sharedDir))
      ? walk(abs(sharedDir))
          .filter(f => /\.ts$/.test(f))
          .map(f => readFileSync(abs(`${sharedDir}/${f}`), 'utf8'))
          .join('\n')
      : ''
    const constants = stringConstants([sharedText, ...sources.map(x => x.text)].join('\n'))
    for (const { file, text } of sources) {
      const tools = declaredTools(text, constants)
      if (tools.length > 0) toolDeclarations.push({ pluginId: manifest.id, file, tools })
      const egress = declaredToolEgress(text, constants)
      if (egress.length > 0)
        egressDeclarations.push({ pluginId: manifest.id, kind: 'plugin', file, tools: egress })
    }
    const entry = sources.find(x => x.file === pluginSourceDirs(manifest).serverEntry)
    toolBuilders.push({
      pluginId: manifest.id,
      builder: entry ? declaresToolBuilder(entry.text) : false,
    })
    // **A multipart route under the 1 MB cap.** Server sources only: the UI half reads no request.
    const serverSources = sources.filter(s => !/\/ui\//.test(s.file.slice(tree.length)))
    for (const p of uploadBodyProblems(manifest.id, serverSources)) {
      add(p.severity, `${p.pluginId}:${p.kind}`, {
        file: p.file,
        line: p.line,
        problem: p.problem,
        fix: p.fix,
      })
    }
  }
  for (const p of toolProblems(toolDeclarations)) {
    add(p.severity, `${p.pluginId}:tool-${p.kind}:${p.tool}`, {
      others: p.others,
      file: p.file,
      problem: p.problem,
      fix: p.fix,
    })
  }
  // **Egress, read as a VALUE.** Can each tool send this organisation's data outside it? A type
  // cannot say — `as Tool` casts are common, and a unit's tools exist only once `tools(ctx)` is
  // called — so this CALLS every builder with a stub context and reads `egress` off what comes
  // back, and reads every `defineTool` call for what it could not show. A tool with no answer is a
  // FAILURE (`egress` is required; the runtime refuses it too): `<id>:egress:<tool>`.
  if (host.plugins.length > 0) {
    const report = readToolEgressReport()
    if (!report) {
      notes.push(
        "the egress value check could not run (`pnpm --dir apps/web exec tsx scripts/tool-egress.ts`), so every plugin's tools were read statically"
      )
    } else {
      for (const u of report.unreadable) {
        if (u.kind === 'plugin')
          notes.push(
            `${u.unit}: tools(ctx) could not be called with the stub context (${u.error}), so its egress was read statically`
          )
      }
    }
    for (const p of egressProblems(report, egressDeclarations, toolBuilders)) {
      add(p.severity, p.kind === 'egress' ? `${p.unit}:egress:${p.tool}` : `${p.unit}:${p.kind}`, {
        file: p.file,
        problem: p.problem,
        fix: p.fix,
      })
    }
    // **The trifecta and `maxAutonomy`**, over the same values — and the trifecta over the static
    // read too, for a builder that queries before it builds: warnings in this release.
    for (const p of governanceProblems(report, egressDeclarations)) {
      add(p.severity, p.id, { file: p.file, problem: p.problem, fix: p.fix })
    }
  }
  // **Two plugins declaring one table name.** The prefix convention is what keeps them apart and
  // nothing enforces it, because nothing derives a table name from an id — so the collision is the
  // checkable half, and it is checked here, where every manifest is in hand. Nothing else sees it:
  // TS2308 catches a duplicated EXPORT name, not a duplicated `pgTable('orders')`, and past that
  // point drizzle-kit emits DDL for one name twice and `plugin remove` drops the other's table.
  for (const clash of tableClashes(anchors.map(a => a.manifest))) {
    const entry = anchors.find(a => a.manifest.id === clash.id)
    if (!entry) continue
    const others = clash.others.map(o => `'${o}'`).join(', ')
    add('fail', `${clash.id}:table:${clash.table}`, {
      others: clash.others,
      file: entry.surface.anchor,
      line: jsonKeyLine(entry.source, 'schema.tables'),
      problem: `declares the table ${clash.table}, which ${others} also declares`,
      fix:
        'rename one of them and release that plugin — every table starts with the first ' +
        `hyphen-separated segment of its plugin's id ('${clash.id}' → ` +
        `'${clash.id.split('-')[0]}_*'), and two plugins cannot share a host with one name ` +
        "between them: a single DROP TABLE takes the other plugin's data",
    })
  }
  // **Units: plugins and the app's own domains together** (docs/CONCEPTS.md §17) — ids, edges,
  // table namespaces and the import walk, the same findings `tests/config/units.test.ts` fails on.
  // A `warn` (another unit's table used directly) never changes the exit code.
  for (const f of unitFindings(REPO_ROOT, { manifest: host.manifest })) {
    add(f.severity, `${f.unit}:unit-${f.kind}:${f.file}:${f.line ?? 0}`, {
      file: f.file,
      line: f.line,
      problem: f.problem,
      fix: f.fix,
    })
  }
  // **Events (D42).** The name rule itself is a manifest problem (above); what needs every manifest
  // in hand is a name two plugins declare, and what needs the source is a name the manifest lists
  // and the shared entry never declares — the manifest is the only part `check` can read without
  // evaluating TypeScript, so it must not drift from the code.
  for (const clash of eventClashes(anchors.map(a => a.manifest))) {
    const entry = anchors.find(a => a.manifest.id === clash.id)
    if (!entry) continue
    add('fail', `${clash.id}:event:${clash.event}`, {
      others: clash.others,
      file: entry.surface.anchor,
      line: jsonKeyLine(entry.source, 'events'),
      problem: `declares the event ${clash.event}, which ${clash.others.map(o => `'${o}'`).join(', ')} also declares`,
      fix: `every event is '<plugin id>.<name>': rename it '${clash.id}.<name>' in "events" and in the shared entry`,
    })
  }
  for (const { surface, source, manifest } of anchors) {
    const events = Array.isArray(manifest.events) ? manifest.events : []
    if (events.length === 0) continue
    const sharedDir = pluginSourceDirs(manifest).contracts
    const sharedSource = existsSync(abs(sharedDir))
      ? walk(abs(sharedDir))
          .filter(f => /\.ts$/.test(f))
          .map(f => readFileSync(abs(`${sharedDir}/${f}`), 'utf8'))
          .join('\n')
      : ''
    for (const name of undeclaredManifestEvents(events, sharedSource)) {
      add('fail', `${manifest.id}:event-undeclared:${name}`, {
        file: surface.anchor,
        line: jsonKeyLine(source, 'events'),
        problem: `lists the event ${name}, which ${sharedDir}/ never declares`,
        fix: `add '${name}': <zod payload schema> to the shared entry's \`events\`, or drop it from "events"`,
      })
    }
  }
  // A prefix `add` has not provisioned yet is the plan's next step; one a removal dropped is not.
  for (const file of wranglerTomls()) {
    const text = readFileSync(abs(file), 'utf8')
    if (!awaitsReprovision(text)) continue
    for (const { surface, manifest } of anchors) {
      const missing = missingWorkerFirstPatterns(text, manifest.apiPrefixes ?? [])
      if (missing.length === 0) continue
      add('fail', `${manifest.id}:worker-first:${file}`, {
        file,
        problem: `run_worker_first lacks ${missing.join(', ')}, the API prefixes of ${surface.id}`,
        fix: 'pnpm provision cloudflare <env> for the environment this toml deploys',
      })
    }
  }
  // Scoped to the named plugin: what is about another plugin alone is counted, not shown.
  const inScope = f => !only || f.parties.length === 0 || f.parties.includes(only)
  const elsewhere = findings.filter(f => !inScope(f))
  const otherPlugins = [...new Set(elsewhere.flatMap(f => f.parties))].sort()
  const failures = findings.filter(f => f.severity === 'fail' && inScope(f))
  const warnings = findings.filter(f => f.severity === 'warn' && inScope(f))
  const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`
  const scopeLine = only
    ? `  (scoped to ${only}; every plugin was read for collisions. ${
        otherPlugins.length === 0
          ? 'No other plugin has findings'
          : `Not shown: ${count(elsewhere.filter(f => f.severity === 'fail').length, 'failure')} and ${count(elsewhere.filter(f => f.severity === 'warn').length, 'warning')} of ${count(otherPlugins.length, 'other unit')} (${otherPlugins.join(', ')}); \`pnpm plugin check\` shows them`
      })`
    : null
  // A note about another plugin (`<id>: …`) is that plugin's, like its findings.
  const shownNotes = notes.filter(n => {
    const about = /^([a-z][a-z0-9-]*): /.exec(n)?.[1]
    return !only || !about || about === only || !host.plugins.some(p => p.id === about)
  })

  // The audit as DATA. Every failure `check` can report is agent-fixable — it is a statement about
  // this tree, not a decision about somebody's data — so each carries `kind: 'agent'` and the one
  // assertion that settles it. A `human` failure would be a contradiction: nothing here waits.
  //
  // `warnings` is the second list rather than a flag on the first, because `ok` has to keep meaning
  // "this exits 0". A rule a released plugin cannot retroactively satisfy belongs in the output and
  // not in the exit code (`auditSeverity`).
  if (args.json) {
    out(
      JSON.stringify(
        {
          format: PLUGIN_JSON_OUTPUT_FORMAT,
          ok: failures.length === 0,
          plugins: host.plugins.map(s => ({
            id: s.id,
            version: s.source?.version ?? null,
            vendored: isVendored(s.source, host.kitRepo),
            local: host.sidecarIds.includes(s.id),
            minKit: floorOf(s),
          })),
          failures,
          warnings,
          notes: shownNotes,
          ...(only
            ? {
                scope: {
                  plugin: only,
                  otherFindings: {
                    failures: elsewhere.filter(f => f.severity === 'fail').length,
                    warnings: elsewhere.filter(f => f.severity === 'warn').length,
                    units: otherPlugins,
                  },
                },
              }
            : {}),
        },
        null,
        2
      )
    )
    return failures.length === 0 ? 0 : 1
  }
  for (const n of shownNotes) out(`note: ${n}`)
  for (const w of warnings) out(`warn: ${w.message}`)

  if (host.plugins.length === 0 && failures.length === 0) {
    out('No plugins installed — nothing to check.')
    return 0
  }
  if (only && failures.length === 0) {
    out(`✔ ${only} checks out`)
    if (scopeLine) out(scopeLine)
    return 0
  }
  if (failures.length === 0) {
    out(`✔ ${host.plugins.length} plugin(s) check out: ${host.plugins.map(p => p.id).join(', ')}`)
    const vendored = host.plugins.filter(p => isVendored(p.source, host.kitRepo)).map(p => p.id)
    if (vendored.length > 0) {
      out(`  (${vendored.join(', ')} vendored — shipped inside the kit, so minKit is not checked)`)
    }
    // Only the ones whose floor this kit does NOT yet reach are worth a line: an author on the
    // branch that raises the floor sees why they were let through, and an author whose floor is
    // already met sees nothing, because nothing was skipped for them.
    const ahead = host.isKit
      ? host.plugins.filter(p => {
          const floor = floorOf(p)
          return (
            host.sidecarIds.includes(p.id) &&
            floor &&
            (!BARE_VERSION.test(floor) || compareVersions(host.kitVersion, floor) < 0)
          )
        })
      : []
    if (ahead.length > 0) {
      out(
        `  (${ahead.map(p => `${p.id} wants kit ${floorOf(p)}`).join(', ')} — authored here, and the kit release it names is not cut yet)`
      )
    }
    return 0
  }
  warn(...failures.map(f => `✖ ${f.message}`))
  if (scopeLine) warn(scopeLine)
  return 1
}

// ---------------------------------------------------------------- export

/**
 * Copy an installed plugin back out into a plugin repository checkout — the other half of the
 * authoring loop, and the only command that is MEANT to be run inside the kit.
 */
function cmdExport(args, host) {
  const [id, dir] = args.positional
  // A plugin package: its folder (in a plugin repository), or the app's own one by id.
  const packageDir =
    args.positional.length === 1 &&
    existsSync(path.resolve(id)) &&
    statSync(path.resolve(id)).isDirectory()
      ? path.resolve(id)
      : host.plugins.find(p => p.id === id && isPackageSurface(p))
        ? abs(packageDirOf(id))
        : null
  if (packageDir) return cmdExportPackage(packageDir, args)
  if (args.check) stop(2, 'error: --check is for a plugin package folder: export <dir> --check')
  if (args.inPlace) return exportInPlace(id, host, args)
  if (!id || !dir) stop(2, 'error: export needs a plugin id and a target directory', '', USAGE)
  const surface = findSurface(host, id)
  const target = path.resolve(dir)
  mkdirSync(target, { recursive: true })

  let copied = 0
  for (const d of [...surfaceDirectories(surface), `docs/plugins/${id}`]) {
    if (!existsSync(abs(d))) continue
    // A skill goes back to where a plugin ships it — `skills/<dir>/`, never `.claude/`, which in a
    // plugin repository is that repository's own tooling and is never copied into a host.
    const out = d.startsWith(SKILLS_ROOT) ? `skills/${d.slice(SKILLS_ROOT.length)}` : d
    for (const rel of walk(abs(d))) {
      // `docs/plugins/<id>/upgrades/` is the HOST's copy of the plugin's release notes, written by
      // `add` from the plugin's own `docs/upgrades/` — exporting it would plant a stale second
      // copy in the plugin repository. Anything else under `docs/plugins/<id>/` is the plugin's.
      if (d === `docs/plugins/${id}` && rel.split(path.sep)[0] === 'upgrades') continue
      const file = path.join(target, out, rel)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, readFileSync(abs(`${d}/${rel}`)))
      copied += 1
    }
  }
  const anchor = JSON.parse(readFileSync(abs(surface.anchor), 'utf8'))
  const exported = exportedUses(id, args)
  const { uses, hashes, hashesFrom } = exported
  const { hashes: _stale, hashesFrom: _staleFrom, ...unhashed } = anchor
  const manifest = {
    ...unhashed,
    repo: anchor.repo ?? surface.source?.repo,
    subdir: anchor.subdir ?? surface.source?.subdir ?? '',
    anchor: surface.anchor,
    // **`uses` is DERIVED here, never carried over from the anchor.** It is a measurement of the
    // tree being exported, so re-deriving it is what keeps a plugin's declared surface true of the
    // code it actually ships — the whole reason compatibility is observed rather than predicted.
    uses,
    // The hash of every member it uses and every type those reach, from this kit's API table
    // (`exportedUses`), and the kit release they were taken from: what `plugin check`, `plugin add`
    // and `kit:upgrade` compare with the installing kit's table.
    ...(hashes ? { hashes } : {}),
    ...(hashes && hashesFrom ? { hashesFrom } : {}),
    minKit: floorOf(anchor),
    // The skill directories are the HOST's half of a declared skill, derived from "skills" at
    // every install — carrying them in "paths" would be a second statement of the same thing.
    // The plugin's OWN `paths` when it declared them; the host's additions (`docs/plugins/<id>/**`
    // for the notes it copies, each skill's host directory) are re-derived at every install.
    paths:
      anchor.paths ??
      (surface.paths ?? []).filter(
        p => !p.startsWith(SKILLS_ROOT) && p !== `docs/plugins/${id}/**`
      ),
    registries: surface.registries,
  }
  // `scaffold.hashes`, when the plugin sorts its files: each scaffold file AS RELEASED, so moving
  // the scaffold into an app later can tell the app's edits from the release.
  const sorted = withScaffoldHashes(manifest, currentScaffoldHashes(surface, manifest))
  // **Both copies get the same manifest, as the same bytes.** The loop above copied the HOST's
  // anchor, which still holds the `uses` it was installed with, so a plugin repository kept two
  // manifests that disagreed. `add` writes the anchor from the release manifest (the source of
  // truth), so this changes nothing a host installs; it keeps the repository's own copy true.
  // Both are formatted as `add` leaves the anchor in a host (Biome, at the anchor's path), so the
  // two are byte-identical and re-exporting an untouched plugin rewrites nothing.
  const json = formattedLikeAdd(surface.anchor, Buffer.from(`${JSON.stringify(sorted, null, 2)}\n`))
  writeFileSync(path.join(target, PLUGIN_MANIFEST_FILE), json)
  writeFileSync(path.join(target, surface.anchor), json)
  out(
    `✔ ${copied} file(s) + ${PLUGIN_MANIFEST_FILE} written to ${target}` +
      ` (and ${surface.anchor}, the same manifest)`,
    ...hashesLine(exported, anchor, args),
    '',
    'That directory is now a plugin repository. `git init && git add -A && git commit` it, then',
    `install it back with \`pnpm plugin add ${target} --local\`.`
  )
  return 0
}

/**
 * What an export records: `uses`, re-derived from the plugin's tree, always; `hashes`, the hash of
 * each used member and of every type it reaches, from this kit's API table
 * (`packages/kit-tools/api.json`, which every app has); and `hashesFrom`, the kit release the
 * table belongs to. Hashes are recorded by default wherever there is a table, so a plugin authored
 * in an app is checked by hash like a published one; `--no-hashes` drops them (and `hashesFrom`).
 * A kit with no table (before 1.0) records none, and `--hashes` there stops.
 */
function exportedUses(id, args) {
  const uses = usesOf(REPO_ROOT, id)
  const { table, reason } = apiTable()
  if (args.hashes === true && !table) {
    stop(1, `error: --hashes needs this kit's API table, and there is none: ${reason}.`)
  }
  if (args.hashes === false || !table) return { uses, hashes: null, hashesFrom: null }
  return { uses, hashes: apiTableHashes(uses, table), hashesFrom: table.kitVersion }
}

/** The line an export prints about `hashes`: what it did, and why when it wrote none. */
function hashesLine({ hashes, hashesFrom }, anchor, args) {
  if (hashes) {
    return [
      `  hashes: ${Object.keys(hashes).length} recorded from ${API_TABLE_FILE}${hashesFrom ? ` (kit ${hashesFrom})` : ''}`,
    ]
  }
  if (args.hashes === false)
    return [`  hashes: ${anchor.hashes ? 'dropped' : 'none'} (--no-hashes)`]
  return [`  hashes: none recorded — ${apiTable().reason}`]
}

/**
 * The manifest with `uses`, `hashes` and `hashesFrom` replaced, every other field kept in its
 * order (`hashes` and `hashesFrom` right after `uses`).
 */
function withUses(anchor, { uses, hashes, hashesFrom }) {
  const next = {}
  const put = () => {
    next.uses = uses
    if (hashes) next.hashes = hashes
    if (hashes && hashesFrom) next.hashesFrom = hashesFrom
  }
  for (const [key, value] of Object.entries(anchor)) {
    if (key === 'hashes' || key === 'hashesFrom') continue
    if (key === 'uses') put()
    else next[key] = value
  }
  if (!('uses' in next)) put()
  return next
}

/**
 * `export <id> --in-place`: rewrite `uses` and `hashes` in the installed manifest (the anchor),
 * keeping every other field and its order. For a plugin authored or vendored in this checkout,
 * whose anchor IS its manifest; `plugin check` then holds the record to the source exactly.
 */
function exportInPlace(id, host, args) {
  if (!id) stop(2, 'error: export --in-place needs a plugin id', '', USAGE)
  const surface = findSurface(host, id)
  const anchor = JSON.parse(readFileSync(abs(surface.anchor), 'utf8'))
  const exported = exportedUses(id, args)
  const next = withUses(anchor, exported)
  const sorted = withScaffoldHashes(next, currentScaffoldHashes(surface, next))
  writeFileSync(abs(surface.anchor), `${JSON.stringify(sorted, null, 2)}\n`)
  formatWritten([surface.anchor])
  const symbols = Object.values(exported.uses).reduce((n, names) => n + names.length, 0)
  out(
    `✔ ${surface.anchor}: uses ${symbols} symbol(s)` +
      (sorted.scaffold?.hashes
        ? `; ${Object.keys(sorted.scaffold.hashes).length} scaffold file hash(es)`
        : ''),
    ...hashesLine(exported, anchor, args)
  )
  return 0
}

// ---------------------------------------------------------------- main

// ---------------------------------------------------------------- plugin packages

/**
 * A plugin release that is a sealed package (`packages/plugin-<id>/` plus a scaffold) goes through
 * `src/plugins/package/plugin-package.mjs`: every write planned and checked before the first one,
 * the package verified against its own `release.json`, the scaffold by the kit's rule. These
 * functions only open the sources, print the plan and run it.
 */
const today = () => new Date().toISOString().slice(0, 10)
const runCommand = (cmd, argv) => spawnSync(cmd, argv, { cwd: REPO_ROOT, stdio: 'inherit' })
const packageFormatter = work => biomeFormatter(REPO_ROOT, path.join(work, 'stage'))
/** The raw `.rocketflare.json` (never the sidecar-merged view): surfaces as written. */
const rawKitManifest = host => JSON.parse(readFileSync(host.manifestPath, 'utf8'))

/** `{ plan, work }` printed (or as JSON), and applied when `--apply`. The exit code. */
function finishPackagePlan(args, host, plan, { work, source }) {
  if (args.json) {
    const { writes, diffs, ...rest } = plan
    out(
      JSON.stringify(
        {
          format: PLUGIN_JSON_OUTPUT_FORMAT,
          ...rest,
          writes: writes.map(w => ({ path: w.path, kind: w.kind, section: w.section })),
          diffs: diffs.map(d => d.path),
          commands: plan.commands.map(c =>
            [c.cmd === process.execPath ? 'node' : c.cmd, ...c.args].join(' ')
          ),
        },
        null,
        2
      )
    )
  } else out(...renderPackagePlan(plan, { label: host.label, source }))
  if (plan.status === 'refused') {
    if (work && plan.diffs.length > 0) writeDiffs(work, plan)
    return exitOf(plan)
  }
  if (!args.apply) {
    if (!args.json) out('', 'Plan only: nothing written. Re-run with --apply to carry it out.')
    return 0
  }
  const { exitCode } = applyPackagePlan({
    root: REPO_ROOT,
    plan,
    run: runCommand,
    log: args.json ? () => {} : out,
    warn,
    allowDirty: args.allowDirty,
    work,
  })
  if (exitCode !== 0) return exitCode
  return auditAfterApply(args, plan.id)
}

/**
 * A release of package plugin `id` from `repo` (`subdir` in it) at `ref` (the newest release when
 * null): mirrored and extracted (`fetchPackageRelease`), or, for a working folder named with no
 * ref, copied (`copyPackageRelease`). `{ release, ref, commit, work }`; a fetch problem is a release
 * problem, refused by the plan.
 */
function packageReleaseAt({ repo, subdir, ref, id, args, local = false }) {
  if (local) {
    const from = path.resolve(repo, subdir)
    const got = copyPackageRelease({ root: REPO_ROOT, from, id })
    if ('problems' in got)
      return { release: { id, problems: got.problems }, ref: null, commit: null, work: null }
    const { quiet } = makeGit(path.resolve(repo))
    const head = quiet(['rev-parse', 'HEAD'])
    return {
      release: readPackageRelease(got, { id }),
      ref: null,
      commit: head.ok ? head.out.trim() : null,
      work: got.work,
    }
  }
  const m = ensureMirror(repo, pluginMirrorDir(repo), { fetch: args.fetch, cwd: REPO_ROOT, warn })
  const manifest = subdir === '' ? PACKAGE_PLUGIN_MANIFEST : `${subdir}/${PACKAGE_PLUGIN_MANIFEST}`
  const at = m.releaseRef(id, ref) ?? m.latestTagFor(id, { manifest }) ?? 'HEAD'
  if (!m.resolves(at)) stop(1, `error: '${at}' is not in ${repo}`)
  const got = fetchPackageRelease({ root: REPO_ROOT, gitDir: m.dir, ref: at, subdir, id })
  if ('problems' in got)
    return { release: { id, problems: got.problems }, ref: at, commit: m.commitOf(at), work: null }
  return {
    release: readPackageRelease(got, { id, version: parseReleaseTag(at)?.version ?? null }),
    ref: at,
    commit: got.commit,
    work: got.work,
  }
}

/**
 * A package plugin's manifest with `uses` widened to what its code really imports, and the
 * imports its `plugin.json` does not declare, as `entry#name`: a release whose `uses` leaves out a
 * member it calls is compared on the member all the same, so a stale or hand-trimmed `uses` cannot
 * carry a removed member past the check. `dir` is the package folder (in the app or a release
 * tree); its files are read at their app path (`packages/plugin-<id>/…`), as `plugin convert`
 * derives `uses` (`usesOfSources`).
 */
function withActualUses(pj, dir, id) {
  const sources = []
  const walkCode = rel => {
    for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const at = rel === '' ? e.name : `${rel}/${e.name}`
      if (e.name === 'node_modules' || e.name === '.git' || at === 'skills') continue
      if (e.isDirectory()) walkCode(at)
      else if (e.isFile() && /\.(tsx?|mts|mjs|jsx?)$/.test(e.name))
        sources.push([`${packageDirOf(id)}/${at}`, readFileSync(path.join(dir, at), 'utf8')])
    }
  }
  if (existsSync(dir)) walkCode('')
  let actual = {}
  try {
    actual = usesOfSources(sources, { packages: true })
  } catch {}
  const declared = pj?.uses && typeof pj.uses === 'object' ? pj.uses : {}
  const uses = {}
  const undeclared = []
  for (const entry of [...new Set([...Object.keys(declared), ...Object.keys(actual)])].sort()) {
    const named = Array.isArray(declared[entry]) ? declared[entry] : []
    for (const name of actual[entry] ?? [])
      if (!named.includes(name)) undeclared.push(`${entry}#${name}`)
    uses[entry] = [...new Set([...named, ...(actual[entry] ?? [])])].sort()
  }
  return { pj: { ...pj, uses }, undeclared }
}

/** The warning `add`, `upgrade` and `check` give for imports a plugin's `uses` leaves out. */
const undeclaredLine = (id, undeclared) =>
  `${id} imports ${undeclared.length} kit member(s) its plugin.json \`uses\` does not declare (${undeclared.slice(0, 5).join(', ')}${undeclared.length > 5 ? ', …' : ''}): they are compared by name; its author re-runs \`pnpm plugin export\``

/** `plugin add` for a source that is a plugin package. */
function cmdAddPackage(args, host, source) {
  const pluginJson = JSON.parse(source.read(PACKAGE_PLUGIN_MANIFEST).toString('utf8'))
  const id = pluginJson.id
  const idProblem = pluginIdProblem(id)
  if (idProblem) stop(1, `error: ${PACKAGE_PLUGIN_MANIFEST}: ${idProblem}`)
  if (args.local)
    stop(
      2,
      'error: --local is for a plugin copied into the app; a plugin package is recorded in .rocketflare.json and its lock row in .rocketflare.lock'
    )
  const at = path.resolve(source.origin, source.subdir ?? '')
  const appOwned =
    source.kind === 'local' &&
    at === abs(packageDirOf(id)) &&
    !existsSync(path.join(at, 'release.json'))
  const repo = pluginJson.repo ?? source.remote ?? (source.kind === 'local' ? source.origin : null)
  const sourceRecord = {
    repo: appOwned ? '.' : repo,
    subdir: appOwned ? packageDirOf(id) : (source.subdir ?? ''),
    version: pluginJson.version ?? null,
    commit: null,
  }
  let got
  if (appOwned) {
    got = {
      release: {
        id,
        appOwned: true,
        dir: REPO_ROOT,
        files: walk(at).filter(f => !f.startsWith('node_modules/')),
        pluginJson,
        packageJson: JSON.parse(readFileSync(path.join(at, 'package.json'), 'utf8')),
        problems: [],
      },
      work: pluginWorkDir(REPO_ROOT, id, 'app'),
      commit: null,
    }
  } else if (source.kind === 'local') {
    got = packageReleaseAt({
      repo: source.origin,
      subdir: source.subdir ?? '',
      ref: null,
      id,
      args,
      local: true,
    })
  } else {
    got = packageReleaseAt({
      repo: source.origin,
      subdir: source.subdir ?? '',
      ref: source.ref,
      id,
      args,
    })
  }
  sourceRecord.commit = got.commit
  if (!appOwned && got.release.manifest) sourceRecord.version = got.release.manifest.plugin.version
  // The floor and the plugins it needs, then the API table: both before a byte is written.
  const pj = got.release.pluginJson ?? pluginJson
  const requirements = checkRequirements({
    requires: pj.requires,
    minKit: floorOf(pj),
    uses: null,
    kitVersion: host.kitVersion,
    presentSurfaces: host.presentSurfaces,
    installedPlugins: host.plugins.map(p => ({ id: p.id, version: p.source?.version ?? null })),
  })
  for (const p of pluginSecretProblems(pj, {
    allowedSecretNames: readAllowedSecretNames(REPO_ROOT),
  }))
    requirements.push(`${p.field}: ${p.problem} — ${p.fix}`)
  if (requirements.length > 0) {
    warn(
      `error: ${id} cannot be installed here:`,
      ...requirements.map(p => `  ✖ ${p}`),
      '',
      'Nothing written.'
    )
    return 6
  }
  const dir = got.release.dir
  const actual =
    appOwned || !got.release.manifest
      ? null
      : withActualUses(pj, path.join(dir, packageDirOf(id)), id)
  const api =
    appOwned || !got.release.manifest
      ? null
      : apiCompatibility(
          actual.pj,
          () =>
            Object.keys(got.release.manifest.packages[`plugin-${id}`].files).map(f => ({
              path: `${packageDirOf(id)}/${f}`,
              text: readFileSync(path.join(dir, packageDirOf(id), f), 'utf8'),
            })),
          args
        )
  if (api && actual.undeclared.length > 0) api.warn.push(undeclaredLine(id, actual.undeclared))
  const work = got.work ?? pluginWorkDir(REPO_ROOT, id, 'refused')
  const plan = planPackageAdd({
    root: REPO_ROOT,
    release: got.release,
    names: host.names,
    format: packageFormatter(work),
    api,
    source: sourceRecord,
    today: today(),
    recordsFile: path.relative(REPO_ROOT, host.manifestPath),
    installedIds: host.plugins.map(p => p.id),
  })
  return finishPackagePlan(args, host, plan, {
    work,
    source: appOwned
      ? `${packageDirOf(id)} (the app's own)`
      : `${source.origin}${got.ref ? `@${got.ref}` : ''}`,
  })
}

/** `plugin upgrade` for a plugin installed as a package. */
function cmdUpgradePackage(args, host, surface) {
  const id = surface.id
  if (args.apply) requireClean(args)
  if (surface.appOwned || surface.source?.repo === '.') {
    out(
      `${id} is the app's own plugin package (${packageDirOf(id)}): there is no release to upgrade from. Edit it in place.`
    )
    return 0
  }
  if (args.continue || args.rehearse || args.from)
    stop(
      2,
      'error: --continue, --rehearse and --from are for a plugin copied into the app, not a plugin package'
    )
  const installed = installedPackage(REPO_ROOT, id)
  if ('error' in installed) stop(1, `error: ${installed.error}`)
  const repo = surface.source?.repo
  const subdir = (surface.source?.subdir ?? '').replace(/^\/|\/$/g, '')
  if (!repo) stop(3, `error: ${id} records no source repo, so there is nothing to upgrade from.`)
  const local =
    existsSync(repo) && !existsSync(path.join(repo, '.git')) && !existsSync(path.join(repo, 'HEAD'))
  const target = packageReleaseAt({ repo, subdir, ref: args.to, id, args, local })
  if (
    target.release.manifest &&
    target.release.manifest.plugin.version === installed.manifest.plugin.version
  ) {
    out(`${id} is already at ${installed.manifest.plugin.version} — nothing to do.`)
    return 0
  }
  const kitManifest = rawKitManifest(host)
  const pkgId = `plugin-${id}`
  // The release installed here, fetched again: the base an edited file is merged from (and the
  // one a patch maps across from).
  const base =
    surface.source?.commit && !local
      ? packageReleaseAt({ repo, subdir, ref: surface.source.commit, id, args }).release
      : null
  // A file held at an earlier release is merged from that release, read from the mirror.
  const heldReleases = new Map()
  const heldBase = (version, rel) => {
    if (local) return { error: `${id} comes from a local folder, which holds no earlier release` }
    if (!heldReleases.has(version)) {
      const m = ensureMirror(repo, pluginMirrorDir(repo), { fetch: false, cwd: REPO_ROOT, warn })
      const at = m.releaseRef(id, version)
      heldReleases.set(
        version,
        m.resolves(at)
          ? packageReleaseAt({ repo, subdir, ref: version, id, args: { ...args, fetch: false } })
              .release
          : null
      )
    }
    return heldReleaseEntry(heldReleases.get(version), id, version, rel)
  }
  const actual = target.release.manifest
    ? withActualUses(
        target.release.pluginJson ?? {},
        path.join(target.release.dir, packageDirOf(id)),
        id
      )
    : null
  const api = target.release.manifest
    ? apiCompatibility(
        actual.pj,
        () =>
          Object.keys(target.release.manifest.packages[pkgId].files).map(f => ({
            path: `${packageDirOf(id)}/${f}`,
            text: readFileSync(path.join(target.release.dir, packageDirOf(id), f), 'utf8'),
          })),
        args
      )
    : null
  if (api && actual.undeclared.length > 0) api.warn.push(undeclaredLine(id, actual.undeclared))
  const work = target.work ?? pluginWorkDir(REPO_ROOT, id, 'refused')
  const plan = planPackageUpgrade({
    root: REPO_ROOT,
    id,
    installed,
    target: target.release,
    base,
    heldBase,
    scratch: path.join(work, 'merge'),
    names: host.names,
    format: packageFormatter(work),
    api,
    kitManifest,
    today: today(),
    source: { repo, commit: target.commit },
    recordsFile: path.relative(REPO_ROOT, host.manifestPath),
    installedIds: host.plugins.map(p => p.id),
  })
  return finishPackagePlan(args, host, plan, {
    work,
    source: `${repo}${target.ref ? `@${target.ref}` : ''}`,
  })
}

/** `plugin remove` for a plugin installed as a package. */
function cmdRemovePackage(args, host, surface) {
  const id = surface.id
  if (args.apply) requireClean(args)
  const work = pluginWorkDir(REPO_ROOT, id, 'remove')
  const plan = planPackageRemove({
    root: REPO_ROOT,
    id,
    surface,
    format: packageFormatter(work),
    force: args.forceAppOwned,
    kitManifest: rawKitManifest(host),
    recordsFile: path.relative(REPO_ROOT, host.manifestPath),
    // A surface recorded `--local` (or converted from one) lives in the sidecar: it goes too.
    sidecar: host.sidecarPath ? path.relative(REPO_ROOT, host.sidecarPath) : null,
    installedIds: host.plugins.map(p => p.id),
  })
  return finishPackagePlan(args, host, plan, { work, source: null })
}

/**
 * A plugin installed as a copied tree whose next release is a package: not ported in this kit, and
 * nothing is written. What it means for this app is worked out first, read only: the files of the
 * tree the app changed since it was installed (compared with that release, each diff written under
 * `.upgrade/`) with their homes in the package, and whether the package's tables are the tree's.
 * Then the steps, each one command with its own plan and git's undo.
 */
function refuseTreeToPackage(id, surface, to, { m, from, to: toRef, subdir, host }) {
  const inRepo = rel => (subdir === '' ? rel : `${subdir}/${rel}`)
  const outOfRepo = rel => (subdir === '' ? rel : rel.slice(subdir.length + 1))
  const appFiles = treeFolders(id).flatMap(f => filesUnder(f.slice(0, -1)))
  const pinnedFiles = treeFolders(id).flatMap(f => m.listFiles(from, inRepo(f)).map(outOfRepo))
  const targetFiles = m
    .listFiles(toRef, subdir)
    .map(outOfRepo)
    .filter(f => !f.startsWith('docs/upgrades/'))
  const json = (ref, file) => {
    const r = m.tryShow(ref, inRepo(file))
    try {
      return r.ok ? JSON.parse(r.out) : null
    } catch {
      return null
    }
  }
  const readDisk = rel =>
    lstatSync(abs(rel)).isSymbolicLink()
      ? Buffer.from(readlinkSync(abs(rel)))
      : readFileSync(abs(rel))
  const report = treeToPackageReport({
    id,
    appFiles,
    appBytes: readDisk,
    pinned: {
      files: pinnedFiles,
      bytes: rel => Buffer.from(materialise(m.showRaw(from, inRepo(rel)), host.names, rel)),
    },
    same: (rel, disk, was) =>
      disk.equals(was) || disk.equals(Buffer.from(formattedLikeAdd(rel, was))),
    targetFiles,
    tables: {
      before: json(from, PLUGIN_MANIFEST_FILE)?.schema?.tables ?? [],
      after: json(toRef, PACKAGE_PLUGIN_MANIFEST)?.schema?.tables ?? [],
    },
  })
  const work = pluginWorkDir(REPO_ROOT, id, 'to-package')
  rmSync(work, { recursive: true, force: true })
  for (const f of report.files) {
    const rel = `${f.path}.diff`
    if (writePathProblem(work, rel)) continue
    mkdirSync(path.dirname(path.join(work, rel)), { recursive: true })
    writeFileSync(path.join(work, rel), f.diff)
  }
  const appRoot = surface.anchor ? path.dirname(surface.anchor) : `apps/web/src/plugins/${id}`
  const repoArg = `${surface.source?.repo ?? '<repo>'}@${toRef}${subdir ? ` --subdir ${subdir}` : ''}`
  warn(
    `error: ${id}'s release ${to} is a plugin package (packages/plugin-${id}/), and ${id} is installed here as a copied tree (${appRoot}/).`,
    'An upgrade does not move a plugin from one shape to the other in one step: the tree is removed by its own plan, then the package is added by its own.',
    '',
    ...renderTreeToPackage(report, { id, diffsAt: path.relative(REPO_ROOT, work) }),
    '',
    'By hand, in this order (each step prints its plan first; commit after each, so git can undo it):',
    `  1. keep what you changed: the diffs above are under ${path.relative(REPO_ROOT, work)}/ (ignored by git), and git keeps the tree after step 2`,
    `  2. pnpm plugin remove ${id}, read the plan, then the same with --apply (add --force-app-owned if it stops for files you changed in the plugin's app-owned paths). Its tables stay`,
    `  3. pnpm plugin add ${repoArg}, read the plan, then the same with --apply`,
    `  4. pnpm db:generate --name plugin-${id}-package   (see "Tables" above; read any SQL before pnpm db:migrate)`,
    '  5. carry each change listed above to its new home, then pnpm gate',
    '',
    'Nothing written in the app.'
  )
  return 1
}

/**
 * `plugin export <dir>` for a plugin package: `plugin.json` gets `uses` (every kit package entry
 * its code imports), `hashes` and `hashesFrom` from this kit's API table; `release.json` is built
 * by `buildPluginRelease` over the files as they will be committed. `--check` writes nothing and
 * exits 1 when either would change: the plugin repository's CI step.
 */
function cmdExportPackage(dir, args) {
  const has = rel => existsSync(path.join(dir, rel))
  if (!isPackageSource(has))
    stop(
      2,
      `error: ${dir} is not a plugin package (a plugin.json beside a package.json, no ${PLUGIN_MANIFEST_FILE})`
    )
  const uses = packageUses(dir, moduleImports)
  const { table, reason } = apiTable()
  if (args.hashes === true && !table)
    stop(1, `error: --hashes needs this kit's API table, and there is none: ${reason}.`)
  // A package records hashes only where it already does (the reference plugin, until they go) or
  // when asked: a converted plugin declares the kit it runs on instead, and keeps none.
  let recorded = false
  try {
    recorded = recordsHashes(JSON.parse(readFileSync(path.join(dir, 'plugin.json'), 'utf8')))
  } catch {}
  const wanted = args.hashes ?? recorded
  const hashes = !wanted || !table ? null : apiTableHashes(uses, table)
  let result
  try {
    result = exportPackage(dir, {
      uses,
      hashes,
      hashesFrom: hashes ? table.kitVersion : null,
      write: !args.check,
      // The vendored example is sealed by the kit's own release manifest, not one of its own.
      release: !kitPackageIds(REPO_ROOT).some(pid => path.resolve(dir) === abs(`packages/${pid}`)),
    })
  } catch (err) {
    stop(1, `error: ${err instanceof Error ? err.message : String(err)}`)
  }
  const near = path.relative(process.cwd(), dir)
  const where = near === '' ? '.' : near.startsWith('..') ? dir : near
  if (args.check) {
    if (result.changed.length === 0) {
      out(
        `✔ ${where}: ${result.release ? 'plugin.json and release.json are' : 'plugin.json is'} current`
      )
      return 0
    }
    warn(
      `error: ${where}: ${result.changed.join(' and ')} would change — run \`pnpm plugin export ${where}\` and commit`
    )
    return 1
  }
  const synced = syncSurfaceVersion(dir, result.pluginJson)
  out(
    result.changed.length === 0
      ? `✔ ${where}: nothing to change`
      : `✔ ${where}: ${result.changed.join(' and ')} written (${Object.keys(uses).length} kit entries used${hashes ? `, ${Object.keys(hashes).length} hashes` : ''})`,
    ...synced.map(
      f => `✔ ${path.basename(f)}: ${result.pluginJson.id} recorded at ${result.pluginJson.version}`
    )
  )
  return 0
}

/**
 * A package installed in this checkout: each record of it takes the package's version
 * (`surfaceVersionEdits`), the sidecar unformatted as `--local` writes it. The files written.
 */
function syncSurfaceVersion(dir, pluginJson) {
  const anchor = path.relative(REPO_ROOT, path.join(dir, 'plugin.json')).split(path.sep).join('/')
  if (anchor.startsWith('..')) return []
  const { sidecarPath, manifestPath } = readManifest(REPO_ROOT)
  const edits = surfaceVersionEdits({
    anchor,
    version: pluginJson?.version,
    files: [sidecarPath, manifestPath].filter(Boolean),
  })
  for (const e of edits) writeManifestFile(e.file, e.raw, { format: e.file !== sidecarPath })
  return edits.map(e => e.file)
}

/** `plugin check` for one installed plugin package: findings through `add`, as the tree checks report. */
function checkPackagePlugin(s, anchor, add, host) {
  const id = s.id
  for (const f of packageFindings(REPO_ROOT, id, { appOwned: Boolean(s.appOwned) })) {
    add(f.severity, f.key, { file: f.file, problem: f.problem, fix: f.fix })
  }
  for (const problem of unsupportedManifestProblems(anchor)) {
    add('fail', `${id}:manifest`, { file: s.anchor, problem, fix: 'that is a bug in the plugin' })
  }
  for (const p of pluginSecretProblems(anchor, {
    allowedSecretNames: readAllowedSecretNames(REPO_ROOT),
  })) {
    add('fail', `${id}:manifest:vars`, { file: s.anchor, problem: p.problem, fix: p.fix })
  }
  let packageJson = {}
  try {
    packageJson = JSON.parse(readFileSync(abs(`${packageDirOf(id)}/package.json`), 'utf8'))
  } catch {}
  const view = packageBarrelView(anchor, packageJson)
  for (const kind of packageBarrelKinds(view)) {
    const text = readFileSync(abs(BARRELS[kind].file), 'utf8')
    if (!hasBarrelLine(text, kind, id, view)) {
      add('fail', `${id}:barrel:${kind}`, {
        file: BARRELS[kind].file,
        problem: `does not wire '${id}'`,
        fix: `add: ${barrelLines(kind, id, view).join(' / ')}`,
      })
    }
  }
  for (const problem of checkRequirements({
    requires: anchor.requires,
    minKit: floorOf(anchor),
    kitVersion: host.kitVersion,
    presentSurfaces: host.presentSurfaces,
    installedPlugins: host.plugins.map(p => ({ id: p.id, version: p.source?.version ?? null })),
  })) {
    add('fail', `${id}:requires`, {
      file: s.anchor,
      problem,
      fix: 'install what it needs, or an earlier release of it',
    })
  }
  const { table } = apiTable()
  // What the package's code imports, declared or not, compared by name at least.
  const actual = withActualUses(anchor, abs(packageDirOf(id)), id)
  if (actual.undeclared.length > 0)
    add('warn', `${id}:uses-undeclared`, {
      file: s.anchor,
      problem: undeclaredLine(id, actual.undeclared),
      fix: 'the plugin’s next release re-exports its manifest',
    })
  if (table) {
    const r = compareWithApiTable(
      { uses: actual.pj.uses, hashes: recordsHashes(anchor) ? anchor.hashes : null },
      table
    )
    for (const f of r.removed) {
      add('fail', `${id}:api:${f.entry}#${f.symbol}`, {
        file: s.anchor,
        problem: `uses ${f.entry} :: ${f.symbol}, which this kit does not have`,
        fix: `upgrade the plugin to a release built for this kit, or remove it`,
      })
    }
    for (const f of r.changed) {
      add('warn', `${id}:api:${f.entry}#${f.symbol}`, {
        file: s.anchor,
        problem: `uses ${f.entry} :: ${f.symbol}, whose signature changed since the plugin's release`,
        fix: 'read the kit release notes; the gate proves whether it still compiles',
      })
    }
    for (const f of r.warnings.filter(w => w.kind === 'outside-api')) {
      add('warn', `${id}:api-outside:${f.entry}`, {
        file: s.anchor,
        problem: describeApiFinding(f, table, { id }),
        fix: 'the plugin should reach the kit through its declared packages (kit-sdk, kit-contracts, kit-testkit, kit-cli)',
      })
    }
  }
}

/** True when the package plugin's sources hold a `plugin.json`-shaped plugin at `rel`. */
const isPackageAt = source => isPackageSource(rel => source.has(rel))

const COMMANDS = {
  add: cmdAdd,
  upgrade: cmdUpgrade,
  remove: cmdRemove,
  list: cmdList,
  check: cmdCheck,
  export: cmdExport,
}

function main(argv) {
  if (argv[0] === 'convert') return runSibling('plugin-convert.mjs', argv.slice(1))
  const args = parseArgs(argv)
  if (args.help) {
    out(USAGE)
    return 0
  }
  if (args.error) {
    warn(`error: ${args.error}`, '', USAGE)
    return 2
  }
  const command = COMMANDS[args.command]
  if (!command) {
    warn(`error: unknown command '${args.command}'`, '', USAGE)
    return 2
  }
  if (args.rehearse && args.command !== 'upgrade') {
    warn('error: --rehearse is an option of upgrade only (a rehearsal)', '', USAGE)
    return 2
  }
  if (args.source && args.command !== 'check') {
    warn('error: --source is an option of check only', '', USAGE)
    return 2
  }
  // Two commands writing one checkout at once are refused; a plan writes nothing and takes none.
  if (['add', 'upgrade', 'remove'].includes(args.command) && (args.apply || args.continue)) {
    try {
      takeTreeLock(REPO_ROOT, `pnpm plugin ${argv.join(' ')}`, { say: line => warn(line) })
    } catch (err) {
      if (!(err instanceof TreeLockBusy)) throw err
      warn(err.message)
      return 1
    }
  }
  return command(args, loadHost())
}

/** Another command of this folder, run as its own process: its exit is this one's. */
function runSibling(file, argv) {
  const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), file)
  return spawnSync(process.execPath, [bin, ...argv], { stdio: 'inherit' }).status ?? 1
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  if (err instanceof Stop) {
    warn(...err.lines)
    process.exitCode = err.code
  } else {
    warn(`error: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = err?.exitCode ?? 1
  }
}
