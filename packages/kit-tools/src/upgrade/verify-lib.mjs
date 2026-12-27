/**
 * `pnpm kit:verify`: how does this tree differ from the release it was born or last upgraded
 * from? It reports and does not fail: an app edits a kit package file directly, and
 * `pnpm kit:upgrade` merges each edited file with the kit's changes (CONCEPTS §13). The checks and
 * the report a person or an agent reads. `packages/kit-tools/bin/verify.mjs` runs it; the formats
 * and the hash rule are `./release-manifest.mjs`'s.
 *
 * The checks, over the app's own `packages/kit-tools/release.json`:
 *
 * 0. In a copy, the manifest's `kit.version` against `.rocketflare.json`'s: the release this app
 *    says it is on must be the one whose manifest it holds, or nothing below means anything.
 * 1. Every file of every kit package against its shipped hash: `edited`, `removed` or `added`.
 * 2. The third-party versions `pnpm-lock.yaml` resolves for each package against the ones the
 *    release was tested with: drift is a line in the report, never a difference.
 * 3. Conflict markers an upgrade left (`conflict-markers`): every package file, kit or plugin,
 *    that differs from its release, and every file an applied upgrade wrote with markers
 *    (`.upgrade/<version>/state.json` `conflicted`, each such record). A marker FAILS (exit 1), in
 *    an app too: the upgrade is not done until every conflict is resolved. (A scaffold merge never
 *    writes a marker: its conflict is a suggestion beside the report.)
 *
 * In the kit repository the same checks hold the committed manifest to the tree, and the kit's
 * gate runs `--strict`, so a stale manifest fails there. A checkout whose line endings git
 * rewrote cannot be verified and is refused. No lock is read: a `.rocketflare.lock.json` left in
 * a copy is retired, and the report says so in a note. (Whether the manifest is the release's own
 * bytes is `kit:upgrade`'s to check, against the release it fetches.)
 *
 * **Plugin packages** (`packages/plugin-<id>/`) are checked the same way against their own
 * manifest, `packages/plugin-<id>/release.json`, whose `plugin.version` must be the package's
 * `package.json` version (`classifyPluginFolders` sorts the folders). A folder with neither a
 * manifest nor an installed-plugin record in `.rocketflare.json` is the app's own plugin: reported
 * as such, never checked. A record with no folder, a recorded folder with no manifest, a manifest
 * that cannot be read as this plugin's, or one whose version is not its package's, is a
 * difference. A plugin folder the kit's manifest lists (the vendored example) is the kit's,
 * checked with the kit's.
 *
 * Exit codes: 0 clean or differences reported, 1 a conflict marker, or differences under
 * `--strict` (the kit repository's gate), 2 cannot verify (no readable manifest, a newer format, a manifest of another
 * release than `.rocketflare.json` names, line endings rewritten).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { isKitRepository } from '../repository/kit-repository.mjs'
import { repoPathProblem } from '../repository/repo-paths.mjs'
import { parseYaml } from '../repository/yaml-lite.mjs'
import { LEGACY_LOCK_FILE } from './legacy-lock.mjs'
import {
  byteOrder,
  classifyPluginFolders,
  hashBytes,
  hashSealedFiles,
  installedPluginIds,
  KIT_MANIFEST,
  kitManifestProblem,
  kitPluginRemoved,
  listSealedFiles,
  lockfileEntries,
  PACKAGES_DIR,
  PLUGIN_RELEASE_FILE,
  packageKindOf,
  pluginIdOf,
  RELEASE_MANIFEST,
  readKitManifest,
  readPluginReleaseManifest,
  readReleaseManifest,
  sealedPackageOf,
} from './release-manifest.mjs'

/** The JSON report's own format; it rises only when an existing field changes meaning. */
export const REPORT_FORMAT = 2

export const EXIT = Object.freeze({ clean: 0, differences: 1, cannotVerify: 2 })

/** Where seam advice lives. */
const SEAMS = 'docs/CONCEPTS.md §13'

