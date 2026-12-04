/**
 * The release manifest and the lock file: the two records `pnpm kit:verify` reads, and the one
 * place their formats, their hash rule and their file rules are written down.
 *
 * - **The release manifest**, `packages/kit-tools/release.json`: every file of every sealed package
 *   as the kit shipped it (one sha256 each), each package's digest, and the third-party versions
 *   each package was tested with (from `pnpm-lock.yaml`). It ships inside kit-tools, so it is
 *   available offline and swapped whole by an upgrade. It does not list itself.
 * - **The lock file**, `.rocketflare.lock.json` (a copy only; the kit repository has none): the
 *   manifest's own hash, every package's digest as shipped (and, once patched, as patched), and
 *   the hash of every scaffold file as the copy was born or last upgraded. Written by the rename,
 *   `kit:own` and `kit:upgrade`; `kit:verify --save` rewrites its package half and keeps the rest.
 *
 * **The hash rule.** sha256 of a file's bytes as git stores them, as 64 lowercase hex digits. On a
 * checkout git does not rewrite, those are the bytes on disk; a checkout whose line endings git
 * rewrote (`core.autocrlf`) is refused by `kit:verify`, never silently normalised. A symbolic link
 * hashes as its target path, which is what git stores for one.
 *
 * **A package's digest.** sha256 of its listing, one line per file sorted by path in byte order,
 * each `<hash>  <path>\n` with the path relative to the package: the output of
 * `git ls-files | LC_ALL=C sort | xargs sha256sum` run inside the package.
 *
 * **Which files.** A sealed package is a folder `packages/kit-<name>/`. Its files are those git
 * tracks plus those it would track (untracked and not ignored), or, outside a git checkout, every
 * file found by walking the folder (`WALK_SKIP` left out). Tests, `README.md`, `CLAUDE.md` and
 * `package.json` count like any other file: a copy receives every byte. The manifest itself is the
 * one file left out of its own list; its integrity is the lock's `manifest` hash.
 *
 * **Formats.** Both files carry `format` (an integer, 1 today). A reader accepts any key it does not
 * know; a change that alters the meaning of an existing key raises `format`, and an older reader
 * refuses a newer format rather than guess. Keys are written in a fixed order and maps sorted by
 * key, so two runs over the same tree write identical bytes on any platform.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { formatJson } from '../repository/json-format.mjs'

/** The format both files are written in; a reader refuses a higher one. */
export const FORMAT = 1
export const HASH_ALGORITHM = 'sha256'

export const PACKAGES_DIR = 'packages'
/** A sealed package's folder name under `packages/`. */
export const SEALED_PACKAGE_RE = /^kit-[a-z0-9]+(?:-[a-z0-9]+)*$/
export const RELEASE_MANIFEST = 'packages/kit-tools/release.json'
export const LOCK_FILE = '.rocketflare.lock.json'
export const KIT_MANIFEST = '.rocketflare.json'
/** Where `kit:own <package> patch --save` writes a package's patch: `patches/<package>.patch`. */
export const PATCHES_DIR = 'patches'

/** Folders and files a walk without git leaves out: what the kit's `.gitignore` ignores there. */
export const WALK_SKIP = Object.freeze([
  'node_modules',
  'dist',
  '.wrangler',
  'coverage',
  '.turbo',
  '.DS_Store',
])

/**
 * The files a command generates from the app's own source and configuration. An upgrade never
 * compares or copies them: it runs their commands after it has written the rest (`plugin-api-doc`,
 * `unit-doors`, `pnpm types`), so they are not scaffold either.
 */
export const GENERATED_FILES = Object.freeze([
  'apps/web/worker-configuration.d.ts',
  'apps/web/src/units/public-functions.json',
  'docs/plugin-api.md',
  'docs/plugin-surface.json',
])

/**
 * The files outside the sealed packages that are not scaffold, each because the copy owns it from
 * birth as a record, not as kit code: the copy's own manifest and lock, the dependency lockfile
 * pnpm writes, its `CHANGELOG.md` (the rename starts it empty: the app's own releases), the app's
 * migration journal (a release never changes one: `db:generate` writes the app's next migration),
 * the app's recorded patches, and the generated files above.
 */
