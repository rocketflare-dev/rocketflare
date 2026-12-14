/**
 * `pnpm kit:verify`: how does this tree differ from the release it was born or last upgraded
 * from? It reports and does not fail: an app edits a kit package file directly, and
 * `pnpm kit:upgrade` merges each edited file with the kit's changes (CONCEPTS §13). The checks and
 * the report a person or an agent reads. `packages/kit-tools/bin/verify.mjs` runs it; the formats
 * and the hash rule are `./release-manifest.mjs`'s.
 *
 * The checks, over `packages/kit-tools/release.json` and the lock:
 *
 * 1. Every file of every kit package against its shipped hash: `edited`, `removed` or `added`. A
 *    file the lock lists under `held` (an upgrade's merge of it conflicted and the app's version
 *    was kept) is reported as `held`, with the release it merges from next time and the reason.
 * 2. The third-party versions `pnpm-lock.yaml` resolves for each package against the ones the
 *    release was tested with: drift is a line in the report, never a difference.
 *
 * In a copy the lock's `manifest` hash also guards the manifest itself. In the kit repository
 * there is no lock: the same checks hold the committed manifest to the tree, and the kit's gate
 * runs `--strict`, so a stale manifest fails there. A checkout whose line endings git rewrote
 * cannot be verified and is refused.
 *
 * **Plugin packages** (`packages/plugin-<id>/`) are checked the same way against their own
 * manifest, `packages/plugin-<id>/release.json`, whose hash the lock's `plugins.<id>.manifest`
 * records (`classifyPluginFolders` sorts the folders). A folder with neither a manifest nor a lock
 * row is the app's own plugin: reported as such, never checked. A lock row with no folder, a
 * folder with a manifest and no lock row, a row whose folder has no manifest, a manifest that does
 * not hash as recorded, or one that cannot be read as this plugin's, is a difference. A plugin
 * folder the kit's manifest lists (the vendored example) is the kit's, checked with the kit's.
 *
 * Exit codes: 0 clean or differences reported, 1 differences under `--strict` (the kit
 * repository's gate), 2 cannot verify (no readable manifest or lock, a newer format, line endings
 * rewritten).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { isKitRepository } from '../repository/kit-repository.mjs'
import { parseYaml } from '../repository/yaml-lite.mjs'
import {
  byteOrder,
  classifyPluginFolders,
  hashBytes,
  hashSealedFiles,
  KIT_MANIFEST,
  kitManifestProblem,
  kitPluginRemoved,
  LOCK_FILE,
  listSealedFiles,
  lockfileEntries,
  lockPluginRow,
  PACKAGES_DIR,
  PLUGIN_RELEASE_FILE,
  packageKindOf,
  pluginIdOf,
  pluginPackageId,
  RELEASE_MANIFEST,
  readKitManifest,
  readLock,
  readPluginReleaseManifest,
  readReleaseManifest,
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
  // The lock, read once: the kit manifest's hash, and the installed plugins' rows.
  const lockRead = mode === 'app' ? readLock(root) : null
  if (lockRead && 'error' in lockRead && lockRead.error !== 'missing') {
    return {
      ...base,
      status: 'cannot-verify',
      exitCode: EXIT.cannotVerify,
      error: lockRead.message,
    }
  }
  const lock = lockRead && !('error' in lockRead) ? lockRead.lock : null
  const kitIds = Object.keys(manifest.packages)
  // In the kit repository, a plugin folder holding its own release manifest is an installed plugin
  // release (kit.yml's plugins job installs some): checked against that manifest, with no lock.
  // Any other folder there is still reported, since every other package is the kit's.
  const classified = classifyPluginFolders(root, { kitIds, lock })
  const plugins = mode === 'app' ? classified : { ...classified, appOwned: [] }
  // Installed plugins: a folder sealed by a row or a manifest, and a row whose folder is gone.
  const pluginIds = [
    ...new Set([
      ...(plugins?.sealed ?? []),
      ...Object.keys(lock?.plugins ?? {}).map(pluginPackageId),
    ]),
  ].filter(id => !kitIds.includes(id))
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
    const row = lockPluginRow(lock, id)
    const extra = { kind: 'plugin', plugin: { id: pluginId, version: row?.version ?? null } }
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
            detail: `the lock records plugin ${pluginId} ${row?.version ?? ''}`.trimEnd(),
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
          ? row
            ? 'the lock records this plugin, and its release manifest is gone'
            : `${KIT_MANIFEST} records plugin ${pluginId} as installed from a release, and its release manifest and ${LOCK_FILE} row are both gone: reinstall it (pnpm plugin remove, then pnpm plugin add)`
          : own.message,
        manifestRel
      )
      continue
    }
    extra.plugin.version = own.manifest.plugin.version
    if (!row) {
      if (lock) {
        pluginFault(
          id,
          extra,
          'unknown-plugin',
          `it carries a release manifest (plugin ${pluginId} ${own.manifest.plugin.version}), and ${LOCK_FILE} has no row for it`
        )
        continue
      }
      base.notes.push(`${LOCK_FILE} is missing: ${manifestRel}'s own hash is not checked`)
    } else if (row.manifest !== hashBytes(Buffer.from(own.text, 'utf8'))) {
      pluginFault(
        id,
        extra,
        'manifest-changed',
        `it does not hash as ${LOCK_FILE} records for plugin ${pluginId} ${row.version}: the checks would read an edited manifest`,
        manifestRel
      )
      continue
    } else if (row.shipped !== own.manifest.packages[id].digest) {
      pluginFault(
        id,
        extra,
        'manifest-changed',
        `its digest is not the one ${LOCK_FILE} records as shipped`,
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
  // Held files: the lock names each file an upgrade kept as the app's after a conflicted merge.
  const held = markHeld(packages, lock?.held, base.notes)

  // Check 2: the resolved third-party versions.
  const dependencies = checkDependencies(root, shippedOf, packages)

  // The manifest's own integrity, in a copy: the lock recorded its hash.
  let manifestCheck = null
  if (mode === 'app') {
    if (!lock) {
      base.notes.push(`${LOCK_FILE} is missing: the release manifest's own hash is not checked`)
    } else {
      const now = hashBytes(Buffer.from(manifestText, 'utf8'))
      manifestCheck = {
        path: RELEASE_MANIFEST,
        ok: lock.manifest === now,
        expected: lock.manifest ?? null,
        actual: now,
      }
    }
  }

  const all = packages.flatMap(p => p.differences)
  const lineEndings = all.filter(d => d.kind === 'line-endings').length
  // Dependency drift is reported, never a difference.
  const differ = all.length > 0 || (manifestCheck && !manifestCheck.ok)
  const status = lineEndings > 0 ? 'cannot-verify' : differ ? 'differences' : 'clean'
  const report = {
    ...base,
    status,
    strict,
    exitCode:
      lineEndings > 0 ? EXIT.cannotVerify : differ && strict ? EXIT.differences : EXIT.clean,
    release: { name: manifest.kit?.name ?? null, version: manifest.kit?.version ?? null },
    lister: listing.lister,
    checked: {
      packages: packages.filter(p => p.state !== 'app-owned').length,
      files,
    },
    packages,
    held,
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
    manifest: manifestCheck,
    ms: Math.round(performance.now() - started),
  }
  if (lineEndings > 0) {
    report.error = `${lineEndings} file(s) differ from the release only by CRLF line endings: git rewrote them on checkout (core.autocrlf), so this checkout's bytes are not the release's.`
  }
  Object.defineProperty(report, 'manifestText', { value: manifestText, enumerable: false })
  Object.defineProperty(report, 'releaseManifest', { value: manifest, enumerable: false })
  Object.defineProperty(report, 'lock', { value: lock, enumerable: false })
  return report
}

/**
 * Mark each difference whose path the lock's `held` names as `held`, with its `base` and `reason`,
 * and return the held list (`[{ path, package, base, reason }]`). A held file that is the release's
 * bytes again is a note: the next upgrade drops its record.
 */