/**
 * The names pnpm's own `overrides` (`pnpm-workspace.yaml`) pin: `{ pnpm: Set<name> }`. pnpm
 * enforces them itself, so a version they set is not drift.
 */
export function appOverrides(root) {
  const pnpm = new Set()
  const workspace = path.join(root, 'pnpm-workspace.yaml')
  if (existsSync(workspace)) {
    try {
      const doc = parseYaml(readFileSync(workspace, 'utf8'))
      if (doc?.overrides && typeof doc.overrides === 'object') {
        for (const selector of Object.keys(doc.overrides)) {
          // pnpm selectors: `name`, `name@range`, `parent>name`, `@scope/name@range`.
          const last = selector.split('>').at(-1) ?? selector
          const at = last.lastIndexOf('@')
          pnpm.add(at > 0 ? last.slice(0, at) : last)
        }
      }
    } catch {
      // An unreadable workspace file is pnpm's to report; nothing here depends on it.
    }
  }
  return { pnpm }
}

/** A file that differs only by `\r\n` where the release has `\n`: git rewrote its line endings. */
function onlyLineEndings(abs, shippedHash) {
  try {
    const bytes = readFileSync(abs)
    if (!bytes.includes(13)) return false
    const lf = Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
    return hashBytes(lf) === shippedHash
  } catch {
    return false
  }
}

/** Check 1: the tree's files of one package against the shipped ones. */
function compareSealed(root, id, shipped, tree) {
  const differences = []
  for (const file of Object.keys(shipped)) {
    const rel = `${PACKAGES_DIR}/${id}/${file}`
    if (!(file in tree)) differences.push({ path: rel, kind: 'removed' })
    else if (tree[file] !== shipped[file]) {
      differences.push({
        path: rel,
        kind: onlyLineEndings(path.join(root, rel), shipped[file]) ? 'line-endings' : 'edited',
      })
    }
  }
  for (const file of Object.keys(tree)) {
    if (!(file in shipped))
      differences.push({ path: `${PACKAGES_DIR}/${id}/${file}`, kind: 'added' })
  }
  return differences.sort((a, b) => byteOrder(a.path, b.path))
}

/**
 * Run every check over the tree at `root`. Returns the report object (`--json` prints it as is):
 * `{ format, mode, status, exitCode, release, lister, checked, packages, held, dependencies,
 * manifest, notes, error? }`.
 * `status` says what was found; `exitCode` is 1 for differences only under `options.strict`.
 */
