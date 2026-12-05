/**
 * `pnpm kit:verify`: is every sealed package what the release shipped? The checks, the report a
 * person or an agent reads, and the lock `--save` writes. `packages/kit-tools/bin/verify.mjs` runs
 * it; the formats and the hash rule are `./release-manifest.mjs`'s.
 *
 * The checks, over `packages/kit-tools/release.json`, the lock, `.rocketflare.json` `ownership`
 * and `patches/`:
 *
 * 1. Every file of every sealed package hashes as shipped: none changed, none missing, none extra.
 * 2. A patched package (`ownership[<id>].mode === 'patch'`) is the shipped package plus
 *    `patches/<id>.patch`. The patch is applied in reverse to the tree and the result must hash as
 *    shipped: the same test as applying it to the shipped bytes, with only the hashes to hand.
 * 3. An ejected package (`mode: 'eject'`) is the app's: skipped. A copied-out file
 *    (`<id>/<path>`, `mode: 'copy-out'`) changes nothing: its package stays sealed.
 * 4. The third-party versions `pnpm-lock.yaml` resolves for each sealed package equal the ones the
 *    release was tested with, except a dependency the app overrides (`.rocketflare.json`
 *    `overrides`, or pnpm's own `overrides` in `pnpm-workspace.yaml`). Patched and ejected packages
 *    are left out: their `package.json` is the app's to change.
 *
 * In a copy the lock's `manifest` hash also guards the manifest itself. In the kit repository
 * there is no lock: the same checks hold the committed manifest to the tree, so a stale manifest
 * fails here. A checkout whose line endings git rewrote cannot be verified and is refused.
 *
 * **Plugin packages** (`packages/plugin-<id>/`) are checked the same way against their own
 * manifest, `packages/plugin-<id>/release.json`, whose hash the lock's `plugins.<id>.manifest`
 * records (`classifyPluginFolders` sorts the folders). A folder with neither a manifest nor a lock
 * row is the app's own plugin: reported as such, never checked. A lock row with no folder, a
 * folder with a manifest and no lock row, a row whose folder has no manifest, a manifest that does
 * not hash as recorded, or one that cannot be read as this plugin's, is a difference. A plugin
 * folder the kit's manifest lists (the vendored example) is the kit's, checked with the kit's.
 *
 * Exit codes: 0 clean, 1 differences, 2 cannot verify (no readable manifest, a newer format, line
 * endings rewritten).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { repoPathProblem } from '../repository/repo-paths.mjs'
import { parseYaml } from '../repository/yaml-lite.mjs'
import { OWNERSHIP_MODES, readOwnership } from './ownership.mjs'
import {
  buildLock,
  byteOrder,
  classifyPluginFolders,
  formatLock,
  hashBytes,
  hashSealedFiles,
  isKitRepository,
  KIT_MANIFEST,
  kitManifestProblem,
  kitPluginRemoved,
  LOCK_FILE,
  listSealedFiles,
  lockfileEntries,
  lockPluginRow,
  orderPluginRow,
  PACKAGES_DIR,
  PATCHES_DIR,
  PLUGIN_RELEASE_FILE,
  packageDigest,
  packageKindOf,
  pluginIdOf,
  pluginPackageId,
  RELEASE_MANIFEST,
  readKitManifest,
  readLock,
  readPluginReleaseManifest,
  readReleaseManifest,
} from './release-manifest.mjs'
import { applyFilePatch, parsePatch } from './unified-diff.mjs'

export { OWNERSHIP_MODES }

/** The JSON report's own format; it rises only when an existing field changes meaning. */
export const REPORT_FORMAT = 1

export const EXIT = Object.freeze({ clean: 0, differences: 1, cannotVerify: 2 })

/** Where seam advice lives, named in every set of ways out. */
const SEAMS = 'docs/CONCEPTS.md §13'

