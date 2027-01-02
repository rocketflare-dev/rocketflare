#!/usr/bin/env node
/**
 * Install, upgrade, remove and audit plugins (D31, `docs/CONCEPTS.md` §16).
 *
 *   node packages/kit-tools/bin/plugin.mjs add <id|repo|path>[@ref] [--subdir <dir>] [--apply] [--no-checks]
 *   node packages/kit-tools/bin/plugin.mjs finish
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
 * Exit 0 ok · 1 error · 2 usage · 3 unreachable with no cached mirror · 5 no plugin package at
 * the source · 6 a requirement is unmet ·
 * 7 the target path already exists. Zero dependencies, Node ≥ 24.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runBiome as runBiomeIn } from '../src/gate/biome-run.mjs'
import { pluginSourceDirs } from '../src/plugins/convert/places.mjs'
import { integrationFindings, pluginModules } from '../src/plugins/integration-rules.mjs'
import {
  deprecatedKitNames,
  deprecatedLine,
  LEDGER_DIR,
  missingKitNames,
  missingLine,
  readKitNames,
} from '../src/plugins/internal/kit-names.mjs'
import {
  appOwnedTreeReason,
  awaitsReprovision,
  BARRELS,
  barrelLines,
  CATALOGUE_FILE,
  CLAUDE_SETTINGS_FILE,
  catalogueDeprecations,
  catalogueEntries,
  catalogueJson,
  catalogueReads,
  checkRequirements,
  currentPlugins,
  declaredToolEgress,
  declaredTools,
  declaresToolBuilder,
  egressProblems,
  eventClashes,
  eventNameProblem,
  governanceProblems,
  hasBarrelLine,
  isVendored,
  jobPayloadProblems,
  jsonKeyLine,
  kitRangeAdmits,
  kitRangeOf,
  licenceTerms,
  missingWorkerFirstPatterns,
  PLUGIN_CATALOGUES,
  PLUGIN_JSON_OUTPUT_FORMAT,
  PLUGIN_MANIFEST_FILE,
  parsePluginRequirement,
  pluginIdProblem,
  pluginSecretProblems,
  renderCatalogue,
  renderDiagnostic,
  renderList,
  repoDisplayName,
  routeClaimProblems,
  splitRef,
  stringConstants,
  tableClashes,
  toolEgressOutcome,
  toolProblems,
  undeclaredManifestEvents,
  uploadBodyProblems,
} from '../src/plugins/internal/plugin-lib.mjs'
import { moduleImports, usesOfSources } from '../src/plugins/internal/surface.mjs'
import { readUnits, unitFindings } from '../src/plugins/internal/units.mjs'
import {
  applyPackagePlan,
  awaitsFinish,
  copyPackageRelease,
  exitOf,
  exportCommand,
  exportPackage,
  FINISH_COMMAND,
  fetchPackageRelease,
  finishCommands,
  installedPackage,
  isPackageSource,
  isPackageSurface,
  outsideKitEntries,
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
  surfaceVersionEdits,
  undeclaredUsesLine,
  unsupportedManifestProblems,
  writeDiffs,
} from '../src/plugins/package/plugin-package.mjs'
import { pluginDevProblems, pluginDevWarnings } from '../src/plugins/plugin-dev.mjs'
import { ownSourceDirs, shapeExceptionsOf, shapeProblems } from '../src/plugins/plugin-shape.mjs'
import { mountClaims } from '../src/plugins/plugin-sort.mjs'
import { readAllowedSecretNames } from '../src/provision/app-secrets.mjs'
import {
  checkoutRemote,
  dirtyTree,
  ensureMirror,
  makeGit,
  mirrorDirFor,
  newestReleases,
  PLUGIN_MIRROR_ROOT,
  parseReleaseTag,
  pluginReleaseTag,
} from '../src/repository/git-lib.mjs'
import {
  hostKitVersion,
  pluginSurfaces,
  readManifest,
} from '../src/repository/internal/manifest.mjs'
import { checkSeverity } from '../src/repository/kit-repository.mjs'
import { deriveNames } from '../src/setup/internal/rename-lib.mjs'
import { kitPackageIds } from '../src/upgrade/release-manifest.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'
import { biomeFormatter } from '../src/upgrade/upgrade-plan.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

// ---------------------------------------------------------------- the plugin against this kit

/**
 * A plugin manifest against this kit, as `add` and `upgrade` report it BEFORE any write:
 * `{ warn: [line], note: [line] }`. Nothing here refuses (decision 11 of the 1.0
 * plan): a kit outside the plugin's `kit` range, or a name it imports that this kit's public API
 * lacks, is a report item, and the gate's typecheck is the proof either way.
 */