function markHeld(packages, heldRecord, notes) {
  if (!heldRecord || typeof heldRecord !== 'object') return []
  const out = []
  const seen = new Set()
  for (const pkg of packages) {
    for (const d of pkg.differences) {
      const record = heldRecord[d.path]
      if (!record) continue
      seen.add(d.path)
      d.kind = 'held'
      d.base = record.base ?? null
      d.reason = record.reason ?? null
      out.push({ path: d.path, package: pkg.id, base: d.base, reason: d.reason })
    }
  }
  for (const rel of Object.keys(heldRecord).sort(byteOrder)) {
    if (!seen.has(rel)) {
      notes.push(
        `${rel} is held in ${LOCK_FILE} (base ${heldRecord[rel]?.base ?? '?'}) and is the release's bytes now: the next upgrade drops the record`
      )
    }
  }
  return out
}

/**
 * Check 2. A package's run-time dependencies (a plugin package's from its own manifest: its
 * `dependencies`, optional and peer ones, as the manifest's `dependencies` records them) are
 * compared with the release's versions: they are what its code runs on in this app. Its
 * `devDependencies` (test runner, compiler, types) are not, since a package's tests run here
 * only once the app edits it or asks. A name in pnpm's own `overrides` passes at whatever pnpm resolves. A
 * difference is drift, a line in the report, never a failure.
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
  held: 'held',
  'line-endings': 'CRLF',
  'package-missing': 'removed',
  'unknown-package': 'unknown',
  'unknown-plugin': 'unknown',
  'manifest-missing': 'missing',
  'manifest-changed': 'changed',
  'manifest-unreadable': 'bad',
}

const MANIFEST_FAULTS = [
  'unknown-plugin',
  'manifest-missing',
  'manifest-changed',
  'manifest-unreadable',
]

/** A difference that is the app's change to what a package does. */
const EDIT_KINDS = new Set(['edited', 'added', 'removed', 'held'])