export function verifyTree(root, options = {}) {
  const { strict = false, ...listOptions } = options
  const started = performance.now()
  const kitManifest = readKitManifest(root)
  const mode = isKitRepository(kitManifest) ? 'kit' : 'app'
  const base = { format: REPORT_FORMAT, mode, notes: [] }
  const unreadable = kitManifestProblem(kitManifest)
  if (unreadable) {
    return { ...base, status: 'cannot-verify', exitCode: EXIT.cannotVerify, error: unreadable }
  }
  const read = readReleaseManifest(root)
  if ('error' in read) {
    return {
      ...base,
      status: 'cannot-verify',
      exitCode: EXIT.cannotVerify,
      error:
        read.error === 'missing'
          ? `${RELEASE_MANIFEST} is missing, so nothing can be checked. It ships with the kit: restore it from the release this app is on.`
          : read.message,
    }
  }
  const { manifest, text: manifestText } = read
  if (mode === 'app') {
    // Check 0: the manifest is the release `.rocketflare.json` says this app is on.
    const recorded = kitManifest?.kit?.version ?? null
    const shippedVersion = manifest.kit?.version ?? null
    if (recorded !== shippedVersion) {
      return {
        ...base,
        status: 'cannot-verify',
        exitCode: EXIT.cannotVerify,
        error: `${RELEASE_MANIFEST} is release ${shippedVersion ?? '(none)'}, and ${KIT_MANIFEST} says this app is on ${recorded ?? '(none)'}: the files cannot be checked against either. Restore the one that changed (git checkout -- ${RELEASE_MANIFEST} ${KIT_MANIFEST}); after an interrupted upgrade, run \`pnpm kit:upgrade\` again.`,
      }
    }
    if (existsSync(path.join(root, LEGACY_LOCK_FILE))) {
      base.notes.push(`${LEGACY_LOCK_FILE} is retired: \`kit:upgrade\` deletes it`)
    }
  }
  const kitIds = Object.keys(manifest.packages)
  // In the kit repository, a plugin folder holding its own release manifest is an installed plugin
  // release (kit.yml's plugins job installs some): checked against that manifest. Any other
  // folder there is still reported, since every other package is the kit's.
  const classified = classifyPluginFolders(root, { kitIds })
  const plugins = mode === 'app' ? classified : { ...classified, appOwned: [] }
  // Installed plugins: a folder sealed by its manifest or its record, and a record whose folder
  // is gone.
  const recordedIds = installedPluginIds(kitManifest)
  const pluginIds = [...new Set([...plugins.sealed, ...recordedIds])].filter(
    id => !kitIds.includes(id)
  )
  // Files git ignores count too: an ignored module beside a sealed one can shadow it (`x.ts` is
  // resolved before `x.tsx`), and only build output and dependencies are left out.
  const listing = listSealedFiles(root, { ignored: true, ...listOptions })
  const hashes = hashSealedFiles(root, listing)
  const packages = []
  /** Each checked package's release record, for the dependency check. */
  const shippedOf = {}
  let files = 0
  /** Check 1 over one package `id` whose release record is `shipped`. */
  const checkPackage = (id, shipped, extra) => {
    const state = 'sealed'
    if (!(id in hashes)) {
      packages.push({
        id,
        ...extra,
        state: 'missing',
        files: 0,
        differences: [{ path: `${PACKAGES_DIR}/${id}`, kind: 'package-missing' }],
      })
      return
    }
    shippedOf[id] = shipped
    const tree = hashes[id]
    files += Object.keys(tree).length
    const entry = { id, ...extra, state, files: Object.keys(tree).length }
    entry.differences = compareSealed(root, id, shipped.files, tree)
    packages.push(entry)
  }
  for (const id of kitIds.sort(byteOrder)) {
    // The kit's own plugin package goes with its plugin: an app that removed the example has
    // nothing of it to check.
    if (mode === 'app' && !(id in hashes) && kitPluginRemoved(kitManifest, id)) {
      base.notes.push(`${id} is not checked: the app removed its plugin, ${pluginIdOf(id)}`)
      continue
    }
    checkPackage(id, manifest.packages[id], { kind: 'kit' })
  }
  /** A plugin package that cannot be checked file by file: one difference, and its record. */
  const pluginFault = (id, extra, kind, detail, at = `${PACKAGES_DIR}/${id}`) =>
    packages.push({
      id,
      ...extra,
      state: 'sealed',
      files: 0,
      differences: [{ path: at, kind, detail }],
    })
  for (const id of pluginIds.sort(byteOrder)) {
    const pluginId = pluginIdOf(id)
    const extra = { kind: 'plugin', plugin: { id: pluginId, version: null } }
    const manifestRel = `${PACKAGES_DIR}/${id}/${PLUGIN_RELEASE_FILE}`
    if (!(id in hashes)) {
      packages.push({
        id,
        ...extra,
        state: 'missing',
        files: 0,
        differences: [
          {
            path: `${PACKAGES_DIR}/${id}`,
            kind: 'package-missing',
            detail: `${KIT_MANIFEST} records plugin ${pluginId} as installed`,
          },
        ],
      })
      continue
    }
    const own = readPluginReleaseManifest(root, id)
    if ('error' in own) {
      pluginFault(
        id,
        extra,
        own.error === 'missing' ? 'manifest-missing' : 'manifest-unreadable',
        own.error === 'missing'
          ? `${KIT_MANIFEST} records plugin ${pluginId} as installed from a release, and its release manifest is gone: restore it (git checkout -- ${manifestRel}), or reinstall the plugin (pnpm plugin remove, then pnpm plugin add)`
          : own.message,
        manifestRel
      )
      continue
    }
    const version = own.manifest.plugin.version
    extra.plugin.version = version
    const packageVersion = packageJsonVersion(root, id)
    if (packageVersion !== null && packageVersion !== version) {
      pluginFault(
        id,
        extra,
        'manifest-changed',
        `it is plugin ${pluginId} ${version}, and ${PACKAGES_DIR}/${id}/package.json is ${packageVersion}: the checks would read another release's manifest`,
        manifestRel
      )
      continue
    }
    checkPackage(id, own.manifest.packages[id], extra)
  }
  for (const id of plugins?.appOwned ?? []) {
    if (pluginIds.includes(id)) continue
    packages.push({
      id,
      kind: 'plugin',
      plugin: { id: pluginIdOf(id), version: null },
      state: 'app-owned',
      files: 0,
      differences: [],
    })
  }
  for (const id of Object.keys(hashes)) {
    if (packages.some(p => p.id === id)) continue
    const kind = packageKindOf(id)
    packages.push({
      id,
      kind,
      state: 'unknown',
      files: Object.keys(hashes[id]).length,
      differences: [
        {
          path: `${PACKAGES_DIR}/${id}`,
          kind: 'unknown-package',
          detail:
            kind === 'kit'
              ? `not in release ${manifest.kit?.version ?? '?'}: a packages/kit-* folder is the kit's`
              : `not in release ${manifest.kit?.version ?? '?'}: in the kit repository every package folder is the kit's`,
        },
      ],
    })
  }
  // Check 2: the resolved third-party versions.
  const dependencies = checkDependencies(root, shippedOf, packages)
  // Check 3: conflict markers an upgrade left.
  const conflicted = conflictMarkers(root, packages)
  for (const c of conflicted) {
    const id = sealedPackageOf(c.path)?.id ?? null
    const pkg = packages.find(p => p.id === id)
    const difference = { path: c.path, kind: 'conflict-markers', detail: `line ${c.line}` }
    if (pkg) pkg.differences.push(difference)
    else
      packages.push({
        id: id ?? c.path,
        kind: 'kit',
        state: 'sealed',
        files: 0,
        differences: [difference],
      })
  }

  const all = packages.flatMap(p => p.differences)
  const lineEndings = all.filter(d => d.kind === 'line-endings').length
  // Dependency drift is reported, never a difference.
  const differ = all.length > 0
  const status = lineEndings > 0 ? 'cannot-verify' : differ ? 'differences' : 'clean'
  const report = {
    ...base,
    status,
    strict,
    exitCode:
      lineEndings > 0
        ? EXIT.cannotVerify
        : conflicted.length > 0 || (differ && strict)
          ? EXIT.differences
          : EXIT.clean,
    // Files holding a conflict marker an upgrade wrote: each fails the run, in an app too.
    conflictMarkers: conflicted,
    release: { name: manifest.kit?.name ?? null, version: manifest.kit?.version ?? null },
    lister: listing.lister,
    checked: {
      packages: packages.filter(p => p.state !== 'app-owned').length,
      files,
    },
    packages,
    // No file is held any more: kept so a reader of the format-2 report finds the field.
    held: [],
    plugins: packages
      .filter(p => p.kind === 'plugin')
      // A plugin folder outside the release (one a conversion wrote in the kit repository) has no
      // record of its own: its id from the folder, no version.
      .map(p => ({
        id: p.plugin?.id ?? pluginIdOf(p.id),
        package: p.id,
        version: p.plugin?.version ?? null,
        state: p.state,
      })),
    dependencies,
    // The lock's hash of the manifest, retired with the lock: kept so a reader finds the field.
    manifest: null,
    ms: Math.round(performance.now() - started),
  }
  if (lineEndings > 0) {
    report.error = `${lineEndings} file(s) differ from the release only by CRLF line endings: git rewrote them on checkout (core.autocrlf), so this checkout's bytes are not the release's.`
  }
  Object.defineProperty(report, 'manifestText', { value: manifestText, enumerable: false })
  Object.defineProperty(report, 'releaseManifest', { value: manifest, enumerable: false })
  return report
}

