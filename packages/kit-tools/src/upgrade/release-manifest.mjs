/**
 * The release manifest: the one place its format, its hash rule and its file rules are written
 * down. `pnpm kit:verify` and `pnpm kit:upgrade` read it.
 *
 * - **The release manifest**, `packages/kit-tools/release.json`: every file of every sealed package
 *   as the kit shipped it (one sha256 each), each package's digest, and the third-party versions
 *   each package was tested with (from `pnpm-lock.yaml`). It ships inside kit-tools, so it is
 *   available offline and swapped whole by an upgrade. It does not list itself.
 * - **No lock.** A copy keeps no record of its own state: an upgrade compares the app with the
 *   release it is on (`.rocketflare.json` `kit.version`), fetched and verified. The
 *   `.rocketflare.lock.json` a 1.0–1.5 release wrote is read once, by the upgrade that deletes it
 *   (`./legacy-lock.mjs`).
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
 * **Which files.** A sealed package is a folder `packages/kit-<name>/` or `packages/plugin-<id>/`
 * (`SEALED_PACKAGE_RE`). Its files are those git
 * tracks plus those it would track (untracked and not ignored), or, outside a git checkout, every
 * file found by walking the folder (`WALK_SKIP` left out). Tests, `README.md`, `CLAUDE.md` and
 * `package.json` count like any other file: a copy receives every byte. The manifest itself is the
 * one file left out of its own list; `kit:verify` holds its `kit.version` to `.rocketflare.json`'s.
 *
 * **Plugin packages.** A plugin's engine is a sealed package too, `packages/plugin-<id>/`, released
 * on the plugin's own clock: it carries its own manifest (`packages/plugin-<id>/release.json`, the
 * same format with a `plugin` key, `buildPluginRelease`), and `.rocketflare.json` records each
 * installed one as a surface. A plugin folder the kit's manifest lists (the vendored example) is
 * the kit's. A plugin folder with neither a manifest nor an installed-plugin record is the app's
 * own plugin: unsealed, never verified (`classifyPluginFolders`); so is one with a manifest that
 * `.rocketflare.json` records as the app's own (`plugin convert` writes the manifest).
 *
 * **Formats.** The manifest carries `format` (an integer, 1 today). A reader accepts any key it
 * does not know; a change that alters the meaning of an existing key raises `format`, and an older reader
 * refuses a newer format rather than guess. Keys are written in a fixed order and maps sorted by
 * key, so two runs over the same tree write identical bytes on any platform.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import path from 'node:path'
import { packageScaffoldRoots } from '../plugins/convert/places.mjs'
import { formatJson } from '../repository/json-format.mjs'
import { isKitRepository } from '../repository/kit-repository.mjs'
import { repoPathProblem, writePathProblem } from '../repository/repo-paths.mjs'
import { PACKAGE_KINDS } from '../repository/source-roots.mjs'
import { LEGACY_LOCK_FILE } from './legacy-lock.mjs'

/** The format both files are written in; a reader refuses a higher one. */
export const FORMAT = 1
export const HASH_ALGORITHM = 'sha256'

export const PACKAGES_DIR = 'packages'
/**
 * A sealed package id, which is its folder name under `packages/`: a kind's prefix (`kit-`, the
 * kit's blocks; `plugin-`, a plugin's engine) and a name, lowercase words joined by `-`. The one
 * definition: `kit:verify`, the upgrader, the guard, the test tiers and the rename all read it, through `sealedPackageOf` and `packageKindOf` where they can.
 */
export const SEALED_PACKAGE_RE = new RegExp(
  `^(?:${Object.values(PACKAGE_KINDS).join('|')})[a-z0-9]+(?:-[a-z0-9]+)*$`
)
export const RELEASE_MANIFEST = 'packages/kit-tools/release.json'
/**
 * A plugin package's own release manifest, at the package's root (`packages/plugin-<id>/release.json`),
 * in the kit manifest's format with a `plugin` key in place of `kit`. Like the kit's, it is the
 * one file left out of its own list.
 */
export const PLUGIN_RELEASE_FILE = 'release.json'
/** Inside a plugin package, the folder whose files are laid into the app: `scaffold/<app path>`. */
export const PLUGIN_SCAFFOLD_DIR = 'scaffold'
export const KIT_MANIFEST = '.rocketflare.json'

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
])