function kitFit(m, host) {
  const verdict = { warn: [], note: [] }
  const range = kitRangeOf(m)
  const { kitVersion } = host
  if (range === null) {
    verdict.note.push(
      `kit: ${m.id} declares no "kit" range, so no kit version is checked against it`
    )
  } else if (kitVersion && !kitRangeAdmits(range, kitVersion)) {
    verdict.warn.push(
      `kit ${kitVersion} is outside ${m.id}'s range ${range}: the gate's typecheck says whether it still builds`
    )
  }
  const kit = readKitNames(REPO_ROOT)
  if (!kit) {
    verdict.note.push(
      `api: this kit has no ledger (${LEDGER_DIR}/), so ${m.id}'s imports are not checked by name`
    )
    return verdict
  }
  for (const f of missingKitNames(m.uses, kit)) verdict.warn.push(`api: ${m.id} ${missingLine(f)}`)
  for (const d of deprecatedKitNames(m.uses, kit))
    verdict.warn.push(`api: ${m.id} ${deprecatedLine(d)}`)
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
    --apply               actually install it: copy, write the barrel lines, add dependencies
                          and record the surface
    --no-fetch            use the cached mirror as-is (offline)
    --allow-dirty         install onto a tree with uncommitted changes
    --no-checks           only copy: everything add refuses is still refused, then the files, barrel
                          lines, dependencies and record are written, and nothing is installed,
                          generated or audited. For several plugins: add each so, then run finish

                          A plugin is a PACKAGE (plugin.json beside package.json): fetched, checked
                          against its own release.json and installed at packages/plugin-<id>/, its
                          scaffold laid into the app in the app's names; every write is planned
                          first. \`add packages/plugin-<id>\` wires the app's own package (nothing to
                          fetch or verify)

  finish                  after add --no-checks: pnpm install, then the files generated from the
                          tree (test folders, toml declarations, unit doors, the plugin API doc,
                          types), once for every installed plugin. It audits nothing: \`pnpm plugin
                          check\` and \`pnpm gate\` do. Run again, it changes nothing

  upgrade <id>            port the plugin's own later releases in, exactly as \`pnpm kit:upgrade\`,
                          and move the host's dependencies to what the new release declares
    --to <ref> / --apply / --no-fetch / --allow-dirty

                          A plugin package: each package file merged with the app's edits (a
                          text conflict written with its markers, to resolve), the scaffold by the
                          kit's rule (untouched → replaced, changed → left with the diff,
                          deleted → stays deleted, new → added)

  remove <id>             uninstall: delete its directories, its barrel lines and its surface.
                          A plugin package: its package, its scaffold files still as born, barrel
                          lines, dependency and surface; refused while the plugin's
                          folders hold files you changed or added, or when it is the app's own,
                          unless --force-app-owned
    --apply / --allow-dirty
    --archive             first write a --custom migration copying its tables into schema 'archive'
    --force-app-owned     with --apply, also delete files under the plugin's appOwned paths that
                          you changed or added; without it such a removal stops

  list                    the installed plugins, one line each, with how each fits this kit (the
                          names it uses against the kit's ledger, and its "kit" range)
    --available           instead, every plugin the published repositories hold at their newest
                          tag (id, version, installed here or not, description) — read live,
                          never cached; exit 3 when they cannot be reached. A commercial
                          repository is listed only when your git credentials can read it
  check [<id>]            audit every installed plugin; one line per failure, exit 1 on any.
                          With an id: the findings and the exit code are that plugin's, its
                          collisions with others and the host's own; every plugin is still read,
                          but only this one is typechecked, and the last line counts the other
                          plugins with findings.
                          add --apply and upgrade --apply run it last, over the whole tree
    --no-typecheck        skip each plugin package's own typecheck (its package.json \`typecheck\`
                          script), which check otherwise runs after comparing its imports by name

  export <dir> [--check]  a plugin package folder: write plugin.json \`uses\` (the kit names its
                          code imports) and its release.json (no release note under docs/upgrades/
                          is listed); a \`minKit\` floor becomes the range \`kit\` and recorded
                          \`hashes\` are dropped. Installed here, the surface record takes the
                          package's version. --check writes nothing and exits 1 when either file
                          is stale
  export <id> --in-place  the same, for the package of a plugin installed here (authored or
                          vendored)

  convert <id>            turn an installed tree plugin into packages/plugin-<id>/ and its scaffold
                          (bin/plugin-convert.mjs; convert --help)

  --json                  on add, upgrade, remove, check and list --available: the same facts as DATA rather than prose.
                          Every step carries its kind — agent (a command plus the assertion that
                          proves it) or human (a decision the tooling stops for) — so a human step
                          is a field rather than a sentence somebody has to notice.

  -h, --help

Exit 0 ok · 1 error · 2 usage · 3 unreachable with no cached mirror ·
5 no plugin package at the source (a ${PLUGIN_MANIFEST_FILE} plugin is the shape before 1.0) ·
6 a requirement is unmet · 7 the target path exists ·
8 applied, but the plugin fails \`plugin check <id>\` (another plugin's failures are reported, not this exit).`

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
    checks: true,
    typecheck: true,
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
    else if (a === '--no-checks') args.checks = false
    else if (a === '--no-typecheck') args.typecheck = false
    else if (a.startsWith('-')) return { error: `unknown option '${a}'` }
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
    label: isKit ? 'the kit itself' : `${manifest.app.display} (${manifest.app.slug})`,
    kitRepo: manifest.kit.repo,
    plugins: pluginSurfaces(manifest),
    sidecarIds: (sidecar?.surfaces ?? []).map(s => s.id),
    presentSurfaces: manifest.surfaces.filter(s => existsSync(abs(s.anchor))).map(s => s.id),
  }
}