/** Said after every `kit:own` command the report names: they print a plan until `--apply`. */
export const OWN_APPLY_LINE =
  'A `pnpm kit:own` command prints its plan and writes nothing; add `--apply` to carry it out.'

const latin1 = abs => readFileSync(abs).toString('latin1')

/**
 * What the app overrides: `{ recorded: { [name]: version }, pnpm: Set<name> }`. `recorded` is
 * `.rocketflare.json` `overrides` (the version the app chose, with its reason); `pnpm` the names in
 * pnpm's own `overrides` (`pnpm-workspace.yaml`), which pnpm itself enforces.
 */
export function appOverrides(root, overrides) {
  const recorded = {}
  for (const [name, record] of Object.entries(overrides ?? {})) recorded[name] = record.version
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
  return { recorded, pnpm }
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
    if (!(file in tree)) differences.push({ path: rel, kind: 'missing' })
    else if (tree[file] !== shipped[file]) {
      differences.push({
        path: rel,
        kind: onlyLineEndings(path.join(root, rel), shipped[file]) ? 'line-endings' : 'changed',
      })
    }
  }
  for (const file of Object.keys(tree)) {
    if (!(file in shipped))
      differences.push({ path: `${PACKAGES_DIR}/${id}/${file}`, kind: 'extra' })
  }
  return differences.sort((a, b) => byteOrder(a.path, b.path))
}

/**
 * Check 2: one patched package against the shipped package plus its patch. A package opened for a
 * patch whose patch is not saved yet (`patches/<id>.patch` absent) is compared as sealed: equal to
 * the release, it is clean; edited, each difference is an edit the patch does not hold yet.
 */
function comparePatched(root, id, shipped, tree) {
  const patchRel = `${PATCHES_DIR}/${id}.patch`
  const patchAbs = path.join(root, patchRel)
  if (!existsSync(patchAbs)) return compareSealed(root, id, shipped, tree)
  const parsed = parsePatch(latin1(patchAbs))
  if ('error' in parsed) return [{ path: patchRel, kind: 'patch-unreadable', detail: parsed.error }]
  const prefix = `${PACKAGES_DIR}/${id}/`
  const byFile = new Map()
  for (const part of parsed.files) {
    const target = part.newPath ?? part.oldPath
    if (
      !target.startsWith(prefix) ||
      repoPathProblem(target) ||
      (part.oldPath && part.oldPath !== target)
    ) {
      return [
        {
          path: patchRel,
          kind: 'patch-unreadable',
          detail: `it touches ${target}, outside ${prefix} (or renames a file)`,
        },
      ]
    }
    byFile.set(target.slice(prefix.length), part)
  }
  const differences = []
  const files = new Set([...Object.keys(shipped), ...Object.keys(tree)])
  for (const file of [...files].sort(byteOrder)) {
    const rel = `${prefix}${file}`
    const part = byFile.get(file)
    const inShipped = file in shipped
    const inTree = file in tree
    if (!part) {
      if (!inTree) differences.push({ path: rel, kind: 'missing' })
      else if (!inShipped) differences.push({ path: rel, kind: 'extra' })
      else if (tree[file] !== shipped[file]) differences.push({ path: rel, kind: 'changed' })
      continue
    }
    // The patch says what the shipped side and the tree side of this file are.
    if (part.oldPath === null && inShipped) {
      differences.push({
        path: rel,
        kind: 'changed',
        detail: 'the patch adds a file the release has',
      })
      continue
    }
    if (part.newPath === null && inTree) {
      differences.push({ path: rel, kind: 'extra', detail: 'the patch deletes this file' })
      continue
    }
    if (part.newPath !== null && !inTree) {
      differences.push({
        path: rel,
        kind: 'missing',
        detail: 'the patch changes or adds this file',
      })
      continue
    }
    const now = inTree ? latin1(path.join(root, rel)) : ''
    const back = applyFilePatch(now, part, { reverse: true })
    if ('error' in back) {
      differences.push({
        path: rel,
        kind: 'changed',
        detail: `the patch does not match: ${back.error}`,
      })
      continue
    }
    const expected = inShipped ? shipped[file] : null
    const result =
      back.text === '' && expected === null ? null : hashBytes(Buffer.from(back.text, 'latin1'))
    if (result !== expected) {
      differences.push({
        path: rel,
        kind: 'changed',
        detail: 'differs from the shipped file plus the patch',
      })
    }
  }
  return differences
}