/** Folders a command generates whole, like `GENERATED_FILES`: the kit SDK's and test kit's references (`plugin-api-doc`). */
export const GENERATED_DIRS = Object.freeze(['docs/kit-sdk/', 'docs/kit-testkit/'])

/**
 * The generated files inside a kit package. They are in the release manifest like any package
 * file, but an upgrade takes the release's whole and never merges one: an app's differs only
 * because it edited the source, and the command after the writes (`plugin-api-doc`) rebuilds it.
 */
export const GENERATED_PACKAGE_FILES = Object.freeze(['packages/kit-tools/plugin-surface.json'])

/** Generated files a later release writes elsewhere: an upgrade deletes the old one, edited or not. */
export const MOVED_GENERATED_FILES = Object.freeze(['docs/plugin-surface.json'])

/**
 * The files outside the sealed packages that are not scaffold, each because the copy owns it from
 * birth as a record, not as kit code: the copy's own manifest and lock, the dependency lockfile
 * pnpm writes, its `CHANGELOG.md` (the rename starts it empty: the app's own releases), its
 * `README.md` (the app describes itself: the first build writes it, `src/map/map-lib.mjs`), the app's
 * migration journal (a release never changes one: `db:generate` writes the app's next migration),
 * and the generated files and folders above.
 */