const wranglerTomls = () =>
  ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'].filter(f => existsSync(abs(f)))

const readClaudeSettings = () =>
  existsSync(abs(CLAUDE_SETTINGS_FILE)) ? readFileSync(abs(CLAUDE_SETTINGS_FILE), 'utf8') : null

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
  const local = existsSync(target)
  const repo = local ? path.resolve(target) : target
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
    // The add reads the release through this same mirror, so it names the repository as cloned.
    origin: repo,
    // What `.rocketflare.json` records when the manifest names no `repo`: for a local checkout its
    // `origin`, else the absolute path the mirror was cloned from, never the path as typed.
    remote: local ? checkoutRemote(target) : target,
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
  stop(
    5,
    `error: no plugin package at ${source.origin}${source.subdir ? `/${source.subdir}` : ''}` +
      `${source.ref ? ` (${source.ref})` : ''}.`,
    'A plugin is a package: a plugin.json beside a package.json (docs/CONCEPTS.md §16). A plugin',
    'copied into the app tree (a rocketflare-plugin.json) is the shape before 1.0: an app that holds',
    'one converts it with `pnpm plugin convert <id>` (a plan; --apply writes it).'
  )
}

/**
 * The egress value check's outcome: `apps/web/scripts/tool-egress.ts` calls every unit's
 * `tools(ctx)` with a stub context under tsx and prints one JSON document. `{ report, reason }`:
 * `report` null when it cannot run here (no script, no tsx, a crash), with `reason` why — the
 * caller then reads every plugin statically and prints the reason.
 */
function readToolEgressReport() {
  if (!existsSync(abs('apps/web/scripts/tool-egress.ts'))) return toolEgressOutcome(null)
  return toolEgressOutcome(
    spawnSync('pnpm', ['--dir', 'apps/web', 'exec', 'tsx', 'scripts/tool-egress.ts'], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    })
  )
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
  if (!isPackageSurface(surface)) refuseTreeSurface(id, 'upgrade')
  return cmdUpgradePackage(args, host, surface)
}

// ---------------------------------------------------------------- remove