/**
 * Run every check over the tree at `root`. Returns the report object (`--json` prints it as is):
 * `{ format, mode, status, exitCode, release, lister, checked, packages, dependencies, manifest,
 * notes, error? }`, and `patchedDigests` for `--save` (not part of the report).
 */
export function verifyTree(root, options = {}) {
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
          ? `${RELEASE_MANIFEST} is missing, so nothing can be checked. It ships with the kit; if kit-tools was ejected and the file removed or edited, this app has left the release's checks.`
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
  const plugins = mode === 'app' ? classifyPluginFolders(root, { kitIds, lock }) : null
  // Installed plugins: a folder sealed by a row or a manifest, and a row whose folder is gone.
  const pluginIds = [
    ...new Set([
      ...(plugins?.sealed ?? []),
      ...Object.keys(lock?.plugins ?? {}).map(pluginPackageId),
    ]),
  ].filter(id => !kitIds.includes(id))
  const ownership = readOwnership(kitManifest, {
    packages: mode === 'kit' ? null : [...kitIds, ...pluginIds],
  })
  if (ownership.problems.length > 0) {
    return {
      ...base,
      status: 'cannot-verify',
      exitCode: EXIT.cannotVerify,
      error: `.rocketflare.json \`ownership\` or \`overrides\` is malformed, so what the app owns is unknown:\n  ${ownership.problems.join('\n  ')}`,
    }
  }
  // Files git ignores count too: an ignored module beside a sealed one can shadow it (`x.ts` is
  // resolved before `x.tsx`), and only build output and dependencies are left out.
  const listing = listSealedFiles(root, { ignored: true, ...options })
  const hashes = hashSealedFiles(root, listing)
  const packages = []
  const patchedDigests = {}
  /** Each checked package's release record, for check 4 and `--save`. */
  const shippedOf = {}
  let files = 0
  /** Checks 1 to 3 over one package `id` whose release record is `shipped`. */
  const checkPackage = (id, shipped, extra) => {
    const record = ownership.packages[id]
    const state =
      record?.mode === 'eject' ? 'ejected' : record?.mode === 'patch' ? 'patched' : 'sealed'
    if (state === 'ejected') {
      packages.push({ id, ...extra, state, files: 0, differences: [] })
      return
    }
    if (!(id in hashes)) {
      packages.push({
        id,
        ...extra,
        state: state === 'patched' ? 'patched' : 'missing',
        files: 0,
        differences: [{ path: `${PACKAGES_DIR}/${id}`, kind: 'package-missing' }],
      })
      return
    }
    shippedOf[id] = shipped
    const tree = hashes[id]
    files += Object.keys(tree).length
    const entry = { id, ...extra, state, files: Object.keys(tree).length }
    if (state === 'patched') {
      entry.patch = existsSync(path.join(root, PATCHES_DIR, `${id}.patch`)) ? 'saved' : 'none'
      // Files the release does not list: a saved patch adds them, and check 2 holds each to it.
      entry.added = Object.keys(tree).filter(file => !(file in shipped.files)).length
    }
    entry.differences =
      state === 'patched'
        ? comparePatched(root, id, shipped.files, tree)
        : compareSealed(root, id, shipped.files, tree)
    if (state === 'patched' && entry.differences.length === 0) {
      patchedDigests[id] = entry.patch === 'saved' ? packageDigest(tree) : null
      if (entry.patch === 'none') {
        base.notes.push(
          `${id} is open for a patch with nothing saved yet: it is still the release's bytes. Edit it, then \`pnpm kit:own ${id} patch --save\`, or give it back with \`pnpm kit:own ${id} release\`.`
        )
      }
    }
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
    if (ownership.packages[id]?.mode === 'eject') {
      packages.push({ id, ...extra, state: 'ejected', files: 0, differences: [] })
      continue
    }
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
            : `${KIT_MANIFEST} records plugin ${pluginId} as installed from a release, and its release manifest and ${LOCK_FILE} row are both gone: reinstall it (pnpm plugin remove, then pnpm plugin add) or eject it (pnpm kit:own ${id} eject)`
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
  if (mode === 'kit') {
    for (const key of Object.keys(ownership.records)) {
      if (!(key.split('/')[0] in manifest.packages))
        base.notes.push(`ownership of ${key}: no such package in this release`)
    }
  }

  // Check 4: the resolved third-party versions.
  const dependencies = checkDependencies(root, shippedOf, packages, ownership.overrides, base.notes)

  // The manifest's own integrity, in a copy: the lock recorded its hash. Once kit-tools is ejected
  // the manifest is the app's own file, so a new hash is a note, and `--save` records it.
  let manifestCheck = null
  if (mode === 'app') {
    if (!lock) {
      base.notes.push(`${LOCK_FILE} is missing: the release manifest's own hash is not checked`)
    } else {
      const now = hashBytes(Buffer.from(manifestText, 'utf8'))
      const owned = ownership.packages['kit-tools']?.mode === 'eject'
      manifestCheck = {
        path: RELEASE_MANIFEST,
        ok: lock.manifest === now || owned,
        expected: lock.manifest ?? null,
        actual: now,
      }
      if (owned && lock.manifest !== now) {
        base.notes.push(
          `${RELEASE_MANIFEST} has changed since ${LOCK_FILE} was written, and kit-tools is ejected, so it is the app's: \`pnpm kit:verify --save\` records it.`
        )
      }
    }
  }

  const all = packages.flatMap(p => p.differences)
  const lineEndings = all.filter(d => d.kind === 'line-endings').length
  const differ = all.length > 0 || dependencies.length > 0 || (manifestCheck && !manifestCheck.ok)
  const status = lineEndings > 0 ? 'cannot-verify' : differ ? 'differences' : 'clean'
  const report = {
    ...base,
    status,
    exitCode: lineEndings > 0 ? EXIT.cannotVerify : differ ? EXIT.differences : EXIT.clean,
    release: { name: manifest.kit?.name ?? null, version: manifest.kit?.version ?? null },
    lister: listing.lister,
    checked: {
      packages: packages.filter(p => p.state !== 'ejected' && p.state !== 'app-owned').length,
      files,
    },
    packages,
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
  Object.defineProperty(report, 'patchedDigests', { value: patchedDigests, enumerable: false })
  Object.defineProperty(report, 'manifestText', { value: manifestText, enumerable: false })
  Object.defineProperty(report, 'releaseManifest', { value: manifest, enumerable: false })
  Object.defineProperty(report, 'lock', { value: lock, enumerable: false })
  return report
}

/**
 * Check 4. A sealed package's run-time dependencies (a plugin package's from its own manifest) (its `dependencies`, optional and peer ones,
 * as the manifest's `dependencies` records them) must resolve to the release's versions: they are
 * what its code runs on in this app. Its `devDependencies` (test runner, compiler, types) are not
 * checked, since a sealed package's tests do not run here; a patched package's are, because they
 * do, unless the patch changes its `package.json`, which makes its dependencies the app's. An
 * ejected package is the app's. A name `.rocketflare.json` `overrides` records passes at exactly
 * the version recorded; a name in pnpm's own `overrides` passes at whatever pnpm resolves.
 */
function checkDependencies(root, shippedOf, packages, overrides, notes) {
  const entries = lockfileEntries(root)
  if (entries === null) {
    return [{ package: null, name: null, expected: null, actual: null, kind: 'lockfile-missing' }]
  }
  const { recorded, pnpm } = appOverrides(root, overrides)
  const out = []
  for (const pkg of packages) {
    if (pkg.state !== 'sealed' && pkg.state !== 'patched') continue
    const shipped = shippedOf[pkg.id]
    if (!shipped) continue
    const resolved = entries[`${PACKAGES_DIR}/${pkg.id}`] ?? {}
    const groups = [['dependencies', shipped.dependencies ?? {}]]
    if (pkg.state === 'patched') {
      if (patchTouches(root, pkg.id, 'package.json')) {
        notes.push(
          `${pkg.id}'s patch changes its package.json, so its dependencies are the app's: not checked`
        )
        continue
      }
      groups.push(['devDependencies', shipped.devDependencies ?? {}])
    }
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
        if (name in recorded) {
          if (actual === recorded[name]) continue
          out.push({
            package: pkg.id,
            name,
            expected: recorded[name],
            actual,
            kind: 'override',
          })
          continue
        }
        out.push({ package: pkg.id, name, expected: want, actual, kind: 'version', group })
      }
    }
  }
  return out
}

