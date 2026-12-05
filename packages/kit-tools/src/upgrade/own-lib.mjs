/**
 * `pnpm kit:own <piece> copy-out|patch|eject|release`: the app takes a piece of a sealed package
 * as its own, or gives it back. A sealed package is a kit package (`kit-<name>`, held to the kit's
 * release manifest) or an installed plugin's (`plugin-<id>`, held to its own,
 * `packages/plugin-<id>/release.json`, whose hash the lock records); every mode treats both alike,
 * with one record and one lock. A plugin package the app wrote itself is not sealed: nothing to own. `packages/kit-tools/bin/own.mjs` parses the arguments and prints;
 * every decision is here, as a plan built from the tree (`planOwn`) and carried out only when asked
 * (`applyPlan`), the convention of `pnpm plugin` and `pnpm examples`.
 *
 * | Mode | Piece | What it writes |
 * | --- | --- | --- |
 * | `copy-out` | `<package>/<file>`, `--to <app path>` | the file into the app with its relative imports as package names; the app's imports of it pointed at the copy; the record |
 * | `patch` | `<package> --reason "…" [--kind fix\|change]` | the record: the package is open for edits (the guard allows them, `kit:verify` asks for `--save`) |
 * | `patch --save` | `<package>` | `patches/<package>.patch`, the diff from the shipped bytes, and its digest in the lock |
 * | `eject` | `<package>` or `--all`, `--reason "…"` | the record: the package leaves `kit:verify`'s checks and Biome's skip list; its tests join the gate |
 * | `release` | any owned piece | copy-out: the record goes, the copy stays the app's file; patch: the package back to the shipped bytes, the patch deleted; eject: the record goes, only when the package is the shipped bytes |
 *
 * With no piece and no mode it lists the records, and converts a 0.x `localEdits` key (every mode
 * converts it first, in the same plan).
 *
 * **Where the shipped bytes come from**, for `--save` and `release` (the release manifest holds
 * hashes, not bytes): the file on disk when it still hashes as shipped; the saved patch applied in
 * reverse to the file on disk; any version of the file in the app's own git history (the index,
 * then commits from HEAD back), each also with the saved patch reversed; the kit's mirror of the
 * release (`.upgrade/<version>/tree/`) when an upgrade left one (a kit package's only: a plugin
 * release has no mirror yet). A file none of these gives back is named,
 * with the commands that would recover it, and nothing is written.
 *
 * **Binary files**: a recorded patch holds text only (a NUL byte in the first 8,000 bytes is
 * binary, git's rule). `--save` refuses a binary change, naming the file: copy the module that
 * uses the asset out, or eject the package.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { formatWritten, runBiome } from '../gate/biome-run.mjs'
import { testTiers, writtenFormEdits } from '../gate/test-tiers.mjs'
import { containedPath, writePathProblem } from '../repository/repo-paths.mjs'
import {
  appPathProblem,
  convertLocalEdits,
  LEFT_THE_KIT_LINE,
  leftTheKit,
  orderRecord,
  parseOwnershipKey,
  readOwnership,
  reasonProblems,
  withOwnership,
  writeKitManifestFile,
} from './ownership.mjs'
import {
  byteOrder,
  classifyPluginFolders,
  hashBytes,
  hashPath,
  hashSealedFiles,
  isKitRepository,
  KIT_MANIFEST,
  kitManifestProblem,
  LOCK_FILE,
  listSealedFiles,
  lockPatchedOf,
  lockPluginRow,
  PACKAGES_DIR,
  PATCHES_DIR,
  packageDigest,
  packageKindOf,
  pluginIdOf,
  pluginPackageId,
  readKitManifest,
  readLock,
  readPluginReleaseManifest,
  readReleaseManifest,
  setLockPackages,
} from './release-manifest.mjs'
import {
  applyFilePatch,
  createFilePatch,
  formatPatch,
  isBinary,
  parsePatch,
} from './unified-diff.mjs'
import { EXIT, verifyTree } from './verify-lib.mjs'

/** The JSON plan's own format; it rises only when an existing field changes meaning. */
export const PLAN_FORMAT = 1

export const OWN_MODES = Object.freeze(['copy-out', 'patch', 'eject', 'release'])

/** The source files a copy-out takes: modules, not assets, styles or docs. */
const MODULE_RE = /\.(?:tsx?|mts|mjs|jsx?)$/

/** Where a copied-out file goes by default: `<home>/<package>/<path in the package less src/>`. */
export const COPY_HOMES = Object.freeze({
  'kit-ui': 'apps/web/src/ui/own',
  'kit-cli': 'apps/cli/src/own',
  'kit-tools': 'apps/web/scripts/own',
  'kit-testkit': 'apps/web/tests/own',
  'kit-evals': 'apps/evals/own',
  default: 'apps/web/src/own',
})

/** The app workspaces a copy may land in, and whose files may import one. */
const APP_WORKSPACES = Object.freeze(['apps/web', 'apps/cli', 'apps/evals', 'packages/shared'])

const SOURCE_RE = /\.(?:tsx?|mts|cts|mjs|cjs|jsx?)$/

// ------------------------------------------------------------------ small helpers

const latin1 = buf => Buffer.from(buf).toString('latin1')
const fromLatin1 = text => Buffer.from(text, 'latin1')

function git(root, args, { encoding = 'utf8' } = {}) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: root,
    encoding: encoding === 'buffer' ? undefined : encoding,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

/** The default destination of a copied-out file. */
export function defaultCopyDestination(id, file) {
  const home = COPY_HOMES[id] ?? COPY_HOMES.default
  return `${home}/${id}/${file.replace(/^src\//, '')}`
}

/** The app workspace (`apps/web`, …) a repository path belongs to, or null. */
export function workspaceOf(rel) {
  return APP_WORKSPACES.find(w => rel === w || rel.startsWith(`${w}/`)) ?? null
}