/**
 * Check 3. The files to scan, all of them every time: each package file that differs from its
 * release (`edited` or `added`: a kit package's merge, and a plugin upgrade's, which keeps no
 * record), and each file any applied upgrade's record names (`.upgrade/<version>/state.json`
 * `conflicted`, every version's: a later upgrade or plugin upgrade never hides an earlier one's).
 * `[{ path, line }]`, the first marker's line, for each file that holds a whole conflict block
 * (`<<<<<<<`, `=======`, `>>>>>>>` in order), sorted.
 */
function conflictMarkers(root, packages) {
  const files = packages.flatMap(p =>
    p.differences.filter(d => d.kind === 'edited' || d.kind === 'added').map(d => d.path)
  )
  let versions = []
  try {
    versions = readdirSync(path.join(root, '.upgrade'), { withFileTypes: true })
      .filter(e => e.isDirectory() && !repoPathProblem(e.name))
      .map(e => e.name)
  } catch {}
  for (const version of versions) {
    try {
      const state = JSON.parse(
        readFileSync(path.join(root, '.upgrade', version, 'state.json'), 'utf8')
      )
      if (Array.isArray(state?.conflicted))
        files.push(...state.conflicted.filter(f => typeof f === 'string'))
    } catch {}
  }
  const out = []
  for (const rel of [...new Set(files)].sort(byteOrder)) {
    if (repoPathProblem(rel)) continue
    let text
    try {
      const bytes = readFileSync(path.join(root, rel))
      if (bytes.includes(0)) continue
      text = bytes.toString('utf8')
    } catch {
      continue
    }
    const line = markerLine(text)
    if (line !== null) out.push({ path: rel, line })
  }
  return out
}