export const SCAFFOLD_EXCLUDED = Object.freeze({
  files: [KIT_MANIFEST, LOCK_FILE, 'pnpm-lock.yaml', 'CHANGELOG.md', ...GENERATED_FILES],
  prefixes: ['apps/web/migrations/', `${PATCHES_DIR}/`],
})

/**
 * True when `rel` is scaffold by the rule: outside the sealed packages and not excluded above.
 * Whether the app took the file from the kit is a separate question (the upgrader asks the release).
 */
export function isScaffoldPath(rel) {
  if (sealedPackageOf(rel)) return false
  if (SCAFFOLD_EXCLUDED.files.includes(rel)) return false
  return !SCAFFOLD_EXCLUDED.prefixes.some(prefix => rel.startsWith(prefix))
}

const MANIFEST_PURPOSE =
  'The sealed packages as this kit release shipped them: read by `pnpm kit:verify`, replaced whole by an upgrade. Generated: never edit it.'
const LOCK_PURPOSE =
  'This app as it was born or last upgraded: the release manifest it verifies against, its packages as shipped or patched, its scaffold files as born. Written by the rename, `kit:own` and `kit:upgrade`: never edit it.'

// ------------------------------------------------------------------ hashing

/** sha256 of `bytes`, 64 lowercase hex digits. */
export function hashBytes(bytes) {
  return createHash(HASH_ALGORITHM).update(bytes).digest('hex')
}

/** The hash of one path by the rule above, or null when it is not a file or a link. */
export function hashPath(abs) {
  let st
  try {
    st = lstatSync(abs)
  } catch {
    return null
  }
  if (st.isSymbolicLink()) return hashBytes(Buffer.from(readlinkSync(abs), 'utf8'))
  if (!st.isFile()) return null
  return hashBytes(readFileSync(abs))
}

/** Byte-order comparison of two paths (`LC_ALL=C sort`), the one order every list is written in. */
export function byteOrder(a, b) {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
}

/** `{ [path]: hash }` with its keys in byte order. */
export function sortedHashes(hashes) {
  const out = {}
  for (const key of Object.keys(hashes).sort(byteOrder)) out[key] = hashes[key]
  return out
}

/** A package's digest: sha256 of its `<hash>  <path>\n` listing in byte order. */
export function packageDigest(files) {
  const listing = Object.keys(files)
    .sort(byteOrder)
    .map(file => `${files[file]}  ${file}\n`)
    .join('')
  return hashBytes(Buffer.from(listing, 'utf8'))
}

// ------------------------------------------------------------------ listing

/** `{ id, file }` for a repository path inside a sealed package, else null. */
export function sealedPackageOf(rel) {
  const parts = rel.replaceAll('\\', '/').split('/')
  if (parts.length < 3 || parts[0] !== PACKAGES_DIR || !SEALED_PACKAGE_RE.test(parts[1])) {
    return null
  }
  return { id: parts[1], file: parts.slice(2).join('/') }
}

/**
 * True when `root` is the top of a git work tree (`.git` there: a folder, or a worktree's file).
 * A tree with no `.git` is listed by a walk.
 */
export function isGitCheckout(root) {
  return existsSync(path.join(root, '.git'))
}

/** Every file git tracks or would track under `prefix` (all of them when null). */
function gitFiles(root, prefix = null) {
  const args = [
    '-c',
    'core.quotePath=false',
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
  ]
  if (prefix) args.push('--', prefix)
  const out = execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  return [...new Set(out.split('\0').filter(Boolean))]
}

function walk(absDir, relDir, out) {
  let entries
  try {
    entries = readdirSync(absDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (WALK_SKIP.includes(entry.name) || /\.(?:tsbuildinfo|log)$/.test(entry.name)) continue
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name
    if (entry.isDirectory()) walk(path.join(absDir, entry.name), rel, out)
    else if (entry.isFile() || entry.isSymbolicLink()) out.push(rel)
  }
}

/**
 * The files under `prefix` git ignores, less what a walk leaves out (`WALK_SKIP`, `*.tsbuildinfo`,
 * `*.log`):
 * an ignored folder is listed whole by a walk.
 */
function ignoredFiles(root, prefix) {
  const out = execFileSync(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'ls-files',
      '-z',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
      '--',
      prefix,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }
  )
  const files = []
  for (const entry of out.split('\0').filter(Boolean)) {
    const rel = entry.replace(/\/$/, '')
    const names = rel.split('/')
    if (names.some(n => WALK_SKIP.includes(n)) || /\.(?:tsbuildinfo|log)$/.test(rel)) continue
    if (!entry.endsWith('/')) {
      files.push(rel)
      continue
    }
    const inside = []
    walk(path.join(root, rel), '', inside)
    for (const file of inside) files.push(`${rel}/${file}`)
  }
  return files
}