/** True when `patches/<id>.patch` exists and changes `<file>` of the package. */
function patchTouches(root, id, file) {
  const abs = path.join(root, PATCHES_DIR, `${id}.patch`)
  if (!existsSync(abs)) return false
  const parsed = parsePatch(latin1(abs))
  if ('error' in parsed) return false
  const target = `${PACKAGES_DIR}/${id}/${file}`
  return parsed.files.some(f => f.newPath === target || f.oldPath === target)
}

// ------------------------------------------------------------------ ways out

/** The commands that keep or undo a difference in one package, as `{ way, command }` lines. */
export function waysOut(pkg) {
  const id = pkg.id
  const kinds = new Set(pkg.differences.map(d => d.kind))
  const manifestRel = `${PACKAGES_DIR}/${id}/${PLUGIN_RELEASE_FILE}`
  if (kinds.has('unknown-plugin')) {
    return [
      {
        way: 'make it the app’s own plugin (unsealed, never verified)',
        command: `git rm ${manifestRel}`,
      },
      {
        way: 'or remove what was copied in',
        command: `git checkout -- ${PACKAGES_DIR}/${id} && git clean -f -d -- ${PACKAGES_DIR}/${id}`,
      },
    ]
  }
  if (
    kinds.has('manifest-missing') ||
    kinds.has('manifest-changed') ||
    kinds.has('manifest-unreadable')
  ) {
    return [
      { way: 'restore the release manifest', command: `git checkout -- ${manifestRel}` },
      {
        way: 'or take the whole package as yours',
        command: `pnpm kit:own ${id} eject --reason "…"`,
      },
    ]
  }
  if (pkg.state === 'unknown') {
    return [
      {
        way: 'rename it',
        command: `move ${PACKAGES_DIR}/${id} to a name outside packages/kit-* (an app package of your own)`,
      },
    ]
  }
  if (pkg.state === 'missing') {
    return [
      { way: 'restore it', command: `git checkout -- ${PACKAGES_DIR}/${id}` },
      { way: 'take the package as yours', command: `pnpm kit:own ${id} eject --reason "…"` },
    ]
  }
  if (pkg.state === 'patched') {
    const saved = pkg.patch === 'saved'
    const undo = saved
      ? `git checkout -- ${PACKAGES_DIR}/${id} ${PATCHES_DIR}/${id}.patch`
      : `git checkout -- ${PACKAGES_DIR}/${id}`
    return [
      { way: 'save the edits into the patch', command: `pnpm kit:own ${id} patch --save` },
      {
        way: saved ? 'or undo the edits since the patch was saved' : 'or undo them',
        command: kinds.has('extra') ? `${undo} && git clean -f -d -- ${PACKAGES_DIR}/${id}` : undo,
      },
      { way: 'or give the package back to the release', command: `pnpm kit:own ${id} release` },
    ]
  }
  const restore = `git checkout -- ${PACKAGES_DIR}/${id}`
  const clean = `git clean -f -d -- ${PACKAGES_DIR}/${id}`
  const undo = kinds.has('extra')
    ? kinds.has('changed') || kinds.has('missing')
      ? `${restore} && ${clean}`
      : clean
    : restore
  const out = [
    {
      way: kinds.has('extra') ? 'undo it (new files are deleted)' : 'undo the edit',
      command: undo,
    },
  ]
  if (kinds.has('extra')) {
    out.push({
      way: 'or move a new file into the app',
      command: 'move it out of the package, under apps/',
    })
  }
  const modules = pkg.differences
    .filter(d => d.kind === 'changed' && d.path.startsWith(`${PACKAGES_DIR}/${id}/src/`))
    .map(d => d.path.slice(`${PACKAGES_DIR}/`.length))
  for (const piece of modules.slice(0, 5)) {
    out.push({ way: 'copy the module into your app', command: `pnpm kit:own ${piece} copy-out` })
  }
  out.push(
    {
      way: 'record a patch with a reason',
      command: `pnpm kit:own ${id} patch --reason "…", then pnpm kit:own ${id} patch --save`,
    },
    { way: 'take the whole package as yours', command: `pnpm kit:own ${id} eject --reason "…"` }
  )
  return out
}