/** The line of the first whole conflict block in `text` (1-based), or null. */
export function markerLine(text) {
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!/^<{7}(?: |$)/.test(lines[i])) continue
    let sep = -1
    for (let j = i + 1; j < lines.length; j++) {
      if (/^<{7}(?: |$)/.test(lines[j])) break
      if (sep === -1 && /^={7}\r?$/.test(lines[j])) sep = j
      else if (sep !== -1 && /^>{7}(?: |$)/.test(lines[j])) return i + 1
    }
  }
  return null
}

/** The `version` of `packages/<id>/package.json`, or null when it cannot be read. */
function packageJsonVersion(root, id) {
  try {
    const pkg = JSON.parse(readFileSync(path.join(root, PACKAGES_DIR, id, 'package.json'), 'utf8'))
    return typeof pkg?.version === 'string' ? pkg.version : null
  } catch {
    return null
  }
}

/**
 * Check 2. A package's run-time dependencies (a plugin package's from its own manifest: its
 * `dependencies`, optional and peer ones, as the manifest's `dependencies` records them) are
 * compared with the release's versions: they are what its code runs on in this app. Its
 * `devDependencies` (test runner, compiler, types) are not, since a package's tests run here
 * only once the app edits it or asks. A name in pnpm's own `overrides` passes at whatever pnpm resolves. A
 * plugin whose release manifest records no dependency is not compared. A difference is drift, a
 * line in the report, never a failure.
 */