/** The sealed package folders present under `packages/`, sorted. */
export function sealedPackageFolders(root) {
  const dir = path.join(root, PACKAGES_DIR)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && SEALED_PACKAGE_RE.test(e.name))
    .map(e => e.name)
    .sort(byteOrder)
}

/**
 * The files of every sealed package present in the tree: `{ lister, packages: { [id]: string[] } }`,
 * each list package-relative, existing on disk, in byte order, the release manifest left out.
 * `lister` is `git` in a git checkout, else `walk` (or forced by `options.lister`). `ignored: true`
 * adds what git ignores there, less build output and dependencies, so git lists what a walk
 * would: verification wants it, a release manifest (what the tag holds) does not.
 */
export function listSealedFiles(root, options = {}) {
  let lister = options.lister ?? (isGitCheckout(root) ? 'git' : 'walk')
  let listed = null
  if (lister === 'git') {
    try {
      listed = gitFiles(root, `${PACKAGES_DIR}/`)
    } catch {
      lister = 'walk' // no git on this machine, or `.git` it cannot read
    }
  }
  const folders = sealedPackageFolders(root)
  const packages = Object.fromEntries(folders.map(id => [id, []]))
  const manifestRel = sealedPackageOf(RELEASE_MANIFEST)
  const add = rel => {
    const placed = sealedPackageOf(rel)
    if (!placed || !(placed.id in packages)) return
    if (placed.id === manifestRel.id && placed.file === manifestRel.file) return
    packages[placed.id].push(placed.file)
  }
  if (listed && options.ignored) {
    try {
      listed = [...listed, ...ignoredFiles(root, `${PACKAGES_DIR}/`)]
    } catch {}
  }
  if (listed) {
    for (const rel of listed) {
      // In the index but gone from disk (a deleted file): not part of the tree.
      try {
        lstatSync(path.join(root, rel))
      } catch {
        continue
      }
      add(rel)
    }
  } else {
    for (const id of folders) {
      const out = []
      walk(path.join(root, PACKAGES_DIR, id), '', out)
      for (const file of out) add(`${PACKAGES_DIR}/${id}/${file}`)
    }
  }
  for (const id of folders) packages[id].sort(byteOrder)
  return { lister, packages }
}

/** `{ [id]: { [file]: hash } }` for a listing from `listSealedFiles`. */
export function hashSealedFiles(root, listing) {
  const out = {}
  for (const [id, files] of Object.entries(listing.packages)) {
    const hashes = {}
    for (const file of files) {
      const hash = hashPath(path.join(root, PACKAGES_DIR, id, file))
      if (hash !== null) hashes[file] = hash
    }
    out[id] = hashes
  }
  return out
}

// ------------------------------------------------------------------ dependencies

/** `1.0.4(zod@4.6.7)` → `1.0.4`: the peer suffix depends on the rest of the app, not the package. */
function bareVersion(version) {
  const paren = version.indexOf('(')
  return paren === -1 ? version : version.slice(0, paren)
}

const unquote = s => s.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1')

/**
 * The third-party entries `pnpm-lock.yaml` resolves for each importer under `packages/`:
 * `{ [importer path]: { [name]: { version, section } } }`, `section` being `dependencies`,
 * `devDependencies` or `optionalDependencies`, workspace links left out. Null when there is no
 * lockfile. A line scanner over the `importers:` block, which every pnpm 9 and 10 lockfile writes
 * in this shape; a full YAML parse of a 240 KB file would cost more than the rest of `kit:verify`.
 */