// ------------------------------------------------------------------ the text report

const KIND_LABEL = {
  changed: 'changed',
  missing: 'missing',
  extra: 'extra',
  'line-endings': 'CRLF',
  'package-missing': 'removed',
  'unknown-package': 'unknown',
  'patch-unreadable': 'bad patch',
  'unknown-plugin': 'unknown',
  'manifest-missing': 'missing',
  'manifest-changed': 'changed',
  'manifest-unreadable': 'bad',
}

const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`

/** The report a person or an agent reads: what differs, where, and the ways out. */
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
  const scope = `${plural(report.checked.files, 'file')} in ${plural(report.checked.packages, 'sealed package')}, listed by ${report.lister}, ${report.ms} ms`
  const ejected = report.packages.filter(p => p.state === 'ejected')
  const kitPackages = report.packages.filter(p => p.kind !== 'plugin')
  const pluginsChecked = report.packages.filter(
    p => p.kind === 'plugin' && (p.state === 'sealed' || p.state === 'patched')
  )
  const appOwned = report.packages.filter(p => p.state === 'app-owned')
  const pluginLabel = p => `${p.id} ${p.plugin?.version ?? '?'}`
  if (
    report.status === 'clean' &&
    kitPackages.length > 0 &&
    kitPackages.every(p => p.state === 'ejected')
  ) {
    lines.push(
      pluginsChecked.length === 0
        ? `kit:verify: every kit package is ejected, so nothing is sealed and nothing is checked: this app has left the kit (${report.ms} ms).`
        : `kit:verify: every kit package is ejected, so this app has left the kit; its plugin packages are still sealed, and each is its own release (${pluginsChecked.map(pluginLabel).join(', ')}) (${scope}).`
    )
  } else if (report.status === 'clean' && pluginsChecked.length > 0) {
    lines.push(
      `kit:verify: clean, every kit package is ${release} and every plugin package its own release (${pluginsChecked.map(pluginLabel).join(', ')}) (${scope}).`
    )
  } else if (report.status === 'clean') {
    lines.push(`kit:verify: clean, every sealed package is ${release} (${scope}).`)
  } else if (report.status === 'cannot-verify') {
    lines.push(`kit:verify: cannot verify (${scope}). ${report.error}`)
    lines.push(
      '  Commit or stash your work, then check the files out again as git stores them:',
      '    git config core.autocrlf false && git rm -r -q --cached packages && git reset -q --hard'
    )
  } else {
    const n = counted.reduce((sum, p) => sum + p.differences.length, 0)
    lines.push(
      `kit:verify: ${plural(n, 'difference')} in ${plural(counted.length, 'sealed package')} from ${release} (${scope}).`
    )
  }
  const patched = report.packages.filter(
    p => p.state === 'patched' && p.patch === 'saved' && p.differences.length === 0
  )
  if (ejected.length + appOwned.length + patched.length > 0) lines.push('')
  for (const pkg of patched) {
    const added = pkg.added ? `, ${plural(pkg.added, 'file')} of them added by it` : ''
    lines.push(
      `${pkg.id}: patched, the release plus ${PATCHES_DIR}/${pkg.id}.patch (${plural(pkg.files, 'file')}${added})`
    )
  }
  for (const pkg of ejected) lines.push(`${pkg.id}: ejected, the app's own (not checked)`)
  for (const pkg of appOwned) {
    lines.push(
      `${pkg.id}: the app's own plugin (no release manifest, no lock row), unsealed (not checked)`
    )
  }
  for (const pkg of counted) {
    const state = {
      sealed: 'sealed',
      patched: 'patched',
      missing: 'sealed',
      unknown: 'not in the release',
    }[pkg.state]
    const of =
      pkg.kind === 'plugin' && pkg.plugin
        ? `, plugin ${pkg.plugin.id} ${pkg.plugin.version ?? '?'}`
        : ''
    lines.push('', `${pkg.id} (${state}${of})`)
    for (const d of pkg.differences) {
      lines.push(
        `  ${(KIND_LABEL[d.kind] ?? d.kind).padEnd(9)} ${d.path}${d.detail ? `: ${d.detail}` : ''}`
      )
    }
    if (report.status === 'cannot-verify') continue
    if (report.mode === 'kit') {
      lines.push(
        '  This is the kit repository: release.json must describe this tree. Regenerate it with the',
        '  maintainer tooling (CONTRIBUTING.md, "The release manifest") and commit it with the change.'
      )
      continue
    }
    const manifestFault = pkg.differences.some(d =>
      ['unknown-plugin', 'manifest-missing', 'manifest-changed', 'manifest-unreadable'].includes(
        d.kind
      )
    )
    if (manifestFault) {
      lines.push(
        `  ${pkg.id} cannot be checked: a plugin package is held to its own release manifest, whose hash ${LOCK_FILE} records. Choose one:`
      )
    } else if (pkg.state === 'sealed' || pkg.state === 'missing') {
      const upgrade = pkg.kind === 'plugin' ? 'a plugin upgrade' : 'an upgrade'
      lines.push(
        `  ${pkg.id} is sealed: every app has the same bytes, and ${upgrade} replaces it whole.`,
        `  First check whether a seam fits (${SEAMS}). Then choose one:`
      )
    } else if (pkg.state === 'patched' && pkg.patch === 'none') {
      lines.push(
        `  ${pkg.id} is open for a patch, and these edits are not saved yet: ${PATCHES_DIR}/${pkg.id}.patch does not exist.`
      )
    } else if (pkg.state === 'patched') {
      lines.push(
        `  ${pkg.id} is patched: it must equal the shipped package plus ${PATCHES_DIR}/${pkg.id}.patch.`
      )
    }
    for (const way of waysOut(pkg)) lines.push(`    ${way.way}: ${way.command}`)
    if (pkg.state !== 'unknown') lines.push(`  ${OWN_APPLY_LINE}`)
  }
  if (report.manifest && !report.manifest.ok) {
    lines.push(
      '',
      `${report.manifest.path} has changed since ${LOCK_FILE} was written: the checks above read an edited manifest.`,
      `  Restore it: git checkout -- ${report.manifest.path}`
    )
  }
  if (report.dependencies.length > 0) {
    lines.push('', 'dependencies (pnpm-lock.yaml)')
    for (const d of report.dependencies) {
      if (d.kind === 'lockfile-missing') {
        lines.push('  pnpm-lock.yaml is missing: run `pnpm install` and commit the lockfile')
        continue
      }
      if (d.kind === 'override') {
        lines.push(
          `  ${d.package}: ${d.name} ${d.actual ?? '(absent)'}, but .rocketflare.json \`overrides\` records ${d.expected}`
        )
        continue
      }
      const dev =
        d.group === 'devDependencies'
          ? ' (a devDependency: this patched package runs its tests here)'
          : ''
      lines.push(
        `  ${d.package}: ${d.name} ${d.actual ?? '(absent)'}, the release has ${d.expected ?? '(none)'}${dev}`
      )
    }
    const versions = report.dependencies.filter(d => d.kind === 'version')
    if (versions.length > 0) {
      lines.push(
        '  The release was tested with its versions. Resolve each to the release’s without changing the',
        "  package's package.json (pnpm writes the range there; git puts it back, and the lockfile keeps",
        '  the version):'
      )
      for (const d of versions.filter(v => v.expected && v.actual))
        lines.push(`    ${pinCommand(d)}`)
      lines.push(
        '  Or keep the version you have and say why, in .rocketflare.json `overrides`:',
        '  { "<name>": { "version": "<the version you keep>", "reason": "<why>" } }.'
      )
    }
  }
  for (const note of report.notes) lines.push('', `note: ${note}`)
  return lines.join('\n')
}