function cmdRemove(args, host) {
  const id = args.positional[0]
  if (!id) stop(2, 'error: remove needs a plugin id', '', USAGE)
  const surface = findSurface(host, id)
  if (!isPackageSurface(surface)) refuseTreeSurface(id, 'remove')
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

/** A plugin recorded in the old shape (copied into the tree): the one thing to do is convert it. */
function refuseTreeSurface(id, verb) {
  stop(
    5,
    `error: '${id}' is a plugin copied into this app's tree, not a plugin package: \`plugin ${verb}\` works on packages only.`,
    'A plugin is a package: a plugin.json beside a package.json (docs/CONCEPTS.md §16). A plugin',
    'copied into the app tree (a rocketflare-plugin.json) is the shape before 1.0: an app that holds',
    'one converts it with `pnpm plugin convert <id>` (a plan; --apply writes it).'
  )
}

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
 * One word or two for `list`: how an installed plugin fits this kit, from its anchor manifest:
 * `api fits` (every name it imports is public here), `N missing`, or `api unchecked` (no ledger).
 */
function apiFit(surface) {
  let anchor = null
  try {
    anchor = JSON.parse(readFileSync(abs(surface.anchor), 'utf8'))
  } catch {
    return 'no manifest'
  }
  const kit = readKitNames(REPO_ROOT)
  if (!kit) return 'api unchecked'
  const missing = missingKitNames(anchor.uses, kit)
  return missing.length === 0 ? 'api fits' : `api: ${missing.length} missing`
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
  // Retired and deprecated are facts of today, so they come from the default branch, not a tag.
  const released = [...plugins.values()].sort((a, b) => a.id.localeCompare(b.id))
  const now = m.resolves('HEAD') ? readAt('HEAD') : null
  const sorted = now
    ? currentPlugins(released, {
        current: catalogueEntries(now.files, now.read).map(p => p.id),
        deprecations: catalogueDeprecations(now.read(CATALOGUE_FILE)),
      })
    : { plugins: released, retired: [] }
  return {
    repo: source.repo,
    tag,
    commercial: Boolean(source.commercial),
    licence: source.commercial
      ? licenceTerms(base.files, base.read, { repo: source.repo, ref: tag })
      : null,
    ...sorted,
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
 * one failing is read as "not licensed" and skipped; an id in neither is not published. A retired
 * plugin needs its version typed; a deprecated one warns.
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
    const retired = c.retired.find(p => p.id === id)
    if (retired && !ref) {
      stop(
        1,
        `error: '${id}' is retired: ${retired.deprecated ?? 'its repository no longer holds it.'}`,
        `An app that still needs its last release names it: pnpm plugin add ${id}@${retired.version}`
      )
    }
    const entry = c.plugins.find(p => p.id === id) ?? retired
    if (!entry) continue
    if (entry.deprecated) warn(`warning: '${id}' is deprecated: ${entry.deprecated}`)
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
 * `list --available`: every plugin the published repositories hold now, at its newest release. The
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
function cmdCheck(args, host) {
  const findings = []
  // `check <id>`: every plugin is still read (a collision needs them all), but the findings shown
  // and the exit code are the named plugin's, its collisions with others, and the host's own.
  const only = args.positional[0] ?? null
  if (only) findSurface(host, only)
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
  // The host's Claude Code settings: one it cannot parse loses every hook, the plugins' included.
  const settingsText = readClaudeSettings()
  try {
    if (settingsText !== null) JSON.parse(settingsText)
  } catch (err) {
    add('fail', 'claude-settings', {
      file: CLAUDE_SETTINGS_FILE,
      problem: `is not valid JSON (${err instanceof Error ? err.message : String(err)})`,
      fix: 'fix the syntax — Claude Code ignores a settings file it cannot parse, hooks included',
    })
  }
  for (const s of host.plugins) {
    const id = s.id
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

    // A plugin package is held to the package rules, its release manifest and its barrel lines. A plugin
    // copied into the tree (the shape before 1.0) is converted, not checked.
    if (!isPackageSurface(s)) {
      add('fail', `${id}:tree`, {
        file: s.anchor,
        problem: 'is a plugin copied into the app tree, the shape before 1.0',
        fix: `convert it to a plugin package: \`pnpm plugin convert ${id}\` (a plan; --apply writes it)`,
      })
      continue
    }
    checkPackagePlugin(s, anchor, add, host, {
      typecheck: args.typecheck && (!only || id === only),
    })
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
      const integration = /\/integrations\//.test(file) || /\bdefineIntegration\s*\(/.test(text)
      if (tools.length > 0)
        toolDeclarations.push({ pluginId: manifest.id, file, tools, integration })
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
    const { report, reason } = readToolEgressReport()
    if (!report) {
      notes.push(
        `the egress value check could not run (\`pnpm --dir apps/web exec tsx scripts/tool-egress.ts\`: ${reason}), so every plugin's tools were read statically`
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
    // **Job payloads carry ids** (#389), read from the same run's values: a plugin job whose
    // payload could hold content is a warning in this release. Without the values it is not checked (the note above).
    for (const p of jobPayloadProblems(report, anchors)) {
      add(p.severity, p.id, { file: p.file, problem: p.problem, fix: p.fix })
    }
    // **A plugin that connects a service**: whose code keeps the credential, which tools start with
    // nobody asked, and what the screens have to show. Without the values only the source is read.
    for (const entry of anchors) checkIntegrations(entry, report, add, notes)
  }
  // **Two plugins declaring one table name.** The prefix convention is what keeps them apart and
  // nothing enforces it, because nothing derives a table name from an id — so the collision is the
  // checkable half, and it is checked here, where every manifest is in hand. Nothing else sees it:
  // TS2308 catches a duplicated EXPORT name, not a duplicated `pgTable('orders')`, and past that
  // point drizzle-kit keeps one of the two (its next migration drops the other's table) and
  // `plugin remove` drops the other's table too.
  //
  // That is the MANIFEST's list. The tables themselves are the `pgTable` calls, which the unit
  // findings below compare across every plugin, domain and the kit: a clash found there already is
  // not said twice.
  const units = readUnits(REPO_ROOT, { manifest: host.manifest })
  const unitResults = unitFindings(REPO_ROOT, { manifest: host.manifest, units })
  const sourceClash = new Set(unitResults.filter(f => f.table).map(f => `${f.unit}\0${f.table}`))
  for (const clash of tableClashes(anchors.map(a => a.manifest))) {
    const entry = anchors.find(a => a.manifest.id === clash.id)
    if (!entry || sourceClash.has(`${clash.id}\0${clash.table}`)) continue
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
  // table namespaces and the import walk, the same findings `packages/kit-testkit/checks/config/units.test.ts` fails on.
  // A `warn` (another unit's table used directly) never changes the exit code.
  for (const f of unitResults) {
    add(f.severity, `${f.unit}:unit-${f.kind}:${f.file}:${f.line ?? 0}`, {
      others: f.others,
      file: f.file,
      line: f.line,
      problem: f.problem,
      fix: f.fix,
    })
  }
  // **Routes.** Every plugin's `apiPrefixes` (its manifest) and the `mounts` / `publicMounts` its
  // code declares, against its own namespace, the kit's prefixes and every other plugin's
  // (`routeClaimProblems` says why each matters). Read from source like the rest of this audit;
  // the runtime refuses only the reserved paths (`assertNoReservedPluginPaths`).
  const routeClaims = []
  for (const { surface, source, manifest } of anchors) {
    const unit = units.find(u => u.kind === 'plugin' && u.id === manifest.id)
    // The package's `scaffold/` is the pristine copy the app's scaffold was made from; the app's
    // copy is what runs.
    const sources = (unit?.files ?? [])
      .filter(
        f => /\.[cm]?[jt]sx?$/.test(f) && !f.startsWith(`packages/plugin-${manifest.id}/scaffold/`)
      )
      .map(f => ({ file: f, text: readFileSync(abs(f), 'utf8') }))
    const mounts = mountClaims(sources)
    for (const m of mounts.filter(x => x.prefix === null)) {
      notes.push(
        `${manifest.id}: a ${m.key} entry at ${m.file}:${m.line} is not a literal path or a constant this check can follow, so its namespace was not checked`
      )
    }
    const line = jsonKeyLine(source, 'apiPrefixes')
    routeClaims.push({
      id: manifest.id,
      apiPrefixes: (Array.isArray(manifest.apiPrefixes) ? manifest.apiPrefixes : [])
        .filter(p => typeof p === 'string')
        .map(p => ({ path: p, file: surface.anchor, line })),
      mounts,
    })
  }
  for (const p of routeClaimProblems(routeClaims)) {
    add('fail', `${p.id}:${p.kind}:${p.path}`, {
      others: p.others,
      file: p.file,
      line: p.line,
      problem: p.problem,
      fix: p.fix,
    })
  }
  // **Events (D42).** A name two plugins declare needs every manifest in hand; the name rule and a
  // name the manifest lists that the shared entry never declares are checked per plugin, below.
  // The manifest is the only part `check` can read without evaluating TypeScript, so it must not
  // drift from the code.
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
    // The name rule: the runtime refuses a mis-prefixed name at load, and a `kit.` one would be
    // delivered to every subscriber of the kit's own event of that name.
    for (const name of events) {
      const problem = eventNameProblem(manifest.id, name)
      if (!problem) continue
      add('fail', `${manifest.id}:event-name:${name}`, {
        file: surface.anchor,
        line: jsonKeyLine(source, 'events'),
        problem: `declares the event ${problem}`,
        fix: `name it '${manifest.id}.<name>' in "events" and in the shared entry — never 'kit.'`,
      })
    }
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
  // The named plugin's own typecheck ran; the others' are the full check's, and the gate's.
  const notTypechecked =
    only && args.typecheck ? host.plugins.map(p => p.id).filter(id => id !== only) : []
  const scopeLine = only
    ? `  (scoped to ${only}; every plugin was read for collisions. ${
        otherPlugins.length === 0
          ? 'No other plugin has findings'
          : `Not shown: ${count(elsewhere.filter(f => f.severity === 'fail').length, 'failure')} and ${count(elsewhere.filter(f => f.severity === 'warn').length, 'warning')} of ${count(otherPlugins.length, 'other unit')} (${otherPlugins.join(', ')}); \`pnpm plugin check\` shows them`
      }${
        notTypechecked.length === 0
          ? ''
          : `. Not typechecked: ${notTypechecked.join(', ')}; \`pnpm typecheck\` covers every plugin`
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
            kit: kitRangeOf(s),
          })),
          failures,
          warnings,
          notes: shownNotes,
          ...(only
            ? {
                scope: {
                  plugin: only,
                  notTypechecked,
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
      out(
        `  (${vendored.join(', ')} vendored — shipped inside the kit, so its kit range is not checked)`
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
  const [id, _dir] = args.positional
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
  if (!id)
    stop(
      2,
      'error: export needs a plugin package folder, or an installed package plugin id',
      '',
      USAGE
    )
  const surface = findSurface(host, id)
  if (!isPackageSurface(surface)) refuseTreeSurface(id, 'export')
  return cmdExportPackage(abs(packageDirOf(id)), args)
}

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

const commandLines = commands =>
  commands.map(c => [c.cmd === process.execPath ? 'node' : c.cmd, ...c.args].join(' '))

/**
 * `{ plan, work }` printed (or as JSON), and applied when `--apply`. The exit code. Under
 * `--no-checks` only the plan's writes are made; `plugin finish` runs the commands for them all.
 */
function runPackagePlan(args, host, plan, { work, source }) {
  const copyOnly = !args.checks
  if (args.json) {
    const { writes, diffs, ...rest } = plan
    out(
      JSON.stringify(
        {
          format: PLUGIN_JSON_OUTPUT_FORMAT,
          ...rest,
          writes: writes.map(w => ({ path: w.path, kind: w.kind, section: w.section })),
          diffs: diffs.map(d => d.path),
          commands:
            copyOnly && plan.commands.length > 0 ? [FINISH_COMMAND] : commandLines(plan.commands),
        },
        null,
        2
      )
    )
  } else out(...renderPackagePlan(plan, { label: host.label, source, copyOnly }))
  if (plan.status === 'refused') {
    if (work && plan.diffs.length > 0) writeDiffs(work, plan)
    return exitOf(plan)
  }
  if (!args.apply) {
    if (!args.json) out('', 'Plan only: nothing written. Re-run with --apply to carry it out.')
    return 0
  }
  const { exitCode, deferred } = applyPackagePlan({
    root: REPO_ROOT,
    plan: copyOnly ? { ...plan, commands: [] } : plan,
    run: runCommand,
    log: args.json ? () => {} : out,
    warn,
    allowDirty: args.allowDirty,
    work,
  })
  if (exitCode !== 0) return exitCode
  if (copyOnly) {
    if (!args.json)
      out(
        '',
        `${plan.id} is copied in, not installed. Add the other plugins the same way (with --allow-dirty), then run \`${FINISH_COMMAND}\` once.`
      )
    return 0
  }
  // The check parses the sources too: it was named among what to run once the markers are gone.
  if (deferred.length > 0) return 0
  return auditAfterApply(args, plan.id)
}

/**
 * `plugin finish`: what every `add --no-checks` left out, once over the whole tree. Stops at the
 * first command that fails; each is safe to run again.
 */
function cmdFinish(args, host) {
  if (args.positional.length > 0)
    stop(2, 'error: finish takes no plugin: it finishes every one', '', USAGE)
  const ids = host.plugins.filter(isPackageSurface).map(p => p.id)
  if (ids.length === 0) {
    out('No plugins installed: nothing to finish.')
    return 0
  }
  const commands = finishCommands(REPO_ROOT, ids)
  const lines = commandLines(commands)
  for (const [i, c] of commands.entries()) {
    out(`▸ ${lines[i]}`)
    const r = runCommand(c.cmd, c.args)
    if (r.status === 0) continue
    warn(
      `plugin finish: \`${lines[i]}\` failed (exit ${r.status}). Fix what it names, then run \`${FINISH_COMMAND}\` again.`
    )
    return 1
  }
  out(
    '',
    `✔ ${ids.length} plugin(s) installed: ${ids.join(', ')}`,
    'Next: `pnpm db:generate --name <name>` for their tables (one migration holds them all), then',
    '`pnpm plugin check --no-typecheck` and `pnpm gate`, which typechecks every plugin.'
  )
  return 0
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

/** `plugin add` for a source that is a plugin package. */
function cmdAddPackage(args, host, source) {
  const pluginJson = JSON.parse(source.read(PACKAGE_PLUGIN_MANIFEST).toString('utf8'))
  const id = pluginJson.id
  const idProblem = pluginIdProblem(id)
  if (idProblem) stop(1, `error: ${PACKAGE_PLUGIN_MANIFEST}: ${idProblem}`)
  if (args.local)
    stop(
      2,
      'error: --local is for a plugin copied into the app; a plugin package is recorded in .rocketflare.json'
    )
  const at = path.resolve(source.origin, source.subdir ?? '')
  // The app's own package: never released (no release.json), or installed and recorded as the
  // app's (`plugin export` writes a release.json for it too) — `plugin add` then re-wires it (F58).
  const recordedOwn = host.plugins.some(s => s.id === id && s.appOwned === true)
  const appOwned =
    source.kind === 'local' &&
    at === abs(packageDirOf(id)) &&
    (!existsSync(path.join(at, 'release.json')) || recordedOwn)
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
  // What it needs of this app, then its fit with this kit: both before a byte is written.
  const pj = got.release.pluginJson ?? pluginJson
  const requirements = checkRequirements({
    requires: pj.requires,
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
  const api = appOwned || !got.release.manifest ? null : kitFit(actual.pj, host)
  if (api && actual.undeclared.length > 0) api.warn.push(undeclaredUsesLine(id, actual.undeclared))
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
    ownIds: host.plugins.filter(p => p.appOwned || appOwnedReason(host, p)).map(p => p.id),
  })
  return runPackagePlan(args, host, plan, {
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
  // The release installed here, fetched again: the base an edited file is merged from (and the
  // one a patch maps across from).
  const base =
    surface.source?.commit && !local
      ? packageReleaseAt({ repo, subdir, ref: surface.source.commit, id, args }).release
      : null
  const actual = target.release.manifest
    ? withActualUses(
        target.release.pluginJson ?? {},
        path.join(target.release.dir, packageDirOf(id)),
        id
      )
    : null
  const api = target.release.manifest ? kitFit(actual.pj, host) : null
  if (api && actual.undeclared.length > 0) api.warn.push(undeclaredUsesLine(id, actual.undeclared))
  const work = target.work ?? pluginWorkDir(REPO_ROOT, id, 'refused')
  const plan = planPackageUpgrade({
    root: REPO_ROOT,
    id,
    installed,
    target: target.release,
    base,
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
  return runPackagePlan(args, host, plan, {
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
    names: host.names,
    format: packageFormatter(work),
    force: args.forceAppOwned,
    kitManifest: rawKitManifest(host),
    recordsFile: path.relative(REPO_ROOT, host.manifestPath),
    // A surface recorded `--local` (or converted from one) lives in the sidecar: it goes too.
    sidecar: host.sidecarPath ? path.relative(REPO_ROOT, host.sidecarPath) : null,
    installedIds: host.plugins.map(p => p.id),
  })
  return runPackagePlan(args, host, plan, { work, source: null })
}

/**
 * `plugin export <dir>` for a plugin package: `plugin.json` gets `uses` (every kit package entry
 * its code imports), a `minKit` floor carried over as the range `kit`; `release.json` is built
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
  let result
  try {
    result = exportPackage(dir, {
      uses,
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
      `error: ${where}: ${result.changed.join(' and ')} would change — run \`${exportCommand(REPO_ROOT, dir)}\` and commit`
    )
    return 1
  }
  const synced = syncSurfaceVersion(dir, result.pluginJson)
  out(
    result.changed.length === 0
      ? `✔ ${where}: nothing to change`
      : `✔ ${where}: ${result.changed.join(' and ')} written (${Object.keys(uses).length} kit entries used)`,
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

/**
 * The entries a package plugin's `uses` names that are not the kit's plugin entries: the app's own
 * modules (`@/…`), the app's private contracts (`@rocketflare/shared/…`) and the test kit's old
 * alias (`@testkit/…`), none of which a package can rely on in another app.
 */
/**
 * The `role-name` rule (`../src/plugins/plugin-shape.mjs`) over a plugin package's own code (its
 * `src/`, tests excluded) and the scaffold it laid into this app: a role compared or listed by
 * name, which an app's added role never matches. Warnings; a `shapeExceptions` entry turns its
 * file's into a note.
 */
function roleNameFindings(id, surface) {
  const exceptions = shapeExceptionsOf(manifestOf(surface))
  return shapeProblems(id, ownSources(id, surface))
    .filter(p => p.rule === 'role-name')
    .filter(p => !exceptions.some(e => e.rule === p.rule && e.file === p.file))
    .map(p => ({
      key: `${id}:shape:role-name:${p.file}`,
      file: p.file,
      line: p.line,
      problem: p.problem,
      fix: p.fix,
    }))
}

/** A plugin's manifest as the app holds it, `{}` where it does not parse (reported elsewhere). */
function manifestOf(surface) {
  try {
    return JSON.parse(readFileSync(abs(surface.anchor), 'utf8'))
  } catch {
    return {}
  }
}

/** The package's `src/` and the scaffold it laid into this app, tests excluded: `{ file, text }`. */
function ownSources(id, surface) {
  const dirs = ownSourceDirs(packageDirOf(id), surface.paths)
  const files = [
    ...new Set(
      dirs
        .filter(d => existsSync(abs(d)) && statSync(abs(d)).isDirectory())
        .flatMap(d => walk(abs(d)).map(f => `${d}/${f}`))
    ),
  ].filter(f => /\.[cm]?[jt]sx?$/.test(f) && !/(^|\/)tests?\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(f))
  return files.map(file => ({ file, text: readFileSync(abs(file), 'utf8') }))
}

/** The integration rules (`../src/plugins/integration-rules.mjs`) over one plugin and its values. */
function checkIntegrations({ surface, manifest }, report, add, notes) {
  const { id } = surface
  const packageDir = packageDirOf(id)
  let packageJson = {}
  try {
    packageJson = JSON.parse(readFileSync(abs(`${packageDir}/package.json`), 'utf8'))
  } catch {}
  const { findings, notes: said } = integrationFindings({
    id,
    manifest,
    modules: pluginModules(ownSources(id, surface), { packageDir, packageJson }),
    facts: report?.integrations?.filter(i => i.unit === id) ?? null,
    opinion: checkSeverity('kit-choice', REPO_ROOT),
    anchor: surface.anchor,
  })
  notes.push(...said)
  for (const { severity, key, ...finding } of findings) add(severity, key, finding)
}

/** `plugin check` for one installed plugin package: findings through `add`, as the tree checks report. */
function checkPackagePlugin(s, anchor, add, host, { typecheck = true } = {}) {
  const id = s.id
  if (awaitsFinish(REPO_ROOT, id))
    add('fail', `${id}:unfinished`, {
      file: `${packageDirOf(id)}/package.json`,
      problem: 'is copied in but not installed: pnpm-lock.yaml does not hold it',
      fix: `run \`${FINISH_COMMAND}\``,
    })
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
  // The `dev` block (src/plugins/plugin-dev.mjs): a malformed field fails; a field a kit before
  // 1.0 read (`proxy`, `siteHosts`) is ignored here, so it warns.
  for (const p of pluginDevProblems(anchor.dev)) {
    add('fail', `${id}:manifest:${p.field}`, { file: s.anchor, problem: p.problem, fix: p.fix })
  }
  for (const p of pluginDevWarnings(anchor.dev)) {
    add('warn', `${id}:manifest:${p.field}`, { file: s.anchor, problem: p.problem, fix: p.fix })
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
  const range = kitRangeOf(anchor)
  if (
    range !== null &&
    !isVendored(s.source, host.kitRepo) &&
    !kitRangeAdmits(range, host.kitVersion)
  )
    add('warn', `${id}:kit-range`, {
      file: s.anchor,
      problem: `declares "kit": "${range}", and this kit is ${host.kitVersion}`,
      fix: 'its typecheck (below) is the proof; a release of the plugin built for this kit widens the range',
    })
  for (const problem of checkRequirements({
    requires: anchor.requires,
    presentSurfaces: host.presentSurfaces,
    installedPlugins: host.plugins.map(p => ({ id: p.id, version: p.source?.version ?? null })),
  })) {
    add('fail', `${id}:requires`, {
      file: s.anchor,
      problem,
      fix: 'install what it needs, or an earlier release of it',
    })
  }
  // What the package's code imports, declared or not, compared by name with this kit's public API
  // (the ledger, `packages/kit-tools/ledger/`); then its own typecheck, the proof that it builds against this kit.
  const actual = withActualUses(anchor, abs(packageDirOf(id)), id)
  if (actual.undeclared.length > 0)
    add('warn', `${id}:uses-undeclared`, {
      file: s.anchor,
      problem: undeclaredUsesLine(id, actual.undeclared),
      fix: `run \`pnpm plugin export ${packageDirOf(id)}\` and commit (an app-owned plugin); a published plugin’s next release does it`,
    })
  const kit = readKitNames(REPO_ROOT)
  for (const f of missingKitNames(actual.pj.uses, kit)) {
    add('fail', `${id}:api:${f.entry}#${f.symbol}`, {
      file: s.anchor,
      problem: missingLine(f),
      fix: 'upgrade the plugin to a release built for this kit, or remove it',
    })
  }
  for (const d of deprecatedKitNames(actual.pj.uses, kit)) {
    add('warn', `${id}:api-deprecated:${d.entry}#${d.symbol}`, {
      file: s.anchor,
      problem: deprecatedLine(d),
      fix: 'the plugin moves to the replacement before the kit removes it',
    })
  }
  // The app's own package may depend on the app's contracts package (`@rocketflare/shared`),
  // where helpers its own plugins share live; a published one never does.
  const appOwned =
    s.appOwned === true ||
    appOwnedTreeReason(s, { kitRepo: host.kitRepo, remotes: appRemotes() }) !== null
  for (const f of outsideKitEntries(actual.pj.uses, { appOwned })) {
    add('warn', `${id}:api-outside:${f}`, {
      file: s.anchor,
      problem: `imports ${f}, which is not one of the kit's plugin entries`,
      fix: 'the plugin should reach the kit through its declared packages (kit-sdk, kit-contracts, kit-testkit, kit-cli)',
    })
  }
  if (typecheck && typeof packageJson.scripts?.typecheck === 'string') {
    // Its own `typecheck` script, in its own folder: what the gate's `pnpm -r typecheck` runs for
    // it, here so `check <id>` answers whether the plugin builds against this kit.
    const r = spawnSync('pnpm', ['--dir', abs(packageDirOf(id)), 'run', '--silent', 'typecheck'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 600_000,
    })
    if (r.status !== 0) {
      const errors = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
        .split('\n')
        .filter(line => /error TS\d+/.test(line))
      add('fail', `${id}:typecheck`, {
        file: `${packageDirOf(id)}/package.json`,
        problem:
          errors.length > 0
            ? `does not typecheck against this kit (${errors.length} error(s)): ${errors.slice(0, 5).join(' · ')}`
            : `its typecheck failed (${r.error?.message ?? `exit ${r.status}`})`,
        fix: `run \`pnpm --dir ${packageDirOf(id)} typecheck\`; a release of the plugin built for this kit, or a fix to its code`,
      })
    }
  }
  for (const f of roleNameFindings(id, s)) add('warn', f.key, f)
}

/** True when the package plugin's sources hold a `plugin.json`-shaped plugin at `rel`. */
const isPackageAt = source => isPackageSource(rel => source.has(rel))

const COMMANDS = {
  add: cmdAdd,
  finish: cmdFinish,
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
  if (!args.checks && args.command !== 'add') {
    warn('error: --no-checks is an option of add only', '', USAGE)
    return 2
  }
  // Two commands writing one checkout at once are refused; a plan writes nothing and takes none.
  const writes =
    args.command === 'finish' ||
    (['add', 'upgrade', 'remove'].includes(args.command) && (args.apply || args.continue))
  if (writes) {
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