export function lockfileEntries(root) {
  const file = path.join(root, 'pnpm-lock.yaml')
  if (!existsSync(file)) return null
  const lines = readFileSync(file, 'utf8').split('\n')
  const importers = {}
  let inImporters = false
  let importer = null
  let section = null
  let name = null
  for (const line of lines) {
    if (!inImporters) {
      if (line === 'importers:') inImporters = true
      continue
    }
    if (line === '') continue
    if (!line.startsWith(' ')) break // the next top-level key
    const indent = line.length - line.trimStart().length
    const text = line.trim()
    if (indent === 2) {
      importer = unquote(text.replace(/:$/, ''))
      importers[importer] ??= {}
      section = null
    } else if (indent === 4) {
      const m = /^(dependencies|devDependencies|optionalDependencies):$/.exec(text)
      section = m ? m[1] : null
    } else if (indent === 6 && section) {
      name = unquote(text.replace(/:$/, ''))
    } else if (indent === 8 && section && name && text.startsWith('version: ')) {
      const version = unquote(text.slice('version: '.length).trim())
      if (!/^(link|file|workspace):/.test(version)) {
        importers[importer][name] = { version: bareVersion(version), section }
      }
    }
  }
  return importers
}

/** `{ [importer path]: { [name]: version } }`: `lockfileEntries` without the sections. */
export function lockfileImporters(root) {
  const entries = lockfileEntries(root)
  if (entries === null) return null
  return Object.fromEntries(
    Object.entries(entries).map(([importer, deps]) => [
      importer,
      Object.fromEntries(Object.entries(deps).map(([name, e]) => [name, e.version])),
    ])
  )
}

/**
 * One package's resolved third-party versions, split the way `kit:verify` checks them:
 * `dependencies` is what the package needs at run time in any app (its `dependencies`, its
 * `optionalDependencies` and its `peerDependencies`, a peer at the version the release resolved and
 * tested it with), `devDependencies` the rest (its test runner, its compiler, the types it builds
 * with), which matter only where the app runs the package's own tests.
 * @param {Record<string, { version: string, section: string }>} entries the package's importer
 * @param {string[]} peers the names in its `package.json` `peerDependencies`
 */
export function splitDependencies(entries, peers = []) {
  const dependencies = {}
  const devDependencies = {}
  for (const [name, entry] of Object.entries(entries ?? {})) {
    const runtime = entry.section !== 'devDependencies' || peers.includes(name)
    ;(runtime ? dependencies : devDependencies)[name] = entry.version
  }
  return {
    dependencies: sortedHashes(dependencies),
    devDependencies: sortedHashes(devDependencies),
  }
}

// ------------------------------------------------------------------ the release manifest

function readJson(abs) {
  return JSON.parse(readFileSync(abs, 'utf8'))
}

/**
 * The release manifest for the tree at `root` (the kit repository): every sealed package's files,
 * digest, name, version and resolved third-party versions, and the kit's name and version from
 * `.rocketflare.json`. Throws when a package has no `package.json`.
 */
export function buildReleaseManifest(root, options = {}) {
  const kit = readJson(path.join(root, KIT_MANIFEST)).kit ?? {}
  const listing = options.listing ?? listSealedFiles(root, options)
  const hashes = hashSealedFiles(root, listing)
  const ids = Object.keys(hashes).sort(byteOrder)
  const entries = lockfileEntries(root) ?? {}
  const packages = {}
  for (const id of ids) {
    const pkgJson = path.join(root, PACKAGES_DIR, id, 'package.json')
    if (!existsSync(pkgJson)) throw new Error(`${PACKAGES_DIR}/${id} has no package.json`)
    const pkg = readJson(pkgJson)
    const files = sortedHashes(hashes[id])
    const peers = Object.keys(pkg.peerDependencies ?? {})
    packages[id] = {
      name: pkg.name,
      version: pkg.version,
      digest: packageDigest(files),
      ...splitDependencies(entries[`${PACKAGES_DIR}/${id}`], peers),
      files,
    }
  }
  return {
    $purpose: MANIFEST_PURPOSE,
    format: FORMAT,
    hash: HASH_ALGORITHM,
    kit: { name: kit.name ?? null, version: kit.version ?? null },
    packages,
  }
}

/** The manifest's bytes as written: Biome's JSON layout, a trailing newline. */
export function formatReleaseManifest(manifest) {
  return formatJson(manifest)
}