export const SCAFFOLD_EXCLUDED = Object.freeze({
  files: [
    KIT_MANIFEST,
    LEGACY_LOCK_FILE,
    'pnpm-lock.yaml',
    'CHANGELOG.md',
    'README.md',
    ...GENERATED_FILES,
  ],
  prefixes: ['apps/web/migrations/', ...GENERATED_DIRS],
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
  'The kit packages as this kit release shipped them: read by `pnpm kit:verify`, and by `kit:upgrade`, which merges a file the app edited. Generated: never edit it.'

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

/** `kit` or `plugin` for a sealed package id (`kit-ui`, `plugin-orders`), else null. */
export function packageKindOf(id) {
  if (typeof id !== 'string' || !SEALED_PACKAGE_RE.test(id)) return null
  for (const [kind, prefix] of Object.entries(PACKAGE_KINDS)) if (id.startsWith(prefix)) return kind
  return null
}

/** The plugin id of a plugin package id (`plugin-orders` → `orders`), else null. */
export function pluginIdOf(id) {
  return packageKindOf(id) === 'plugin' ? id.slice(PACKAGE_KINDS.plugin.length) : null
}

/** The package id of a plugin (`orders` → `plugin-orders`). */
export function pluginPackageId(pluginId) {
  return `${PACKAGE_KINDS.plugin}${pluginId}`
}

/**
 * The file inside a sealed package that is its own release manifest, package-relative, or null:
 * kit-tools carries the kit's, a plugin package its own. That file is never in a file list.
 */
export function ownManifestOf(id) {
  if (id === 'kit-tools') return RELEASE_MANIFEST.slice(`${PACKAGES_DIR}/kit-tools/`.length)
  return packageKindOf(id) === 'plugin' ? PLUGIN_RELEASE_FILE : null
}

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
 * each list package-relative, existing on disk, in byte order, each package's own release manifest
 * left out (`ownManifestOf`).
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
  const add = rel => {
    const placed = sealedPackageOf(rel)
    if (!placed || !(placed.id in packages)) return
    if (placed.file === ownManifestOf(placed.id)) return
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
  // A plugin package holding its own release manifest is a plugin release installed here (kit.yml's
  // plugins job installs some into the kit repository): it is its release's, never the kit's.
  const ids = Object.keys(hashes)
    .filter(
      id =>
        packageKindOf(id) !== 'plugin' ||
        !existsSync(path.join(root, PACKAGES_DIR, id, PLUGIN_RELEASE_FILE))
    )
    .sort(byteOrder)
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

/**
 * Why a manifest's `packages` cannot be trusted as paths, or null: a package id that is not a
 * sealed package's, a package with no files, a file key that is not a plain package-relative path
 * (`..`, absolute, a backslash, `.git`), or two keys one case-insensitive disk cannot hold apart.
 * A file key becomes a path the upgrader writes, so a manifest that names
 * one outside its package is refused before anything reads it as a path.
 */
function packagesProblem(packages, label) {
  if (packages === null || typeof packages !== 'object' || Array.isArray(packages)) {
    return `${label} has no packages`
  }
  for (const [id, pkg] of Object.entries(packages)) {
    if (!SEALED_PACKAGE_RE.test(id)) return `${label}: '${id}' is not a sealed package id`
    if (!pkg || typeof pkg.files !== 'object' || pkg.files === null || Array.isArray(pkg.files)) {
      return `${label}: package ${id} has no files`
    }
    const folded = new Map()
    for (const [file, hash] of Object.entries(pkg.files)) {
      const bad = repoPathProblem(file)
      if (bad) return `${label}: package ${id} lists '${file}', which ${bad}`
      if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
        return `${label}: package ${id} lists '${file}' with no sha256`
      }
      const key = file.normalize('NFC').toLowerCase()
      if (folded.has(key)) {
        return `${label}: package ${id} lists '${folded.get(key)}' and '${file}', which differ only by case`
      }
      folded.set(key, file)
    }
  }
  return null
}

/** The release manifest at `root`: `{ manifest, text }` or `{ error, message }`. */
export function readReleaseManifest(root) {
  const read = readRecord(path.join(root, RELEASE_MANIFEST), RELEASE_MANIFEST)
  if ('error' in read) return read
  const problem = packagesProblem(read.value.packages, RELEASE_MANIFEST)
  if (problem) return { error: 'unreadable', message: problem }
  return { manifest: read.value, text: read.text }
}

/** The package ids the kit's manifest at `root` lists, or none when it cannot be read. */
export function kitPackageIds(root) {
  const read = readReleaseManifest(root)
  return 'error' in read ? [] : Object.keys(read.manifest.packages)
}

/**
 * Whether `id`, a package the kit's release manifest lists, is a kit plugin package (the vendored
 * example) whose plugin the app removed: no surface in `.rocketflare.json` names it. Such a package
 * is not the app's any more, so `kit:verify` does not ask for it and an upgrade does not bring it
 * back, as with any example the app removed.
 */
export function kitPluginRemoved(kitManifest, id) {
  if (packageKindOf(id) !== 'plugin') return false
  const pluginId = pluginIdOf(id)
  const surfaces = Array.isArray(kitManifest?.surfaces) ? kitManifest.surfaces : []
  return !surfaces.some(s => s?.id === pluginId)
}

// ------------------------------------------------------------------ a plugin's release manifest

const PLUGIN_MANIFEST_PURPOSE =
  "This plugin release's package as it shipped, and the scaffold it lays into an app: read by `pnpm kit:verify` in every app that installs it. Generated: never edit it."

/**
 * Why `rel`, an app path a plugin's scaffold lays a file at, may not be one, or null: the path
 * rule (`repoPathProblem`), and none of the places a plugin never writes: inside `packages/` (a
 * sealed package's or another plugin's), or a record the app keeps (`SCAFFOLD_EXCLUDED`: the
 * manifests, the lock, the lockfile, migrations).
 */
export function scaffoldPathProblem(rel) {
  const bad = repoPathProblem(rel)
  if (bad) return bad
  if (rel.startsWith(`${PACKAGES_DIR}/`))
    return `is inside ${PACKAGES_DIR}/, where no scaffold lands`
  if (
    SCAFFOLD_EXCLUDED.files.includes(rel) ||
    SCAFFOLD_EXCLUDED.prefixes.some(p => rel.startsWith(p))
  )
    return "is a record the app keeps, which a plugin's scaffold never writes"
  return null
}

/**
 * The app folders a plugin's scaffold may lay files in, each ending in `/`: its server, test and CLI
 * folders, and an app of its own at `apps/<id>/`. A plugin owns these and nothing else of the app, so a release cannot add a workflow, a
 * hook, a script or a file in another unit's folder, and `plugin remove` never meets a file of its
 * own outside them.
 */
export const pluginScaffoldRoots = packageScaffoldRoots

/** `scaffoldPathProblem`, and inside one of plugin `pluginId`'s own folders (`pluginScaffoldRoots`). */
export function pluginScaffoldPathProblem(pluginId, rel) {
  const bad = scaffoldPathProblem(rel)
  if (bad) return bad
  if (!pluginScaffoldRoots(pluginId).some(root => rel.startsWith(root)))
    return `is outside the plugin's own folders (${pluginScaffoldRoots(pluginId).join(', ')}), where a plugin's scaffold lands`
  return null
}

/** The files of the package folder at `dir`, package-relative, in byte order, its manifest left out. */
export function listPackageFiles(dir, options = {}) {
  let lister = options.lister ?? 'git'
  let listed = null
  if (lister === 'git') {
    try {
      listed = gitFiles(dir)
    } catch {
      lister = 'walk' // not inside a git work tree, or no git
    }
  }
  if (!listed) {
    listed = []
    walk(dir, '', listed)
  }
  const files = listed.filter(rel => {
    if (rel === PLUGIN_RELEASE_FILE) return false
    try {
      lstatSync(path.join(dir, rel))
      return true
    } catch {
      return false
    }
  })
  return { lister, files: files.sort(byteOrder) }
}

/**
 * A plugin release's manifest for the package folder at `dir` (in a plugin repository,
 * `plugins/<id>/`, the package root): every file of the package with its hash, its digest, name,
 * version and resolved third-party versions, and `scaffold`, the app path of every file under
 * `scaffold/` with the hash it is born with. The plugin's release tooling calls it.
 *
 * - `dependencies` is the package's importer from the plugin repository's `pnpm-lock.yaml`
 *   (`lockfileEntries(repoRoot)['plugins/<id>']`), split as the kit's are; absent, both are empty.
 * - The id is `plugin.json`'s `id`, else `options.id`; its `version`, when it has one, must equal
 *   `package.json`'s.
 * - Throws, naming the file, on a path a scaffold may not land at (`scaffoldPathProblem`), two
 *   paths that differ only by case, or a `package.json` with no name or version.
 * @param {string} dir
 * @param {{ id?: string, dependencies?: Record<string, { version: string, section: string }>,
 *   lister?: 'git' | 'walk' }} [options]
 */
export function buildPluginRelease(dir, options = {}) {
  const pkg = readJson(path.join(dir, 'package.json'))
  const pluginJsonPath = path.join(dir, 'plugin.json')
  const pluginJson = existsSync(pluginJsonPath) ? readJson(pluginJsonPath) : {}
  const id = pluginJson.id ?? options.id
  if (typeof id !== 'string' || packageKindOf(pluginPackageId(id)) !== 'plugin') {
    throw new Error(`${dir}: no plugin id (plugin.json \`id\`), or one that is not lowercase words`)
  }
  if (options.id && options.id !== id)
    throw new Error(`${dir}: plugin.json names ${id}, not ${options.id}`)
  if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') {
    throw new Error(`${dir}/package.json has no name or version`)
  }
  if (pluginJson.version !== undefined && pluginJson.version !== pkg.version) {
    throw new Error(
      `${dir}: plugin.json is version ${pluginJson.version}, package.json ${pkg.version}`
    )
  }
  const { files } = listPackageFiles(dir, options)
  const hashes = {}
  const scaffold = {}
  const folded = new Map()
  for (const file of files) {
    const key = file.normalize('NFC').toLowerCase()
    if (folded.has(key))
      throw new Error(`${dir}: ${folded.get(key)} and ${file} differ only by case`)
    folded.set(key, file)
    const hash = hashPath(path.join(dir, file))
    if (hash === null) continue
    hashes[file] = hash
    if (file.startsWith(`${PLUGIN_SCAFFOLD_DIR}/`)) {
      const app = file.slice(PLUGIN_SCAFFOLD_DIR.length + 1)
      const bad = pluginScaffoldPathProblem(id, app)
      if (bad) throw new Error(`${dir}/${file}: the app path ${app} ${bad}`)
      scaffold[app] = hash
    }
  }
  const sorted = sortedHashes(hashes)
  const peers = Object.keys(pkg.peerDependencies ?? {})
  return {
    $purpose: PLUGIN_MANIFEST_PURPOSE,
    format: FORMAT,
    hash: HASH_ALGORITHM,
    plugin: { id, name: pkg.name, version: pkg.version },
    packages: {
      [pluginPackageId(id)]: {
        name: pkg.name,
        version: pkg.version,
        digest: packageDigest(sorted),
        ...splitDependencies(options.dependencies, peers),
        files: sorted,
      },
    },
    scaffold: sortedHashes(scaffold),
  }
}

/**
 * Why a parsed plugin manifest cannot be read as the release of package `id`, or null. Over the
 * kit manifest's rules (`packagesProblem`): a `plugin` key naming this plugin and a version;
 * exactly one package, this one, whose digest is its files'; `scaffold` an object of app paths
 * (`scaffoldPathProblem`, no two differing only by case), each equal to the package's own
 * `scaffold/<path>` hash, and every `scaffold/` file listed there. With `root`, no listed file may
 * sit below a symlink inside the package (a hash read through one would be another file's).
 */
export function pluginManifestProblem(value, id, root = null) {
  const label = `${PACKAGES_DIR}/${id}/${PLUGIN_RELEASE_FILE}`
  const plugin = value?.plugin
  if (!plugin || typeof plugin !== 'object' || plugin.id !== pluginIdOf(id)) {
    return `${label}: \`plugin.id\` must be ${pluginIdOf(id)}, got ${JSON.stringify(plugin?.id)}`
  }
  if (typeof plugin.version !== 'string' || plugin.version === '') {
    return `${label}: \`plugin.version\` is missing`
  }
  const packages = value.packages
  const problem = packagesProblem(packages, label)
  if (problem) return problem
  const ids = Object.keys(packages)
  if (ids.length !== 1 || ids[0] !== id) {
    return `${label}: \`packages\` must hold exactly ${id}, got ${ids.join(', ') || 'none'}`
  }
  const pkg = packages[id]
  if (packageDigest(pkg.files) !== pkg.digest)
    return `${label}: the digest does not match its own files`
  const scaffold = value.scaffold ?? {}
  if (typeof scaffold !== 'object' || scaffold === null || Array.isArray(scaffold)) {
    return `${label}: \`scaffold\` must be an object of app paths`
  }
  const folded = new Map()
  for (const [app, hash] of Object.entries(scaffold)) {
    const bad = pluginScaffoldPathProblem(pluginIdOf(id), app)
    if (bad) return `${label}: the scaffold path '${app}' ${bad}`
    const key = app.normalize('NFC').toLowerCase()
    if (folded.has(key))
      return `${label}: the scaffold paths '${folded.get(key)}' and '${app}' differ only by case`
    folded.set(key, app)
    if (pkg.files[`${PLUGIN_SCAFFOLD_DIR}/${app}`] !== hash) {
      return `${label}: the scaffold path '${app}' is not the package's ${PLUGIN_SCAFFOLD_DIR}/${app}`
    }
  }
  for (const file of Object.keys(pkg.files)) {
    if (
      file.startsWith(`${PLUGIN_SCAFFOLD_DIR}/`) &&
      !(file.slice(PLUGIN_SCAFFOLD_DIR.length + 1) in scaffold)
    ) {
      return `${label}: ${file} is not in \`scaffold\``
    }
  }
  if (root) {
    const seen = new Set()
    for (const file of Object.keys(pkg.files)) {
      const dir = path.posix.dirname(file)
      if (dir === '.' || seen.has(dir)) continue
      seen.add(dir)
      const linked = writePathProblem(root, `${PACKAGES_DIR}/${id}/${dir}`)
      if (linked) return `${label}: ${file} is listed below a path that ${linked}`
    }
  }
  return null
}

/**
 * The release manifest of plugin package `id` at `root` (`packages/<id>/release.json`): `{ manifest,
 * text }` or `{ error, message }`. A manifest reached through a symlink (the package folder, or the
 * file itself) is refused: what is checked must be the file in the tree.
 */
export function readPluginReleaseManifest(root, id) {
  const rel = `${PACKAGES_DIR}/${id}/${PLUGIN_RELEASE_FILE}`
  const linked = writePathProblem(root, rel)
  if (linked) return { error: 'unreadable', message: `${rel} ${linked}` }
  const read = readRecord(path.join(root, rel), rel)
  if ('error' in read) return read
  const problem = pluginManifestProblem(read.value, id, root)
  if (problem) return { error: 'unreadable', message: problem }
  return { manifest: read.value, text: read.text }
}

/**
 * The plugin package ids (`plugin-<id>`) `.rocketflare.json` records as installed from a release:
 * a surface with `package`, not `appOwned`, its `source.repo` not `.`. None in the kit repository.
 * @param {any} kitManifest the parsed `.rocketflare.json`, or null
 * @returns {Set<string>}
 */
export function installedPluginIds(kitManifest) {
  return new Set(
    (isKitRepository(kitManifest) ? [] : (kitManifest?.surfaces ?? []))
      .filter(
        s =>
          typeof s?.package === 'string' &&
          s.package !== '' &&
          !s.appOwned &&
          s.source?.repo !== '.' &&
          typeof s.id === 'string'
      )
      .map(s => pluginPackageId(s.id))
  )
}

/**
 * The plugin folders under `packages/`, sorted into three: `kit`, those the kit's own manifest
 * lists (`kitIds`: the vendored example, upgraded with the kit); `sealed`, installed plugins;
 * `appOwned`, the app's own plugins (never verified, open to edit). Two witnesses make a folder
 * installed, and either alone is enough, so deleting one unseals nothing: a `release.json` of its
 * own, and a record in `.rocketflare.json` of a plugin package installed from a release (a surface
 * with `package`, not `appOwned`, its `source.repo` not `.`). A folder with a `release.json` that
 * `.rocketflare.json` records as the app's own (`appOwned`, or `source.repo: '.'`: `plugin
 * convert` wrote it) is the app's. `kitIds`, read from the kit's manifest at `root` when not given
 * (none when it cannot be read), so a caller that asks without them (the guard, the test tiers)
 * still sees the vendored example as the kit's.
 * @param {string} root
 * @param {{ kitIds?: string[] }} [options]
 */
export function classifyPluginFolders(root, options = {}) {
  const kitIds = options.kitIds ?? kitPackageIds(root)
  const out = { kit: [], sealed: [], appOwned: [] }
  let installed = null
  /** The ids `.rocketflare.json` records as plugin packages installed from a release. */
  const installedIds = () => {
    installed ??= installedPluginIds(readKitManifest(root))
    return installed
  }
  /**
   * The ids `.rocketflare.json` records as the app's own (`appOwned`, or a source in this
   * repository, `repo: '.'`): `plugin convert` writes such a package a `release.json` so its
   * author can publish it, and the manifest alone does not make it installed from a release.
   */
  let recordedOwn = null
  const recordedOwnIds = () => {
    const kitManifest = readKitManifest(root)
    recordedOwn ??= new Set(
      (isKitRepository(kitManifest) ? [] : (kitManifest?.surfaces ?? []))
        .filter(
          s =>
            typeof s?.package === 'string' &&
            s.package !== '' &&
            (s.appOwned === true || s.source?.repo === '.') &&
            typeof s.id === 'string'
        )
        .map(s => pluginPackageId(s.id))
    )
    return recordedOwn
  }
  for (const id of sealedPackageFolders(root)) {
    if (packageKindOf(id) !== 'plugin') continue
    if (kitIds.includes(id)) {
      out.kit.push(id)
      continue
    }
    let own = false
    try {
      own = lstatSync(path.join(root, PACKAGES_DIR, id, PLUGIN_RELEASE_FILE)) != null
    } catch {}
    // A manifest on a package the record says is the app's own is a converted plugin's: the
    // app's, not installed.
    if (own && recordedOwnIds().has(id)) own = false
    // The surface record is the second witness: deleting the manifest of a plugin installed from
    // a release does not make it the app's own while `.rocketflare.json` says so.
    if (!own) own = installedIds().has(id)
    ;(own ? out.sealed : out.appOwned).push(id)
  }
  return out
}

// ------------------------------------------------------------------ the scaffold

/**
 * The scaffold as born: every file git tracks or would track outside the sealed packages, less
 * `SCAFFOLD_EXCLUDED`. The rule, not a list: whatever the release put outside the sealed packages
 * that the app now owns, docs, tests and examples included. Sorted in byte order.
 */
export function scaffoldFiles(root) {
  return gitFiles(root).filter(isScaffoldPath).sort(byteOrder)
}

/**
 * The hash a scaffold file is compared by: its bytes, except that the root `package.json`'s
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

/**
 * The role the sealed packages' RLS policies name in every app: kit-core's `APP_ROLE`, repeated
 * here because this module is plain JavaScript (`db-roles-legacy.test.ts` holds the two equal).
 */
export const KIT_APP_ROLE = 'rocketflare_app'

/**
 * A 0.x app's role, `<snake>_app`, as the 0.x rename made it from the app's slug. Strict on
 * purpose: the value comes from a JSON file and ends up as an identifier in `ALTER ROLE`, so
 * anything that would need quoting, or is longer than Postgres keeps (63 bytes), is refused.
 */
export const LEGACY_ROLE_RE = /^[a-z][a-z0-9_]{0,58}_app$/

/** What `.rocketflare.json` says about the key, for the `$replanted` note beside it. */
export const REPLANTED_NOTE =
  'Written once, by the replant that carried this app from a 0.x release to 1.0: `from` (the 0.x release), `at` (the date) and `legacyRole` (the app\'s 0.x database role). The role phase of `pnpm db:migrate` renames `legacyRole` to `rocketflare_app` where only the old role exists, and never drops a role (docs/RLS.md, "After a replant"). An app made from 1.0 has no such key.'

/** Why `role` cannot be a replanted app's legacy role, or null when it can. */
export function legacyRoleProblem(role) {
  if (typeof role !== 'string') return `must be a string, got ${JSON.stringify(role)}`
  if (role === KIT_APP_ROLE) return `is \`${KIT_APP_ROLE}\` itself: there is nothing to rename`
  if (role.startsWith('pg_')) return 'starts with `pg_`, which Postgres reserves for its own roles'
  if (!LEGACY_ROLE_RE.test(role)) {
    return `${JSON.stringify(role)} is not a 0.x app role: lowercase letters, digits and underscores, starting with a letter, ending in \`_app\`, at most 63 characters`
  }
  return null
}

/**
 * What is wrong with a `replanted` value, one line each; empty when it is well formed or absent.
 * `{ from: "0.51.4", at: "2026-12-04", legacyRole: "<snake>_app" }`. Fields this reader does not
 * know are allowed, so a later release can add one without a new format.
 * @param {unknown} replanted
 */
export function replantedProblems(replanted) {
  if (replanted === undefined) return []
  if (replanted === null || typeof replanted !== 'object' || Array.isArray(replanted)) {
    return ['`replanted` must be an object: { from, at, legacyRole }']
  }
  const { from, at, legacyRole } = /** @type {Record<string, unknown>} */ (replanted)
  const problems = []
  if (typeof from !== 'string' || !/^0\.\d+\.\d+$/.test(from)) {
    problems.push(`replanted.from: the 0.x release replanted from, got ${JSON.stringify(from)}`)
  }
  if (typeof at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(at)) {
    problems.push(`replanted.at: the date as YYYY-MM-DD, got ${JSON.stringify(at)}`)
  }
  const role = legacyRoleProblem(legacyRole)
  if (role) problems.push(`replanted.legacyRole ${role}`)
  return problems
}

/**
 * The replant record of `.rocketflare.json` (already parsed): `{ replanted, problems }`, where
 * `replanted` is null for an app that was never replanted, and for a record with problems (a
 * caller refuses rather than guess).
 * @param {unknown} kitManifest
 */
export function readReplanted(kitManifest) {
  const value = /** @type {{ replanted?: unknown } | null} */ (kitManifest)?.replanted
  const problems = replantedProblems(value)
  if (value === undefined || problems.length) return { replanted: null, problems }
  return { replanted: /** @type {any} */ (value), problems }
}

/** `.rocketflare.json` at `root`, or null when it is missing or unreadable. */
export function readKitManifest(root) {
  try {
    return readJson(path.join(root, KIT_MANIFEST))
  } catch {
    return null
  }
}