/**
 * The command that resolves one dependency of a sealed package to the release's version, leaving
 * the package's `package.json` as shipped: `pnpm update` moves the version (and writes the range),
 * `git checkout` restores the range, `pnpm install` keeps the version the lockfile now holds.
 */
export function pinCommand(d) {
  const dir = `${PACKAGES_DIR}/${d.package}`
  return `pnpm --filter ./${dir} update ${d.name}@${d.expected} && git checkout -- ${dir}/package.json && pnpm install`
}

// ------------------------------------------------------------------ --save

/**
 * Rewrite the lock's package half and manifest hash from a clean report, keeping its scaffold
 * half, each plugin row (but its patched digest, the tree's) and any key a later kit-tools wrote. `{ written: path }` or `{ error }`.
 */
export function saveLock(root, report) {
  if (report.mode === 'kit') return { error: 'the kit repository has no lock file' }
  if (report.exitCode !== EXIT.clean)
    return { error: 'the checks do not pass, so there is nothing to record' }
  const existing = readLock(root)
  if ('error' in existing && existing.error !== 'missing') return { error: existing.message }
  const previous = 'error' in existing ? {} : existing.lock
  const packages = {}
  let plugins = previous.plugins
  for (const pkg of report.packages) {
    if (pkg.state === 'unknown' || pkg.state === 'app-owned') continue
    if (pkg.kind === 'plugin') {
      // A plugin's row keeps everything `plugin add` wrote; only its patched digest is the tree's.
      const row = lockPluginRow(previous, pkg.id)
      if (!row || pkg.state === 'ejected') continue
      const { patched: _was, ...rest } = row
      const patched = report.patchedDigests[pkg.id]
      plugins = {
        ...plugins,
        [pkg.plugin.id]: orderPluginRow({ ...rest, ...(patched ? { patched } : {}) }),
      }
      continue
    }
    const shipped = report.releaseManifest.packages[pkg.id].digest
    packages[pkg.id] = {
      shipped,
      ...(report.patchedDigests[pkg.id] ? { patched: report.patchedDigests[pkg.id] } : {}),
    }
  }
  const lock = buildLock({
    manifest: report.releaseManifest,
    manifestText: report.manifestText,
    packages,
    plugins,
    scaffold: previous.scaffold ?? {},
    extra: previous,
  })
  writeFileSync(path.join(root, LOCK_FILE), formatLock(lock))
  return { written: LOCK_FILE }
}