/**
 * Read a JSON record written in one of these formats: `{ value, text }`, or
 * `{ error: 'missing' | 'unreadable' | 'format', message }`.
 */
function readRecord(abs, label) {
  if (!existsSync(abs)) return { error: 'missing', message: `${label} is missing` }
  let text
  let value
  try {
    text = readFileSync(abs, 'utf8')
    value = JSON.parse(text)
  } catch (err) {
    return {
      error: 'unreadable',
      message: `${label} cannot be read: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { error: 'unreadable', message: `${label} is not a JSON object` }
  }
  if (!Number.isInteger(value.format) || value.format < 1) {
    return { error: 'unreadable', message: `${label} has no format number` }
  }
  if (value.format > FORMAT) {
    return {
      error: 'format',
      message: `${label} is format ${value.format}, newer than this kit-tools reads (${FORMAT})`,
    }
  }
  if (value.hash !== HASH_ALGORITHM) {
    return { error: 'unreadable', message: `${label} names hash '${value.hash}', not sha256` }
  }
  return { value, text }
}

/** The release manifest at `root`: `{ manifest, text }` or `{ error, message }`. */
export function readReleaseManifest(root) {
  const read = readRecord(path.join(root, RELEASE_MANIFEST), RELEASE_MANIFEST)
  if ('error' in read) return read
  const packages = read.value.packages
  if (packages === null || typeof packages !== 'object' || Array.isArray(packages)) {
    return { error: 'unreadable', message: `${RELEASE_MANIFEST} has no packages` }
  }
  for (const [id, pkg] of Object.entries(packages)) {
    if (!pkg || typeof pkg.files !== 'object' || pkg.files === null) {
      return { error: 'unreadable', message: `${RELEASE_MANIFEST}: package ${id} has no files` }
    }
  }
  return { manifest: read.value, text: read.text }
}

// ------------------------------------------------------------------ the lock file

/**
 * The scaffold as born: every file git tracks or would track outside the sealed packages, less
 * `SCAFFOLD_EXCLUDED`. The rule, not a list: whatever the release put outside `packages/kit-*`
 * that the app now owns, docs, tests and examples included. Sorted in byte order.
 */
export function scaffoldFiles(root) {
  return gitFiles(root).filter(isScaffoldPath).sort(byteOrder)
}

/**
 * The hash a scaffold file is recorded under: its bytes, except that the root `package.json`'s
 * top-level `version` is read as `0.0.0`. The app numbers its own releases there (the rename starts
 * it at 0.1.0), and a version bump is not a change to the kit's file.
 */
export function scaffoldHash(rel, bytes) {
  if (rel !== 'package.json') return hashBytes(bytes)
  const text = Buffer.from(bytes).toString('utf8')
  return hashBytes(
    Buffer.from(
      text.replace(/^(\s*"version"\s*:\s*")[^"]*"/m, (_, head) => `${head}0.0.0"`),
      'utf8'
    )
  )
}

/** `{ [path]: hash }` for the scaffold files that exist (a staged deletion is left out). */
export function hashScaffold(root, files = scaffoldFiles(root)) {
  const out = {}
  for (const rel of files) {
    const abs = path.join(root, rel)
    let st
    try {
      st = lstatSync(abs)
    } catch {
      continue
    }
    if (st.isSymbolicLink()) out[rel] = hashBytes(Buffer.from(readlinkSync(abs), 'utf8'))
    else if (st.isFile()) out[rel] = scaffoldHash(rel, readFileSync(abs))
  }
  return sortedHashes(out)
}

/**
 * A lock: the release it verifies against (`manifestText`, the manifest's bytes), the package half
 * (`packages`: `{ [id]: { shipped, patched? } }`) and the scaffold half (`scaffold`). Keys a later
 * kit-tools wrote and this one does not know survive in `extra`.
 */