/**
 * The packages a report lists an edit to, sorted: a file edited, added, removed or held, a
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
  const heldCount = all.filter(d => d.kind === 'held').length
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
    const n = all.length - heldCount
    const parts = [
      ...(n > 0 ? [plural(n, 'difference')] : []),
      ...(heldCount > 0 ? [`${plural(heldCount, 'held file')}`] : []),
    ]
    lines.push(
      `kit:verify: ${parts.join(' and ') || 'the release manifest differs'} in ${plural(counted.length, 'package')} from ${release} (${scope}).`
    )
  }
  if (appOwned.length > 0) lines.push('')
  for (const pkg of appOwned) {
    lines.push(`${pkg.id}: the app's own plugin (no release manifest, no lock row): not checked`)
  }
  const edited = []
  for (const pkg of counted) {
    const own = pkg.differences.filter(d => d.kind !== 'held')
    if (own.length === 0) continue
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
        own.some(d => d.kind === 'unknown-plugin')
          ? `  A plugin package is held to its own release manifest, whose hash ${LOCK_FILE} records. Install it with \`pnpm plugin add\`, or make it the app's own plugin: git rm ${manifestRel}`
          : `  A plugin package is held to its own release manifest, whose hash ${LOCK_FILE} records. Restore it: git checkout -- ${manifestRel}`
      )
    }
    if (own.some(d => ['edited', 'removed', 'added'].includes(d.kind))) edited.push(pkg.id)
  }
  const heldFiles = report.held ?? []
  if (heldFiles.length > 0) {
    lines.push(
      '',
      'held: an upgrade could not merge these with the kit’s change and kept the app’s file; the next upgrade merges each from its base again'
    )
    for (const h of heldFiles) {
      lines.push(`  ${h.path} (base ${h.base ?? '?'}${h.reason ? `: ${h.reason}` : ''})`)
    }
  }
  if (report.status === 'differences' && report.mode === 'kit') {
    lines.push(
      '',
      'This is the kit repository: release.json must describe this tree. Regenerate it with the',
      'maintainer tooling (CONTRIBUTING.md, "The release manifest") and commit it with the change.'
    )
  } else if (report.status === 'differences' && (edited.length > 0 || heldFiles.length > 0)) {
    const ids = editedPackageIds(report)
    lines.push(
      '',
      `These are the app's edits, and nothing fails on them: \`pnpm kit:upgrade\` merges each edited file with the kit's change and holds one whose merge conflicts. For new work, prefer the public API or the scaffold (${SEAMS}).`,
      ...(ids.length > 0
        ? [
            `The app's gate does not run a package's tests: \`pnpm test --kit ${ids.join(',')}\` runs those of each package it edits over this app.`,
          ]
        : [])
    )
  }
  if (report.manifest && !report.manifest.ok) {
    lines.push(
      '',
      `${report.manifest.path} has changed since ${LOCK_FILE} was written: the checks above read an edited manifest.`,
      `  Restore it: git checkout -- ${report.manifest.path}`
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