function checkDependencies(root, shippedOf, packages) {
  const entries = lockfileEntries(root)
  if (entries === null) {
    return [{ package: null, name: null, expected: null, actual: null, kind: 'lockfile-missing' }]
  }
  const { pnpm } = appOverrides(root)
  const out = []
  for (const pkg of packages) {
    if (pkg.state !== 'sealed') continue
    const shipped = shippedOf[pkg.id]
    if (!shipped) continue
    // A plugin release that records no dependency at all (its release tooling did not read the
    // plugin repository's lockfile) gives nothing to compare with: every resolved one would read
    // as drift from "(none)".
    if (
      pkg.kind === 'plugin' &&
      Object.keys(shipped.dependencies ?? {}).length === 0 &&
      Object.keys(shipped.devDependencies ?? {}).length === 0
    )
      continue
    const resolved = entries[`${PACKAGES_DIR}/${pkg.id}`] ?? {}
    const groups = [['dependencies', shipped.dependencies ?? {}]]
    for (const [group, expected] of groups) {
      const runtime = group === 'dependencies'
      const names = new Set(Object.keys(expected))
      for (const [name, entry] of Object.entries(resolved)) {
        // A dependency the tree resolves that the release had in the other group is that group's.
        if (name in (runtime ? (shipped.devDependencies ?? {}) : (shipped.dependencies ?? {})))
          continue
        if ((entry.section !== 'devDependencies') === runtime) names.add(name)
      }
      for (const name of [...names].sort(byteOrder)) {
        const actual = resolved[name]?.version ?? null
        const want = expected[name] ?? null
        if (actual === want || pnpm.has(name)) continue
        out.push({ package: pkg.id, name, expected: want, actual, kind: 'version', group })
      }
    }
  }
  return out
}

// ------------------------------------------------------------------ the text report

const KIND_LABEL = {
  edited: 'edited',
  removed: 'removed',
  added: 'added',
  'line-endings': 'CRLF',
  'package-missing': 'removed',
  'unknown-package': 'unknown',
  'manifest-missing': 'missing',
  'manifest-changed': 'changed',
  'manifest-unreadable': 'bad',
  'conflict-markers': 'CONFLICT',
}

const MANIFEST_FAULTS = ['manifest-missing', 'manifest-changed', 'manifest-unreadable']

/** A difference that is the app's change to what a package does. */
const EDIT_KINDS = new Set(['edited', 'added', 'removed'])

/**
 * The packages a report lists an edit to, sorted: a file edited, added or removed, a
 * Markdown file aside (a README changes no behaviour). The app's gate collects their tests.
 */
export function editedPackageIds(report) {
  return (report.packages ?? [])
    .filter(p =>
      p.differences.some(d => EDIT_KINDS.has(d.kind) && !d.path.toLowerCase().endsWith('.md'))
    )
    .map(p => p.id)
    .sort()
}