export function buildLock({ manifest, manifestText, packages, scaffold, extra = {} }) {
  const known = ['$purpose', 'format', 'hash', 'kit', 'manifest', 'packages', 'scaffold']
  const kept = Object.fromEntries(Object.entries(extra).filter(([key]) => !known.includes(key)))
  const ordered = {}
  for (const id of Object.keys(packages).sort(byteOrder)) {
    const { shipped, patched, ...rest } = packages[id]
    ordered[id] = { shipped, ...(patched ? { patched } : {}), ...rest }
  }
  return {
    $purpose: LOCK_PURPOSE,
    format: FORMAT,
    hash: HASH_ALGORITHM,
    kit: { version: manifest.kit?.version ?? null },
    manifest: hashBytes(Buffer.from(manifestText, 'utf8')),
    packages: ordered,
    scaffold: sortedHashes(scaffold),
    ...kept,
  }
}

/** The package half of a lock straight from the manifest: every package as shipped. */
export function shippedPackages(manifest) {
  return Object.fromEntries(
    Object.entries(manifest.packages).map(([id, pkg]) => [id, { shipped: pkg.digest }])
  )
}

export function formatLock(lock) {
  return formatJson(lock)
}

/** The lock at `root`: `{ lock, text }` or `{ error, message }`. */
export function readLock(root) {
  const read = readRecord(path.join(root, LOCK_FILE), LOCK_FILE)
  if ('error' in read) return read
  return { lock: read.value, text: read.text }
}

/**
 * Rewrite the package half of the lock for the packages named, leaving the rest of the lock as it
 * is: `{ [id]: { patched: digest } }` records a saved patch, `{ [id]: { patched: null } }` drops
 * one. What `kit:own` writes after it saves or releases a patch; it never touches the manifest's
 * hash or the scaffold half. `{ written }`, or `{ error, message }` (no lock: nothing written).
 */
export function setLockPackages(root, changes) {
  const read = readLock(root)
  if ('error' in read) return read
  const packages = { ...(read.lock.packages ?? {}) }
  for (const [id, change] of Object.entries(changes)) {
    const next = { ...(packages[id] ?? {}) }
    if (change.patched === null) delete next.patched
    else if (typeof change.patched === 'string') next.patched = change.patched
    packages[id] = next
  }
  const ordered = {}
  for (const id of Object.keys(packages).sort(byteOrder)) {
    const { shipped, patched, ...rest } = packages[id]
    ordered[id] = { shipped, ...(patched ? { patched } : {}), ...rest }
  }
  const text = formatLock({ ...read.lock, packages: ordered })
  if (text !== read.text) writeFileSync(path.join(root, LOCK_FILE), text)
  return { written: text !== read.text ? LOCK_FILE : null }
}

/**
 * The lock a newly renamed copy starts with: every package as shipped, every scaffold file as it
 * stands. Throws when the release manifest cannot be read.
 */
export function bornLock(root) {
  const read = readReleaseManifest(root)
  if ('error' in read) throw new Error(read.message)
  return buildLock({
    manifest: read.manifest,
    manifestText: read.text,
    packages: shippedPackages(read.manifest),
    scaffold: hashScaffold(root),
  })
}

// ------------------------------------------------------------------ .rocketflare.json

/**
 * `.rocketflare.json`'s own format. A file without the field reads as format 1 (the field arrived
 * with 1.0.0). A reader refuses a newer one rather than guess what its keys mean.
 */
export const KIT_MANIFEST_FORMAT = 1

/** Why this kit-tools cannot read `.rocketflare.json` (already parsed) as it stands, or null. */
export function kitManifestProblem(kitManifest) {
  const format = kitManifest?.format
  if (format === undefined) return null
  if (!Number.isInteger(format) || format < 1) {
    return `${KIT_MANIFEST} \`format\` must be a whole number from 1, got ${JSON.stringify(format)}`
  }
  if (format > KIT_MANIFEST_FORMAT) {
    return `${KIT_MANIFEST} is format ${format}, newer than this kit-tools reads (${KIT_MANIFEST_FORMAT}): a later release's tools wrote it, so run those`
  }
  return null
}

/** `.rocketflare.json` at `root`, or null when it is missing or unreadable. */
export function readKitManifest(root) {
  try {
    return readJson(path.join(root, KIT_MANIFEST))
  } catch {
    return null
  }
}

/** The kit repository is the one whose `.rocketflare.json` has `app: null`. */
export function isKitRepository(kitManifest) {
  return kitManifest != null && kitManifest.app == null
}