/** A package's `package.json`, parsed, or null. */
function packageJson(root, id) {
  try {
    return JSON.parse(readFileSync(path.join(root, PACKAGES_DIR, id, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

/**
 * The export subpaths of a package that point at `file` (package-relative):
 * `[{ subpath: './x/y', tier: 'public' | 'kit-internal' }]`.
 */
export function exportsOf(pkg, file) {
  const out = []
  const visit = (subpath, target) => {
    if (typeof target === 'string') {
      if (target.replace(/^\.\//, '') === file) {
        const internal =
          subpath.split('/').includes('internal') || file.split('/').includes('internal')
        out.push({ subpath, tier: internal ? 'kit-internal' : 'public' })
      }
    } else if (target && typeof target === 'object') {
      for (const value of Object.values(target)) visit(subpath, value)
    }
  }
  const exp = pkg?.exports
  if (typeof exp === 'string') visit('.', exp)
  else if (exp && typeof exp === 'object') for (const [k, v] of Object.entries(exp)) visit(k, v)
  return out
}

/** Every public export of a package that names one file: `[{ subpath, file }]`. */
function publicEntries(pkg) {
  const out = []
  const visit = (subpath, target) => {
    if (typeof target === 'string') {
      const file = target.replace(/^\.\//, '')
      if (!subpath.split('/').includes('internal') && !file.split('/').includes('internal'))
        out.push({ subpath, file })
    } else if (target && typeof target === 'object') {
      for (const value of Object.values(target)) visit(subpath, value)
    }
  }
  const exp = pkg?.exports
  if (typeof exp === 'string') visit('.', exp)
  else if (exp && typeof exp === 'object') for (const [k, v] of Object.entries(exp)) visit(k, v)
  return out
}

/** `@rocketflare/kit-x` + `./a/b` → `@rocketflare/kit-x/a/b`. */
const specifierOf = (name, subpath) => (subpath === '.' ? name : `${name}/${subpath.slice(2)}`)

/**
 * Why a module's identity matters, or null. A module that defines a class (`instanceof` across a
 * copy and the package's own module fails: an error thrown as the package's class is not the
 * copy's), holds state at module level (a registry, a cache, a `let`), or augments a module's
 * types (a registry interface) must exist once; a copy makes it twice.
 */
export function identityReason(source) {
  const checks = [
    [
      /^export\s+(?:default\s+)?(?:abstract\s+)?class\s/m,
      'it defines a class, and `instanceof` against a second copy fails',
    ],
    [/^class\s+\w+/m, 'it defines a class, and `instanceof` against a second copy fails'],
    [
      /^(?:export\s+)?let\s/m,
      'it holds module-level state (a `let`), which a copy would split in two',
    ],
    [
      /^(?:export\s+)?const\s+\w+(?:\s*:[^=]+)?\s*=\s*new\s+(?:Map|Set|WeakMap|WeakSet)\b/m,
      'it holds a registry (a module-level Map or Set), which a copy would split in two',
    ],
    [
      /^\s*declare\s+(?:module|global)\b/m,
      'it augments a registry type, which must be declared once',
    ],
  ]
  for (const [re, why] of checks) if (re.test(source)) return why
  return null
}

/** Every module specifier in a source text, with its offsets: `import … from`, `export … from`, `import()`. */
function specifiers(text) {
  const out = []
  const re =
    /(\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+|\bvi\.mock\(\s*|\brequire\(\s*)(['"])([^'"\n]+)\2/gm
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index + m[1].length + 1
    out.push({ spec: m[3], start, end: start + m[3].length })
  }
  return out
}

/** Resolve a relative import of a package file to another package file, or null. */
function resolveRelative(files, fromFile, spec) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec))
  const candidates = [
    base,
    ...['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx'].map(ext => `${base}${ext}`),
    ...['index.ts', 'index.tsx', 'index.mjs', 'index.js'].map(i => `${base}/${i}`),
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.mjs$/, '.mts'),
  ]
  return candidates.find(c => files.has(c)) ?? null
}

/** A relative specifier from one repository file to another, as an import names it. */
function relativeSpecifier(fromRel, toRel) {
  let rel = path.posix.relative(path.posix.dirname(fromRel), toRel)
  rel = rel.replace(/\.(?:tsx?|mts)$/, '')
  return rel.startsWith('.') ? rel : `./${rel}`
}

/** Every file of the app's own trees an import may live in: git's list where there is one. */
function appSourceFiles(root) {
  let listed
  try {
    listed = git(root, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...APP_WORKSPACES,
    ])
      .split('\0')
      .filter(Boolean)
  } catch {
    listed = []
  }
  return listed.filter(rel => SOURCE_RE.test(rel) && existsSync(path.join(root, rel)))
}

// ------------------------------------------------------------------ shipped bytes

/**
 * The shipped bytes of one package file, from the sources the header names, or null. `expected`
 * is its hash in the release manifest; `part` the saved patch's part for the file, if any.
 */
export function shippedBytes(root, rel, expected, { part = null, version = null } = {}) {
  const tries = []
  const consider = buf => {
    if (buf == null) return null
    if (hashBytes(buf) === expected) return buf
    if (part) {
      const back = applyFilePatch(latin1(buf), part, { reverse: true })
      if (!('error' in back)) {
        const bytes = fromLatin1(back.text)
        if (hashBytes(bytes) === expected) return bytes
      }
    }
    return null
  }
  const abs = path.join(root, rel)
  tries.push(() => (existsSync(abs) ? readFileSync(abs) : part ? Buffer.alloc(0) : null))
  tries.push(() => git(root, ['show', `:${rel}`], { encoding: 'buffer' }))
  tries.push(() => {
    const commits = git(root, ['rev-list', '-n', '200', 'HEAD', '--', rel])
      .split('\n')
      .filter(Boolean)
    for (const c of commits) {
      for (const ref of [`${c}:${rel}`, `${c}^:${rel}`]) {
        let buf = null
        try {
          buf = git(root, ['show', ref], { encoding: 'buffer' })
        } catch {}
        const found = consider(buf)
        if (found) return found
      }
    }
    return null
  })
  if (version) {
    const mirror = path.join(root, '.upgrade', version, 'tree', rel)
    tries.push(() => (existsSync(mirror) ? readFileSync(mirror) : null))
  }
  for (const t of tries) {
    let buf = null
    try {
      buf = t()
    } catch {
      buf = null
    }
    const found = consider(buf)
    if (found) return found
  }
  return null
}

// ------------------------------------------------------------------ the context

/**
 * Everything a plan reads: the manifests, the ownership as it stands (with a `localEdits` key
 * converted), the release's packages. `{ error }` when the tree cannot be owned at all.
 */
export function ownContext(root) {
  const kitManifest = readKitManifest(root)
  if (!kitManifest)
    return { error: `${KIT_MANIFEST} is missing or unreadable: this is not a copy of the kit` }
  const unreadable = kitManifestProblem(kitManifest)
  if (unreadable) return { error: unreadable }
  if (isKitRepository(kitManifest)) {
    return {
      error: `this is the kit repository (${KIT_MANIFEST} \`app\` is null): its packages are edited in place, so there is nothing to own. kit:own runs in an app.`,
    }
  }
  const release = readReleaseManifest(root)
  if ('error' in release) return { error: `cannot read the release manifest: ${release.message}` }
  const kitPackages = Object.keys(release.manifest.packages).sort(byteOrder)
  const lockRead = readLock(root)
  const lock = 'error' in lockRead ? null : lockRead.lock
  /** Every sealed package: its files as shipped, what to call its release, and its mirror. */
  const sealed = {}
  const kitVersion = release.manifest.kit?.version ?? null
  for (const id of kitPackages) {
    sealed[id] = {
      kind: 'kit',
      name: release.manifest.packages[id].name ?? null,
      files: release.manifest.packages[id].files,
      release: `release ${kitVersion ?? '?'}`,
      mirror: kitVersion,
      version: kitVersion,
      problem: null,
    }
  }
  const folders = classifyPluginFolders(root, { kitIds: kitPackages, lock })
  const pluginPackages = [
    ...new Set([...folders.sealed, ...Object.keys(lock?.plugins ?? {}).map(pluginPackageId)]),
  ].filter(id => !kitPackages.includes(id) && packageKindOf(id) === 'plugin')
  for (const id of pluginPackages) {
    const pluginId = pluginIdOf(id)
    const row = lockPluginRow(lock, id)
    const own = readPluginReleaseManifest(root, id)
    const ok = !('error' in own)
    let problem = null
    if (!row) problem = `${LOCK_FILE} has no row for plugin ${pluginId}: it is not installed`
    else if (!ok) problem = own.message
    else if (row.manifest !== hashBytes(Buffer.from(own.text, 'utf8')))
      problem = `${PACKAGES_DIR}/${id}/release.json does not hash as ${LOCK_FILE} records: restore it (git checkout -- ${PACKAGES_DIR}/${id}/release.json)`
    const version = ok ? own.manifest.plugin.version : (row?.version ?? null)
    sealed[id] = {
      kind: 'plugin',
      plugin: pluginId,
      name: ok ? own.manifest.packages[id].name : null,
      files: ok ? own.manifest.packages[id].files : {},
      release: `plugin ${pluginId} ${version ?? '?'}`,
      mirror: null,
      version,
      repo: row?.source?.repo ?? null,
      problem,
    }
  }
  const packages = [...kitPackages, ...pluginPackages].sort(byteOrder)
  const since = String(kitManifest.kit?.version ?? release.manifest.kit?.version ?? '0.0.0')
  const conversion =
    'localEdits' in kitManifest
      ? convertLocalEdits(kitManifest.localEdits, { since, existing: kitManifest.ownership ?? {} })
      : null
  const current = conversion ? { ...kitManifest, ownership: conversion.ownership } : kitManifest
  const read = readOwnership(current, { packages })
  if (read.problems.length) {
    return {
      error: `${KIT_MANIFEST} \`ownership\` or \`overrides\` is malformed:\n  ${read.problems.join('\n  ')}\nFix it by hand, then run kit:own again.`,
    }
  }
  return {
    root,
    kitManifest,
    release: release.manifest,
    packages,
    kitPackages,
    sealed,
    appOwnedPlugins: folders.appOwned,
    since,
    conversion,
    ownership: { ...read.records },
  }
}

function basePlan(request) {
  return {
    format: PLAN_FORMAT,
    piece: request.piece ?? null,
    mode: request.mode ?? null,
    status: 'plan',
    summary: '',
    record: null,
    conversion: null,
    writes: [],
    notes: [],
    refusal: null,
    // Not printed: what apply does.
    ops: {
      files: [],
      deletes: [],
      ownership: null,
      lock: null,
      tiers: false,
      format: [],
      biome: null,
    },
  }
}

function refuse(plan, reason, instead = []) {
  plan.status = 'refused'
  plan.refusal = { reason, instead }
  return plan
}

// ------------------------------------------------------------------ planning

/**
 * The plan for one request: `{ piece, mode, to, reason, kind, save, all, discard }`. Never writes.
 * `status` is `plan` (something to write), `unchanged` (already so) or `refused`.
 */
export function planOwn(root, request) {
  const plan = basePlan(request)
  const ctx = ownContext(root)
  if ('error' in ctx) return refuse(plan, ctx.error)
  if (ctx.conversion) {
    plan.conversion = {
      converted: ctx.conversion.converted,
      dropped: ctx.conversion.dropped,
      skipped: ctx.conversion.skipped.map(s => ({ path: s.entry?.path ?? null, why: s.why })),
    }
    plan.ops.ownership = { ...ctx.ownership }
  }
  const mode = request.mode
  if (!mode) return planStatus(ctx, plan)
  if (!OWN_MODES.includes(mode)) {
    return refuse(plan, `unknown mode '${mode}': one of ${OWN_MODES.join(', ')}`)
  }
  if (request.all) {
    if (mode !== 'eject')
      return refuse(plan, '--all takes eject only: `pnpm kit:own --all eject --reason "…"`')
    // Every package of the kit's release; an installed plugin is its own decision, one at a time.
    return planEject(ctx, plan, ctx.kitPackages, request)
  }
  const piece = request.piece
  if (!piece) return refuse(plan, `name the piece: pnpm kit:own <package> ${mode}`)
  if (mode === 'copy-out') return planCopyOut(ctx, plan, piece, request)
  if (mode === 'release') return planRelease(ctx, plan, piece, request)
  const parsed = parseOwnershipKey(piece.replace(/^packages\//, ''))
  if (!parsed || parsed.file) {
    const id = parsed?.id ?? piece.split('/').find(p => packageKindOf(p) !== null) ?? '<package>'
    return refuse(plan, `${mode} takes a whole package, not a path: name the package (${id}).`, [
      `pnpm kit:own ${id} ${mode === 'patch' ? 'patch --reason "…"' : 'eject --reason "…"'}`,
      ...(parsed?.file
        ? [`pnpm kit:own ${parsed.id}/${parsed.file} copy-out   (one file of it)`]
        : []),
    ])
  }
  const missing = notSealed(ctx, parsed.id)
  if (missing) return refuse(plan, missing)
  if (mode === 'patch' && ctx.sealed[parsed.id].problem) {
    return refuse(
      plan,
      `${parsed.id} cannot be checked against its release: ${ctx.sealed[parsed.id].problem}`
    )
  }
  if (mode === 'patch') {
    return request.save
      ? planPatchSave(ctx, plan, parsed.id)
      : planPatchOpen(ctx, plan, parsed.id, request)
  }
  return planEject(ctx, plan, [parsed.id], request)
}

/** Why package `id` is not one `kit:own` can take, or null: unknown, or the app's own plugin. */
function notSealed(ctx, id) {
  if (ctx.packages.includes(id)) return null
  if (ctx.appOwnedPlugins.includes(id)) {
    return `${PACKAGES_DIR}/${id} is the app's own plugin (no release manifest, no lock row): it is not sealed, so there is nothing to own; edit it`
  }
  return `there is no sealed package ${id} in this app (${ctx.packages.join(', ')})`
}

function planStatus(ctx, plan) {
  plan.summary = Object.keys(ctx.ownership).length
    ? 'what this app owns'
    : 'this app owns no piece of the sealed packages'
  plan.owned = Object.entries(ctx.ownership).map(([key, record]) => ({ key, ...record }))
  plan.status = plan.conversion ? 'plan' : 'unchanged'
  if (plan.conversion)
    plan.writes.push({
      path: KIT_MANIFEST,
      action: 'write',
      why: '`localEdits` converted to `ownership`',
    })
  return plan
}

/** Set the next ownership in the plan, and say what changed. */
function setRecord(ctx, plan, key, record) {
  const ownership = { ...(plan.ops.ownership ?? ctx.ownership) }
  const before = ownership[key] ?? null
  if (record) ownership[key] = orderRecord(record)
  else delete ownership[key]
  plan.ops.ownership = ownership
  plan.record = { key, before, after: record ? orderRecord(record) : null }
  return JSON.stringify(before) !== JSON.stringify(plan.record.after)
}

/** The tsconfig includes and Biome's skip list for the ownership the plan ends with. */
function planTiers(ctx, plan) {
  const next = { ...ctx.kitManifest, ownership: plan.ops.ownership ?? ctx.ownership }
  delete next.localEdits
  const tiers = testTiers(ctx.root, { manifest: next, env: {} })
  const edits = writtenFormEdits(ctx.root, tiers)
  plan.ops.tiers = edits
  for (const edit of edits) {
    plan.writes.push({
      path: edit.file,
      action: 'write',
      why: `package tests and lint: [${edit.want.join(', ')}]`,
    })
  }
}

function finish(_ctx, plan, changed) {
  if (changed || plan.conversion) {
    plan.writes.unshift({
      path: KIT_MANIFEST,
      action: 'write',
      why: plan.conversion ? '`ownership` (and `localEdits` converted)' : '`ownership`',
    })
  }
  if (
    !changed &&
    !plan.conversion &&
    plan.ops.files.length === 0 &&
    plan.ops.deletes.length === 0 &&
    !plan.ops.lock
  ) {
    plan.status = 'unchanged'
    plan.writes = []
  }
  return plan
}

// --- patch

function reasonOrRefuse(plan, reason, usage) {
  if (typeof reason !== 'string' || reason.trim() === '') {
    refuse(plan, 'a reason is required: what the app needs from the package, and why', [usage])
    return false
  }
  const problems = reasonProblems(reason)
  if (problems.length) {
    refuse(plan, problems.join('; '), [usage])
    return false
  }
  return true
}

function planPatchOpen(ctx, plan, id, request) {
  const current = ctx.ownership[id]
  if (current?.mode === 'eject') {
    return refuse(
      plan,
      `${id} is ejected: it is already the app's. To patch it instead, release the eject first.`,
      [`pnpm kit:own ${id} release`]
    )
  }
  const kind = request.kind ?? current?.kind ?? 'change'
  if (!['fix', 'change'].includes(kind))
    return refuse(plan, `--kind is fix or change, not '${kind}'`)
  const reason = request.reason ?? current?.reason
  if (
    !reasonOrRefuse(
      plan,
      reason,
      `pnpm kit:own ${id} patch --reason "<what the app changes in ${id}, and why>"`
    )
  )
    return plan
  const record = {
    ...(current ?? {}),
    mode: 'patch',
    kind,
    reason: reason.trim(),
    since: current?.since ?? ctx.since,
  }
  const changed = setRecord(ctx, plan, id, record)
  plan.summary = !current
    ? `open ${id} for a patch`
    : changed
      ? `update the patch record of ${id}`
      : `${id} is already open for a patch`
  planTiers(ctx, plan)
  plan.notes.push(
    `Then edit ${PACKAGES_DIR}/${id}/ (the guard allows it while this record stands), and save the edits: pnpm kit:own ${id} patch --save`,
    `Until then kit:verify passes while ${id} is the release's bytes, and asks for --save once it differs.`,
    `${id}'s own tests join the gate, and Biome lints it, from now on.`
  )
  return finish(ctx, plan, changed)
}

/** The package's differences from the release: `[{ file, kind: changed|missing|extra }]`. */
function packageDifferences(ctx, id) {
  const listing = listSealedFiles(ctx.root, { ignored: true })
  const tree =
    hashSealedFiles(ctx.root, {
      lister: listing.lister,
      packages: { [id]: listing.packages[id] ?? [] },
    })[id] ?? {}
  const shipped = ctx.sealed[id].files
  const out = []
  for (const file of Object.keys(shipped)) {
    if (!(file in tree)) out.push({ file, kind: 'missing' })
    else if (tree[file] !== shipped[file]) out.push({ file, kind: 'changed' })
  }
  for (const file of Object.keys(tree)) if (!(file in shipped)) out.push({ file, kind: 'extra' })
  return { tree, differences: out.sort((a, b) => byteOrder(a.file, b.file)) }
}

/** The saved patch of a package, parsed by file (package-relative), or an empty map. */
function savedPatch(ctx, id) {
  const abs = path.join(ctx.root, PATCHES_DIR, `${id}.patch`)
  const out = new Map()
  if (!existsSync(abs)) return { exists: false, text: null, parts: out }
  const text = readFileSync(abs, 'latin1')
  const parsed = parsePatch(text)
  if ('error' in parsed) return { exists: true, text, parts: out, error: parsed.error }
  const prefix = `${PACKAGES_DIR}/${id}/`
  for (const part of parsed.files) {
    const target = part.newPath ?? part.oldPath
    if (target?.startsWith(prefix)) out.set(target.slice(prefix.length), part)
  }
  return { exists: true, text, parts: out }
}

function recoverAdvice(ctx, rels, id) {
  const sealed = ctx.sealed[id]
  if (sealed?.kind === 'plugin') {
    return [
      `git log --oneline -- ${rels[0]}   (find a commit where the file is the release's, then: git checkout <commit> -- <file>)`,
      `or copy the file from ${sealed.release}'s own release${sealed.repo ? ` in ${sealed.repo}` : ''}`,
    ]
  }
  const version = ctx.release.kit?.version ?? '<version>'
  return [
    `git log --oneline -- ${rels[0]}   (find a commit where the file is the release's, then: git checkout <commit> -- <file>)`,
    `or run \`pnpm kit:upgrade --to ${version}\` once (it fetches release ${version} into .upgrade/${version}/tree/, where kit:own finds the file), or copy the file from the kit's tag ${version}`,
  ]
}

function planPatchSave(ctx, plan, id) {
  const current = ctx.ownership[id]
  if (current?.mode !== 'patch') {
    return refuse(plan, `${id} is not open for a patch: open it first, with the reason.`, [
      `pnpm kit:own ${id} patch --reason "…"`,
    ])
  }
  const { tree, differences } = packageDifferences(ctx, id)
  const saved = savedPatch(ctx, id)
  if (saved.error)
    return refuse(
      plan,
      `${PATCHES_DIR}/${id}.patch cannot be read (${saved.error}); restore it from git, or delete it and save again from the shipped bytes`
    )
  const parts = []
  const unknown = []
  const binary = []
  for (const d of differences) {
    const rel = `${PACKAGES_DIR}/${id}/${d.file}`
    const expected = ctx.sealed[id].files[d.file] ?? null
    let oldBytes = null
    if (expected) {
      oldBytes = shippedBytes(ctx.root, rel, expected, {
        part: saved.parts.get(d.file) ?? null,
        version: ctx.sealed[id].mirror,
      })
      if (!oldBytes) {
        unknown.push(rel)
        continue
      }
    }
    const newBytes = d.kind === 'missing' ? null : readFileSync(path.join(ctx.root, rel))
    if ((oldBytes && isBinary(oldBytes)) || (newBytes && isBinary(newBytes))) {
      binary.push(rel)
      continue
    }
    parts.push(
      createFilePatch(rel, oldBytes ? latin1(oldBytes) : null, newBytes ? latin1(newBytes) : null)
    )
  }
  if (binary.length) {
    return refuse(
      plan,
      `a recorded patch holds text only, and these changes are binary: ${binary.join(', ')}`,
      [
        'put the asset in the app instead (copy the module that uses it out: pnpm kit:own <package>/<file> copy-out)',
        `or take the package as the app's: pnpm kit:own ${id} eject --reason "…"`,
      ]
    )
  }
  if (unknown.length) {
    return refuse(
      plan,
      `the release's bytes of ${unknown.join(', ')} are not here: not on disk, not in the saved patch, not in this app's git history, not in a kit mirror`,
      recoverAdvice(ctx, unknown, id)
    )
  }
  const text = formatPatch(parts)
  const patchRel = `${PATCHES_DIR}/${id}.patch`
  plan.summary = text
    ? `save ${id}'s edits into ${patchRel}`
    : `${id} has no edits: nothing to save`
  if (text && text !== saved.text) {
    plan.ops.files.push({ path: patchRel, bytes: fromLatin1(text) })
    plan.writes.push({
      path: patchRel,
      action: saved.exists ? 'write' : 'create',
      why: `${differences.length} file(s) differ from the release`,
    })
  }
  if (!text && saved.exists) {
    plan.ops.deletes.push(patchRel)
    plan.writes.push({
      path: patchRel,
      action: 'delete',
      why: `${id} is the release's bytes again`,
    })
  }
  const lock = readLock(ctx.root)
  const digest = text ? packageDigest(tree) : null
  if (!('error' in lock) && lockPatchedOf(lock.lock, id) !== digest) {
    plan.ops.lock = { [id]: { patched: digest } }
    plan.writes.push({
      path: LOCK_FILE,
      action: 'write',
      why: digest ? `${id} as patched` : `${id} as shipped`,
    })
  } else if ('error' in lock) {
    plan.notes.push(`${LOCK_FILE} is missing, so the patched digest is not recorded`)
  }
  plan.patch = { path: patchRel, files: differences.map(d => `${d.kind} ${d.file}`) }
  return finish(ctx, plan, false)
}

// --- eject

function planEject(ctx, plan, ids, request) {
  const usage =
    ids.length > 1
      ? 'pnpm kit:own --all eject --reason "<why the app takes every package>"'
      : `pnpm kit:own ${ids[0]} eject --reason "<why the app takes ${ids[0]} as its own>"`
  const pending = ids.filter(id => ctx.ownership[id]?.mode !== 'eject')
  const reason = request.reason
  if (pending.length === 0 && !reason) {
    plan.summary =
      ids.length > 1 ? 'every package is already ejected' : `${ids[0]} is already ejected`
    return finish(ctx, plan, false)
  }
  if (!reasonOrRefuse(plan, reason, usage)) return plan
  let changed = false
  const ejected = []
  for (const id of ids) {
    const current = ctx.ownership[id]
    const record = {
      ...(current?.mode === 'eject' ? current : {}),
      mode: 'eject',
      reason: reason.trim(),
      since: current?.mode === 'eject' ? current.since : ctx.since,
    }
    if (current?.mode === 'patch' && current.kind) record.kind = current.kind
    delete record.to
    const ownership = { ...(plan.ops.ownership ?? ctx.ownership) }
    const before = ownership[id] ?? null
    ownership[id] = orderRecord(record)
    plan.ops.ownership = ownership
    if (JSON.stringify(before) !== JSON.stringify(ownership[id])) {
      changed = true
      ejected.push(id)
    }
    if (current?.mode === 'patch') {
      const patchRel = `${PATCHES_DIR}/${id}.patch`
      if (existsSync(path.join(ctx.root, patchRel))) {
        plan.ops.deletes.push(patchRel)
        plan.writes.push({
          path: patchRel,
          action: 'delete',
          why: `${id} was patched; its edits stay in the tree, which is the app's now`,
        })
      }
      plan.ops.lock = { ...(plan.ops.lock ?? {}), [id]: { patched: null } }
    }
  }
  plan.record =
    ids.length === 1
      ? { key: ids[0], before: ctx.ownership[ids[0]] ?? null, after: plan.ops.ownership[ids[0]] }
      : null
  plan.ejected = ejected
  plan.summary = `eject ${request.all && ejected.length === ids.length ? 'every kit package' : ejected.join(', ')}`
  planTiers(ctx, plan)
  plan.ops.biome = ejected
  if (plan.ops.lock)
    plan.writes.push({
      path: LOCK_FILE,
      action: 'write',
      why: 'the patched digests of packages ejected',
    })
  plan.notes.push(
    'kit:verify stops checking it, the guard allows edits to it, its tests join the gate and Biome lints it.',
    "An upgrade never touches an ejected package: it reports the kit's diff for it instead.",
    "Biome's formatter runs over it when applied, in case this app's settings differ from the kit's; any file it changes is listed."
  )
  if (ejected.includes('kit-tools')) {
    plan.notes.push(
      "kit-tools is ejected: the tooling is the app's own now, and `pnpm kit:upgrade` will refuse (the app owns its upgrader). kit:verify still checks the other packages against the release.json it ships."
    )
  }
  if (changed && leftTheKit({ ownership: plan.ops.ownership }, ctx.packages)) {
    plan.notes.push(LEFT_THE_KIT_LINE)
  }
  const sealedPlugins = ctx.packages.filter(
    id =>
      ctx.sealed[id].kind === 'plugin' &&
      !ids.includes(id) &&
      plan.ops.ownership[id]?.mode !== 'eject'
  )
  if (request.all && sealedPlugins.length > 0) {
    plan.notes.push(
      `--all takes the kit's packages. The installed plugin packages stay sealed (${sealedPlugins.join(', ')}): each is its own decision, \`pnpm kit:own <plugin package> eject --reason "…"\`.`
    )
  }
  return finish(ctx, plan, changed)
}

// --- copy-out

function planCopyOut(ctx, plan, piece, request) {
  const parsed = parseOwnershipKey(piece.replace(/^packages\//, ''))
  if (!parsed?.file) {
    return refuse(
      plan,
      `copy-out takes one file of a package: <package>/<path>, e.g. kit-ui/src/components/…`,
      [...(parsed ? [`pnpm kit:own ${parsed.id} patch --reason "…"   (the whole package)`] : [])]
    )
  }
  const { id, file } = parsed
  const key = `${id}/${file}`
  const missing = notSealed(ctx, id)
  if (missing) return refuse(plan, missing)
  if (ctx.sealed[id].problem) {
    return refuse(plan, `${id} cannot be checked against its release: ${ctx.sealed[id].problem}`)
  }
  const shippedHash = ctx.sealed[id].files[file]
  if (!shippedHash)
    return refuse(
      plan,
      `${PACKAGES_DIR}/${key} is not a file of ${id} in ${ctx.sealed[id].release}`
    )
  const patchInstead = [
    `pnpm kit:own ${id} patch --reason "…"   (then edit ${PACKAGES_DIR}/${key}, then --save)`,
  ]
  if (!MODULE_RE.test(file)) {
    return refuse(plan, `copy-out takes a source module, and ${file} is not one`, patchInstead)
  }
  const pkg = packageJson(ctx.root, id)
  const exported = exportsOf(pkg, file)
  if (!exported.some(e => e.tier === 'public')) {
    const tier = exported.length
      ? 'kit-internal (only other kit packages may import it)'
      : 'private to the package (not in its exports)'
    return refuse(
      plan,
      `${PACKAGES_DIR}/${key} is ${tier}, so nothing in the app imports it, and a copy of it would change nothing the app runs`,
      patchInstead
    )
  }
  const abs = path.join(ctx.root, PACKAGES_DIR, id, file)
  if (!existsSync(abs) || hashPath(abs) !== shippedHash) {
    return refuse(
      plan,
      `${PACKAGES_DIR}/${key} differs from the release: undo the edit first (git checkout -- ${PACKAGES_DIR}/${key}), then copy the release's file out`
    )
  }
  const source = readFileSync(abs, 'utf8')
  const identity = identityReason(source)
  if (identity) {
    return refuse(
      plan,
      `${PACKAGES_DIR}/${key} must exist once: ${identity}. Change it where it is instead`,
      patchInstead
    )
  }
  const current = ctx.ownership[key]
  const to = request.to ?? current?.to ?? defaultCopyDestination(id, file)
  const bad = appPathProblem(to)
  if (bad) return refuse(plan, `--to ${to}: ${bad}`)
  const destWorkspace = workspaceOf(to)
  if (!destWorkspace) {
    return refuse(
      plan,
      `--to ${to}: a copy goes in one of the app's workspaces (${APP_WORKSPACES.join(', ')})`
    )
  }
  // The copy's own imports: a relative one becomes the package name of a public entry.
  const files = new Set(Object.keys(ctx.sealed[id].files))
  const sealedNames = new Set(
    Object.values(ctx.sealed)
      .map(p => p.name)
      .filter(Boolean)
  )
  let text = source
  const problems = []
  const imported = new Set()
  for (const s of specifiers(source).reverse()) {
    if (!s.spec.startsWith('.')) {
      // A sealed package by name (`@scope/name` or `@scope/name/sub`): the copy's workspace needs it.
      const m = /^(@[^/]+\/[^/]+)/.exec(s.spec)
      if (m && sealedNames.has(m[1])) imported.add(m[1])
      continue
    }
    const target = resolveRelative(files, file, s.spec)
    if (!target) {
      problems.push(`it imports '${s.spec}', which is not a file of ${id}`)
      continue
    }
    const public_ = exportsOf(pkg, target).find(e => e.tier === 'public')
    if (!public_) {
      const internal = exportsOf(pkg, target).length > 0
      problems.push(
        `it imports ${PACKAGES_DIR}/${id}/${target}, which is ${internal ? 'kit-internal' : 'private to the package'}: an app cannot import it`
      )
      continue
    }
    text = text.slice(0, s.start) + specifierOf(pkg.name, public_.subpath) + text.slice(s.end)
    imported.add(pkg.name)
  }
  if (problems.length)
    return refuse(
      plan,
      `${PACKAGES_DIR}/${key} cannot live outside ${id}: ${problems.join('; ')}`,
      patchInstead
    )
  // The destination's workspace must depend on every kit package the copy imports.
  const wsPkg = (() => {
    try {
      return JSON.parse(readFileSync(path.join(ctx.root, destWorkspace, 'package.json'), 'utf8'))
    } catch {
      return {}
    }
  })()
  const deps = { ...wsPkg.dependencies, ...wsPkg.devDependencies }
  const missingDeps = [...imported].filter(name => !(name in deps)).sort()
  if (missingDeps.length) {
    return refuse(
      plan,
      `the copy imports ${missingDeps.join(', ')}, which ${destWorkspace}/package.json does not depend on`,
      [
        `add them to ${destWorkspace}/package.json (workspace:*) and run pnpm install, then copy out again`,
        ...patchInstead,
      ]
    )
  }
  // The app's imports of the module move to the copy.
  const names = exported.filter(e => e.tier === 'public').map(e => specifierOf(pkg.name, e.subpath))
  const importers = []
  const outside = []
  for (const rel of appSourceFiles(ctx.root)) {
    if (rel === to) continue
    const body = readFileSync(path.join(ctx.root, rel), 'utf8')
    if (!names.some(n => body.includes(n))) continue
    let next = body
    let hits = 0
    for (const s of specifiers(body).reverse()) {
      if (!names.includes(s.spec)) continue
      hits += 1
      next = next.slice(0, s.start) + relativeSpecifier(rel, to) + next.slice(s.end)
    }
    if (hits === 0) continue
    if (workspaceOf(rel) !== destWorkspace) outside.push(rel)
    else importers.push({ path: rel, bytes: Buffer.from(next, 'utf8'), hits })
  }
  if (outside.length) {
    return refuse(
      plan,
      `these files import ${names[0]} from outside ${destWorkspace}, where the copy would live, and one workspace never imports another's files: ${outside.join(', ')}`,
      patchInstead
    )
  }
  const linked = writePathProblem(ctx.root, to)
  if (linked) return refuse(plan, `--to ${to}: it ${linked}`)
  // Public entries that re-export the module (a barrel): an app file importing one of them keeps
  // the package's module, since only imports naming the module itself move to the copy.
  const barrelNames = []
  for (const entry of publicEntries(pkg)) {
    if (entry.file === file || !files.has(entry.file)) continue
    let body
    try {
      body = readFileSync(path.join(ctx.root, PACKAGES_DIR, id, entry.file), 'utf8')
    } catch {
      continue
    }
    if (
      specifiers(body).some(
        sp => sp.spec.startsWith('.') && resolveRelative(files, entry.file, sp.spec) === file
      )
    ) {
      barrelNames.push(specifierOf(pkg.name, entry.subpath))
    }
  }
  const throughBarrel = barrelNames.length
    ? appSourceFiles(ctx.root).filter(rel =>
        specifiers(readFileSync(path.join(ctx.root, rel), 'utf8')).some(sp =>
          barrelNames.includes(sp.spec)
        )
      )
    : []
  const destAbs = path.join(ctx.root, to)
  const destText = Buffer.from(text, 'utf8')
  const copyExists = existsSync(destAbs)
  if (copyExists && !current) {
    return refuse(plan, `${to} already exists: choose another destination with --to`)
  }
  const record = { ...(current ?? {}), mode: 'copy-out', since: current?.since ?? ctx.since, to }
  if (request.reason) record.reason = request.reason.trim()
  if (request.kind) record.kind = request.kind
  const changed = setRecord(ctx, plan, key, record)
  if (!copyExists) {
    plan.ops.files.push({ path: to, bytes: destText })
    plan.writes.push({
      path: to,
      action: 'create',
      why: `${PACKAGES_DIR}/${key}, its relative imports as package names`,
    })
  }
  for (const imp of importers) {
    plan.ops.files.push({ path: imp.path, bytes: imp.bytes })
    plan.writes.push({
      path: imp.path,
      action: 'write',
      why: `${imp.hits} import(s) of ${names[0]} now name the copy`,
    })
  }
  plan.ops.format = [...(copyExists ? [] : [to]), ...importers.map(i => i.path)]
  plan.summary = `copy ${PACKAGES_DIR}/${key} out to ${to}`
  plan.copy = {
    from: `${PACKAGES_DIR}/${key}`,
    to,
    importers: importers.map(i => i.path),
    specifiers: names,
  }
  if (throughBarrel.length) {
    plan.notes.push(
      `${throughBarrel.length} app file(s) import it through ${barrelNames.join(', ')}, which re-export${barrelNames.length === 1 ? 's' : ''} the package's own ${file}: they keep the package's module until their imports name the copy: ${throughBarrel.slice(0, 5).join(', ')}${throughBarrel.length > 5 ? ', …' : ''}`
    )
  }
  plan.notes.push(
    `${id} stays sealed; other packages keep importing their own ${file}.`,
    `An upgrade never touches ${to}; it reports when the release changes ${PACKAGES_DIR}/${key}, with the diff.`
  )
  return finish(ctx, plan, changed)
}

// --- release

function planRelease(ctx, plan, piece, request) {
  const key = piece.replace(/^packages\//, '').replace(/\/$/, '')
  const record = ctx.ownership[key]
  if (!record) {
    const parsed = parseOwnershipKey(key)
    if (!parsed)
      return refuse(plan, `'${piece}' is not a package (kit-ai) or a file in one (kit-ui/src/…)`)
    plan.summary = `${key} is not owned: nothing to release`
    return finish(ctx, plan, false)
  }
  if (record.mode === 'copy-out') {
    const changed = setRecord(ctx, plan, key, null)
    plan.summary = `release the copy-out of ${PACKAGES_DIR}/${key}`
    plan.notes.push(
      `${record.to} stays: it is the app's own file now, and its importers keep importing it.`,
      `To go back to the package's module, point those imports at the package again and delete ${record.to}.`
    )
    return finish(ctx, plan, changed)
  }
  if (ctx.sealed[key]?.problem) {
    return refuse(plan, `${key} cannot be checked against its release: ${ctx.sealed[key].problem}`)
  }
  if (record.mode === 'eject') return planReleaseEject(ctx, plan, key, request)
  return planReleasePatch(ctx, plan, key, request)
}

/** Up to `limit` lines of unified diff from the release to the tree for differing files. */
function diffFromRelease(ctx, id, differences, limit = 200) {
  const out = []
  const unknown = []
  for (const d of differences) {
    const rel = `${PACKAGES_DIR}/${id}/${d.file}`
    const expected = ctx.sealed[id].files[d.file] ?? null
    const oldBytes = expected
      ? shippedBytes(ctx.root, rel, expected, { version: ctx.sealed[id].mirror })
      : null
    if (expected && !oldBytes) {
      unknown.push(rel)
      continue
    }
    const newBytes = d.kind === 'missing' ? null : readFileSync(path.join(ctx.root, rel))
    if ((oldBytes && isBinary(oldBytes)) || (newBytes && isBinary(newBytes))) {
      out.push(`Binary ${rel} differs`)
      continue
    }
    out.push(
      ...createFilePatch(
        rel,
        oldBytes ? latin1(oldBytes) : null,
        newBytes ? latin1(newBytes) : null
      ).split('\n')
    )
  }
  const lines = out.filter((l, i) => l !== '' || i < out.length - 1)
  return {
    text:
      lines.slice(0, limit).join('\n') +
      (lines.length > limit ? `\n… ${lines.length - limit} more lines` : ''),
    unknown,
  }
}

function planReleaseEject(ctx, plan, id, request) {
  const { differences } = packageDifferences(ctx, id)
  if (differences.length && request.discard) {
    // The app's changes go: every differing file back to the release's bytes, then sealed.
    const unknown = restoreReleaseBytes(ctx, plan, id, differences, new Map())
    if (unknown.length) {
      return refuse(
        plan,
        `the release's bytes of ${unknown.join(', ')} are not here: not in this app's git history, not in a kit mirror`,
        recoverAdvice(ctx, unknown, id)
      )
    }
  } else if (differences.length) {
    const diff = diffFromRelease(ctx, id, differences)
    plan.diff = diff.text
    return refuse(
      plan,
      `${id} differs from ${ctx.sealed[id].release} in ${differences.length} file(s), so it cannot be sealed again:\n${differences.map(d => `  ${d.kind} ${PACKAGES_DIR}/${id}/${d.file}`).join('\n')}${diff.unknown.length ? `\n(no shipped bytes here to diff: ${diff.unknown.join(', ')})` : ''}`,
      [
        `keep the changes as a patch instead: pnpm kit:own ${id} patch --reason "…", then pnpm kit:own ${id} patch --save`,
        `or drop them and seal it as ${ctx.sealed[id].release} has it: pnpm kit:own ${id} release --discard`,
      ]
    )
  }
  const changed = setRecord(ctx, plan, id, null)
  plan.summary = `seal ${id} again: ${differences.length ? `its ${differences.length} changed file(s) put back to` : 'it is'} the release's bytes`
  planTiers(ctx, plan)
  plan.notes.push(
    `kit:verify checks ${id} again, the guard refuses edits to it, and its tests leave the gate.`
  )
  return finish(ctx, plan, changed)
}

function planReleasePatch(ctx, plan, id, request) {
  const { differences } = packageDifferences(ctx, id)
  const saved = savedPatch(ctx, id)
  if (saved.error) return refuse(plan, `${PATCHES_DIR}/${id}.patch cannot be read (${saved.error})`)
  const report = verifyTree(ctx.root)
  const entry = report.packages?.find(p => p.id === id)
  // An edit the patch does not hold is a file that differs from the release AND from the release
  // plus the patch. A patched file put back to the release's bytes (`git checkout -- packages/<id>`
  // before the patch was committed) differs only from the patched side: releasing loses nothing.
  const fromRelease = new Set(differences.map(d => `${PACKAGES_DIR}/${id}/${d.file}`))
  const unsaved =
    entry?.state === 'patched' && saved.exists
      ? entry.differences.filter(d => fromRelease.has(d.path))
      : []
  if (unsaved.length && !request.discard) {
    return refuse(
      plan,
      `${id} has edits the saved patch does not hold:\n${unsaved.map(d => `  ${d.kind} ${d.path}`).join('\n')}\nReleasing puts the release's bytes back and would lose them.`,
      [
        `pnpm kit:own ${id} patch --save   (keep them in the patch first)`,
        `pnpm kit:own ${id} release --discard   (drop them)`,
      ]
    )
  }
  if (!saved.exists && differences.length && !request.discard) {
    return refuse(
      plan,
      `${id} has edits that were never saved:\n${differences.map(d => `  ${d.kind} ${PACKAGES_DIR}/${id}/${d.file}`).join('\n')}\nReleasing puts the release's bytes back and would lose them.`,
      [
        `pnpm kit:own ${id} patch --save   (keep them first)`,
        `pnpm kit:own ${id} release --discard   (drop them)`,
      ]
    )
  }
  const unknown = restoreReleaseBytes(ctx, plan, id, differences, saved.parts)
  if (unknown.length) {
    return refuse(
      plan,
      `the release's bytes of ${unknown.join(', ')} are not here: not in the saved patch, not in this app's git history, not in a kit mirror`,
      recoverAdvice(ctx, unknown, id)
    )
  }
  if (saved.exists) {
    plan.ops.deletes.push(`${PATCHES_DIR}/${id}.patch`)
    plan.writes.push({
      path: `${PATCHES_DIR}/${id}.patch`,
      action: 'delete',
      why: 'the patch is released',
    })
  }
  const lock = readLock(ctx.root)
  if (!('error' in lock) && lockPatchedOf(lock.lock, id)) {
    plan.ops.lock = { [id]: { patched: null } }
    plan.writes.push({ path: LOCK_FILE, action: 'write', why: `${id} as shipped` })
  }
  const changed = setRecord(ctx, plan, id, null)
  plan.summary = `release the patch of ${id}: back to ${ctx.sealed[id].release}`
  planTiers(ctx, plan)
  plan.notes.push(
    `kit:verify checks ${id} as sealed again, the guard refuses edits to it, and its tests leave the gate.`
  )
  return finish(ctx, plan, changed)
}

/**
 * Plan each differing file of a package back to the release's bytes (a file the release does not
 * have is deleted). `parts` are the saved patch's parts by file, for finding the shipped bytes.
 * Returns the paths whose shipped bytes are not here.
 */
function restoreReleaseBytes(ctx, plan, id, differences, parts) {
  const unknown = []
  for (const d of differences) {
    const rel = `${PACKAGES_DIR}/${id}/${d.file}`
    const expected = ctx.sealed[id].files[d.file] ?? null
    if (!expected) {
      plan.ops.deletes.push(rel)
      plan.writes.push({ path: rel, action: 'delete', why: 'not in the release' })
      continue
    }
    const bytes = shippedBytes(ctx.root, rel, expected, {
      part: parts.get(d.file) ?? null,
      version: ctx.sealed[id].mirror,
    })
    if (!bytes) {
      unknown.push(rel)
      continue
    }
    plan.ops.files.push({ path: rel, bytes })
    plan.writes.push({
      path: rel,
      action: d.kind === 'missing' ? 'create' : 'write',
      why: "the release's bytes",
    })
  }
  return unknown
}

// ------------------------------------------------------------------ applying

/**
 * Carry a plan out: the files, the deletions, `.rocketflare.json`, the lock, the tsconfig includes
 * and Biome's skip list, the formatting. Then `kit:verify`, whose result is returned with what was
 * written: `{ written, formatted, verify }`.
 */
export function applyPlan(root, plan) {
  if (plan.status !== 'plan') throw new Error(`a ${plan.status} plan is not applied`)
  const written = []
  // Every path checked before the first write: none climbs out or passes through a symlink.
  for (const rel of [...plan.ops.files.map(f => f.path), ...plan.ops.deletes])
    containedPath(root, rel)
  for (const f of plan.ops.files) {
    mkdirSync(path.dirname(path.join(root, f.path)), { recursive: true })
    writeFileSync(path.join(root, f.path), f.bytes)
    written.push(f.path)
  }
  for (const rel of plan.ops.deletes) {
    rmSync(path.join(root, rel), { force: true })
    written.push(rel)
  }
  if (plan.ops.ownership) {
    const kitManifest = readKitManifest(root)
    writeKitManifestFile(root, withOwnership(kitManifest, plan.ops.ownership))
    written.push(KIT_MANIFEST)
  }
  if (plan.ops.lock) {
    const result = setLockPackages(root, plan.ops.lock)
    if (result.written) written.push(LOCK_FILE)
  }
  for (const edit of plan.ops.tiers || []) {
    writeFileSync(path.join(root, edit.file), edit.text)
    written.push(edit.file)
  }
  let formatted = null
  if (plan.ops.format.length) formatted = formatWritten(root, plan.ops.format)
  let reformatted = null
  if (plan.ops.biome?.length) reformatted = formatPackages(root, plan.ops.biome)
  const verify = verifyTree(root)
  return {
    written,
    formatted,
    reformatted,
    verify: { status: verify.status, exitCode: verify.exitCode },
  }
}

/**
 * Biome's formatter over packages just ejected, in case the app's settings differ from the kit's:
 * `{ ran, changed: [paths] }`. The package is the app's now, so its lint must pass under the app's
 * settings; a file the formatter changes is listed.
 */
export function formatPackages(root, ids) {
  const before = new Map()
  const listing = listSealedFiles(root)
  for (const id of ids) {
    for (const file of listing.packages[id] ?? []) {
      const rel = `${PACKAGES_DIR}/${id}/${file}`
      before.set(rel, hashPath(path.join(root, rel)))
    }
  }
  const r = runBiome(
    root,
    ['format', '--write', '--no-errors-on-unmatched', ...ids.map(id => `${PACKAGES_DIR}/${id}`)],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )
  if (r.error || r.status === null) return { ran: false, changed: [] }
  const changed = [...before]
    .filter(([rel, hash]) => hashPath(path.join(root, rel)) !== hash)
    .map(([rel]) => rel)
  return { ran: true, changed }
}

// ------------------------------------------------------------------ the words

/** The command that carries a plan out: the request again, with `--apply`. */
export function applyCommand(request) {
  const parts = ['pnpm kit:own']
  if (request.all) parts.push('--all')
  else if (request.piece) parts.push(request.piece)
  if (request.mode) parts.push(request.mode)
  if (request.save) parts.push('--save')
  if (request.to) parts.push('--to', request.to)
  if (request.kind) parts.push('--kind', request.kind)
  if (request.reason) parts.push('--reason', JSON.stringify(request.reason))
  if (request.discard) parts.push('--discard')
  parts.push('--apply')
  return parts.join(' ')
}

/** The plan as a person or an agent reads it. */
export function renderPlan(plan, request, result = null) {
  const lines = []
  if (plan.status === 'refused') {
    lines.push(`kit:own: refused, nothing written. ${plan.refusal.reason}`)
    if (plan.refusal.instead.length) {
      lines.push('Instead:')
      for (const line of plan.refusal.instead) lines.push(`  ${line}`)
    }
    if (plan.diff) lines.push('', plan.diff)
    return lines.join('\n')
  }
  if (plan.owned) {
    lines.push(`kit:own: ${plan.summary}.`)
    for (const o of plan.owned) {
      const what =
        o.mode === 'copy-out'
          ? `copy-out to ${o.to}`
          : o.mode === 'patch'
            ? `patch (${o.kind})`
            : 'eject'
      lines.push(`  ${o.key}: ${what}, since ${o.since}${o.reason ? `: ${o.reason}` : ''}`)
    }
  } else {
    const verb = result ? 'done' : plan.status === 'unchanged' ? 'nothing to do' : 'the plan'
    lines.push(`kit:own, ${verb}: ${plan.summary}.`)
  }
  if (plan.conversion) {
    const c = plan.conversion
    lines.push('', '`localEdits` becomes `ownership` (the kit no longer reads `localEdits`):')
    for (const x of c.converted)
      lines.push(`  ${x.path} → ${x.id}: a patch record, opened, nothing saved yet`)
    for (const x of c.dropped) {
      lines.push(
        `  ${x.path}: the app's own file (scaffold), no record needed. Its reason was: ${x.reason || '(none)'}`
      )
    }
    for (const x of c.skipped) lines.push(`  ${x.path ?? '(an entry)'}: left out, ${x.why}`)
  }
  if (plan.status === 'unchanged' && !result) return lines.join('\n')
  if (plan.record) {
    lines.push('', `.rocketflare.json ownership["${plan.record.key}"]:`)
    lines.push(`  before: ${plan.record.before ? JSON.stringify(plan.record.before) : '(none)'}`)
    lines.push(`  after:  ${plan.record.after ? JSON.stringify(plan.record.after) : '(none)'}`)
  }
  if (plan.writes.length) {
    lines.push('', result ? 'Written:' : 'Writes:')
    for (const w of plan.writes) lines.push(`  ${w.action.padEnd(6)} ${w.path}: ${w.why}`)
  }
  if (plan.patch?.files.length) {
    lines.push('', `${plan.patch.path} holds:`)
    for (const f of plan.patch.files) lines.push(`  ${f}`)
  }
  for (const note of plan.notes) lines.push('', note)
  if (result) {
    if (result.formatted) lines.push('', `✔ ${result.formatted}`)
    if (result.reformatted?.ran && result.reformatted.changed.length) {
      lines.push(
        '',
        `Biome reformatted ${result.reformatted.changed.length} file(s) of the ejected package(s): this app's formatter settings differ from the kit's.`
      )
      for (const rel of result.reformatted.changed.slice(0, 20)) lines.push(`  ${rel}`)
    } else if (result.reformatted && !result.reformatted.ran) {
      lines.push(
        '',
        'note: Biome did not run over the ejected package(s): check them with `pnpm lint`.'
      )
    }
    lines.push(
      '',
      `kit:verify: ${result.verify.status} (exit ${result.verify.exitCode})${result.verify.exitCode === EXIT.clean ? '' : ': run `pnpm kit:verify` for the report'}`
    )
  } else if (plan.status === 'plan') {
    lines.push('', `Nothing written. To carry it out: ${applyCommand(request)}`)
  }
  return lines.join('\n')
}

/** The JSON a `--json` run prints: the plan without its internal operations. */
export function planJson(plan, result = null) {
  const { ops, ...rest } = plan
  return { ...rest, status: result ? 'applied' : plan.status, ...(result ? { result } : {}) }
}