const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`

/** The report a person or an agent reads: what differs from the release, and where. */
export function renderReport(report) {
  if (report.status === 'cannot-verify' && !report.packages) {
    return [
      `kit:verify: cannot verify. ${report.error}`,
      ...report.notes.map(n => `  note: ${n}`),
    ].join('\n')
  }
  const lines = []
  const counted = report.packages.filter(p => p.differences.length > 0)
  const release = `release ${report.release.version ?? '?'}`
  const scope = `${plural(report.checked.files, 'file')} in ${plural(report.checked.packages, 'package')}, listed by ${report.lister}, ${report.ms} ms`
  const pluginsChecked = report.packages.filter(p => p.kind === 'plugin' && p.state === 'sealed')
  const appOwned = report.packages.filter(p => p.state === 'app-owned')
  const pluginLabel = p => `${p.id} ${p.plugin?.version ?? '?'}`
  const all = counted.flatMap(p => p.differences)
  if (report.status === 'clean' && pluginsChecked.length > 0) {
    lines.push(
      `kit:verify: clean, every kit package is ${release} and every plugin package its own release (${pluginsChecked.map(pluginLabel).join(', ')}) (${scope}).`
    )
  } else if (report.status === 'clean') {
    lines.push(`kit:verify: clean, every kit package is ${release} (${scope}).`)
  } else if (report.status === 'cannot-verify') {
    lines.push(`kit:verify: cannot verify (${scope}). ${report.error}`)
    lines.push(
      '  Commit or stash your work, then check the files out again as git stores them:',
      '    git config core.autocrlf false && git rm -r -q --cached packages && git reset -q --hard'
    )
  } else {
    lines.push(
      `kit:verify: ${plural(all.length, 'difference')} in ${plural(counted.length, 'package')} from ${release} (${scope}).`
    )
  }
  const markers = report.conflictMarkers ?? []
  if (markers.length > 0) {
    lines.push(
      '',
      `✖ ${plural(markers.length, 'file')} still ${markers.length === 1 ? 'holds' : 'hold'} the conflict markers an upgrade wrote: resolve each (keep the app's lines, take the release's), then run the gate again. The upgrade is not done until none is left.`,
      ...markers.map(m => `  ${m.path}:${m.line}`)
    )
  }
  if (appOwned.length > 0) lines.push('')
  for (const pkg of appOwned) {
    lines.push(
      `${pkg.id}: the app's own plugin (no release manifest, no installed-plugin record): not checked`
    )
  }
  const edited = []
  for (const pkg of counted) {
    const own = pkg.differences
    const of =
      pkg.kind === 'plugin' && pkg.plugin
        ? ` (plugin ${pkg.plugin.id} ${pkg.plugin.version ?? '?'})`
        : pkg.state === 'unknown'
          ? ' (not in the release)'
          : ''
    lines.push('', `${pkg.id}${of}`)
    for (const d of own) {
      lines.push(
        `  ${(KIND_LABEL[d.kind] ?? d.kind).padEnd(9)} ${d.path}${d.detail ? `: ${d.detail}` : ''}`
      )
    }
    if (own.some(d => MANIFEST_FAULTS.includes(d.kind))) {
      const manifestRel = `${PACKAGES_DIR}/${pkg.id}/${PLUGIN_RELEASE_FILE}`
      lines.push(
        `  A plugin package is checked against its own release manifest, which \`pnpm plugin add|upgrade\` writes. Restore it: git checkout -- ${manifestRel}`
      )
    }
    if (own.some(d => ['edited', 'removed', 'added'].includes(d.kind))) edited.push(pkg.id)
  }
  // In the kit repository a plugin of one's own is checked against the manifest it was exported with.
  const pluginOf = id => counted.find(p => p.id === id && p.kind === 'plugin')?.plugin?.id
  const authored = edited.filter(pluginOf)
  if (report.mode === 'kit' && authored.length > 0)
    lines.push(
      '',
      'A plugin you are writing here: rewrite its release.json and commit it with the change.',
      ...authored.map(id => `  pnpm plugin export ${pluginOf(id)} --in-place`)
    )
  if (
    report.status === 'differences' &&
    report.mode === 'kit' &&
    counted.some(p => !authored.includes(p.id))
  ) {
    lines.push(
      '',
      'This is the kit repository: release.json must describe this tree. Regenerate it with the',
      'maintainer tooling (CONTRIBUTING.md, "The release manifest") and commit it with the change.'
    )
  } else if (report.status === 'differences' && edited.length > 0) {
    const ids = editedPackageIds(report)
    lines.push(
      '',
      `${markers.length > 0 ? "Besides the conflict markers above, which fail the run, these are the app's edits, and nothing else fails on them" : "These are the app's edits, and nothing fails on them"}: \`pnpm kit:upgrade\` merges each edited file with the kit's change and lists one whose merge conflicts. For new work, prefer the public API or the scaffold (${SEAMS}).`,
      ...(ids.length > 0
        ? [
            `The app's gate does not run a package's tests: \`pnpm test --kit ${ids.join(',')}\` runs those of each package it edits over this app.`,
          ]
        : [])
    )
  }
  if (report.dependencies.length > 0) {
    lines.push('', 'dependencies (pnpm-lock.yaml), drift only: not a failure')
    for (const d of report.dependencies) {
      if (d.kind === 'lockfile-missing') {
        lines.push('  pnpm-lock.yaml is missing: run `pnpm install` and commit the lockfile')
        continue
      }
      lines.push(
        `  ${d.package}: ${d.name} ${d.actual ?? '(absent)'}, the release has ${d.expected ?? '(none)'}`
      )
    }
  }
  for (const note of report.notes) lines.push('', `note: ${note}`)
  return lines.join('\n')
}
