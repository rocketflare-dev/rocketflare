/**
 * The ownership record: `.rocketflare.json` `ownership` and `overrides`, one schema, one reader and
 * one writer. Every tool that asks "does the app own this piece?" reads it here: `pnpm kit:verify`
 * (`./verify-lib.mjs`), the test tiers (`../gate/test-tiers.mjs`), the guard
 * (`../guard/kit-guard-lib.mjs`), `pnpm kit:own` (`./own-lib.mjs`) and the upgrader.
 *
 * **`ownership`**, an object keyed by the piece owned:
 *
 *     "kit-mcp":                        { "mode": "patch", "kind": "fix", "reason": "…", "since": "1.0.0" }
 *     "kit-ui":                         { "mode": "eject", "reason": "…", "since": "1.0.0" }
 *     "kit-ui/src/components/Card.tsx": { "mode": "copy-out", "to": "apps/web/src/ui/own/kit-ui/components/Card.tsx", "since": "1.0.0" }
 *
 * - The key is a sealed package id (`kit-<name>`, or `plugin-<id>` for an installed plugin's
 *   package) for `patch` and `eject`, which take a whole package, and a file inside one
 *   (`<id>/<path in the package>`) for `copy-out`. Both kinds share the one map.
 * - `mode` is `copy-out`, `patch` or `eject`.
 * - `reason` says what the app needed and why, required for `patch` and `eject`, optional for
 *   `copy-out` (the copy is the app's file, and says so itself).
 * - `kind` is `fix` (a kit bug, worth reporting) or `change` (the app's choice): required for
 *   `patch`, optional for the others.
 * - `since` is the kit version the record was made at.
 * - `to` (copy-out only) is the app path the file was copied to.
 * - A patch's diff is not in the record: it is `patches/<id>.patch`, and its digest is in the lock.
 * - Fields this reader does not know are kept on rewrite, so a later release can add one.
 *
 * **`overrides`**, an object keyed by a dependency name: `{ "version": "4.14.0", "reason": "…",
 * "since"?: "1.0.0" }`, the version the app resolves instead of the release's and why. `kit:verify`
 * accepts that version, and only that one, for that name.
 *
 * Two levels of problem. `ownershipProblems` and `overridesProblems` are the shape: every reader
 * refuses a record that breaks it rather than guess (`kit:verify` exits 2, the test run stops, the
 * guard fails open). `reasonProblems` is the quality of a reason: `kit:own` refuses a thin one and
 * the guard's Stop check asks for a better one, but a test run does not stop for it.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { formatJson } from '../repository/json-format.mjs'
import {
  byteOrder,
  KIT_MANIFEST,
  PACKAGES_DIR,
  packageKindOf,
  SEALED_PACKAGE_RE,
  sealedPackageOf,
} from './release-manifest.mjs'

/** The three ways an app owns a piece of a sealed package. */
export const OWNERSHIP_MODES = Object.freeze(['copy-out', 'patch', 'eject'])
/** The modes that make a whole package the app's: its tests run in the app's gate. */
export const PACKAGE_MODES = Object.freeze(['patch', 'eject'])
export const KINDS = Object.freeze(['fix', 'change'])

/** Shortest reason accepted: long enough to say what and why. */
export const REASON_MIN = 20

const VAGUE_REASON =
  /^\s*(?:(?:the\s+)?user\s+(?:asked|wanted|requested|said)|as\s+(?:asked|requested)|requested|asked\s+for|needed|required|per\s+(?:the\s+)?(?:user|request)|because\s+(?:i|we)\s+(?:had|needed)\s+to)\b/i

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
/** An npm package name, scoped or not. */
const DEPENDENCY_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/

/** The order a record's known fields are written in; unknown ones follow in their own order. */
const FIELD_ORDER = ['mode', 'kind', 'reason', 'since', 'to']

/** The `$ownership` / `$overrides` notes `.rocketflare.json` carries beside the two keys. */
export const OWNERSHIP_NOTE =
  'The pieces of the sealed packages (the kit\'s `packages/kit-*`, and installed plugins\' `packages/plugin-*`) this app has taken as its own, written by `pnpm kit:own` (docs/CONCEPTS.md §13): `{ "<package>": { mode: "patch"|"eject", kind?, reason, since } }` for a whole package (a patch\'s diff is `patches/<package>.patch`), `{ "<package>/<file>": { mode: "copy-out", to, since } }` for one file copied into the app. `pnpm kit:verify` checks the rest is the release\'s; `kit:own <piece> release` gives a piece back.'
export const OVERRIDES_NOTE =
  'Third-party versions this app resolves instead of the ones the kit release was tested with: `{ "<dependency>": { version, reason, since? } }`. `pnpm kit:verify` accepts exactly that version for that name, and an upgrade re-applies it.'

// ------------------------------------------------------------------ the shape

/** `{ id, file }` for an ownership key: `file` is null for a whole package. Null when malformed. */
export function parseOwnershipKey(key) {
  if (typeof key !== 'string') return null
  const [id, ...rest] = key.split('/')
  const file = rest.join('/')
  if (!SEALED_PACKAGE_RE.test(id ?? '') || (rest.length > 0 && !file)) return null
  if (rest.some(part => part === '' || part === '.' || part === '..')) return null
  return { id, file: rest.length ? file : null }
}

/** An app path a copy-out may record: relative, inside the repository, outside the packages. */
export function appPathProblem(rel) {
  if (typeof rel !== 'string' || rel === '') return 'must be a path'
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.includes('\\')) {
    return 'must be a repository-relative POSIX path'
  }
  if (rel.split('/').some(part => part === '' || part === '.' || part === '..')) {
    return 'must not climb out with `..`'
  }
  const [top, folder] = rel.split('/')
  if (top === PACKAGES_DIR && packageKindOf(folder) !== null) {
    return 'must be in the app, not inside a sealed package'
  }
  return null
}

/**
 * What is wrong with an `ownership` value, one line each; empty when it is well formed. A missing
 * or null value is no ownership. `packages`, when given, are the package ids that exist: a key
 * naming another is a problem.
 * @param {unknown} ownership
 * @param {string[] | null} [packages]
 */
export function ownershipProblems(ownership, packages = null) {
  if (ownership == null) return []
  if (typeof ownership !== 'object' || Array.isArray(ownership)) {
    return ['`ownership` must be an object keyed by package id or package file']
  }
  const problems = []
  for (const [key, record] of Object.entries(ownership)) {
    const at = `ownership["${key}"]`
    const parsed = parseOwnershipKey(key)
    if (!parsed) {
      problems.push(
        `${at}: the key must be a package id (kit-ai, plugin-orders) or a file in one (kit-ui/src/…)`
      )
      continue
    }
    if (packages && !packages.includes(parsed.id)) {
      problems.push(`${at}: there is no package ${parsed.id} (packages: ${packages.join(', ')})`)
      continue
    }
    if (record == null || typeof record !== 'object' || Array.isArray(record)) {
      problems.push(`${at}: must be an object with a mode`)
      continue
    }
    const { mode, kind, reason, since, to } = /** @type {Record<string, unknown>} */ (record)
    if (typeof mode !== 'string' || !OWNERSHIP_MODES.includes(mode)) {
      problems.push(`${at}.mode: one of ${OWNERSHIP_MODES.join(', ')}, got ${JSON.stringify(mode)}`)
      continue
    }
    if (mode === 'copy-out' && !parsed.file) {
      problems.push(`${at}: copy-out names one file of a package, not the package`)
    }
    if (mode !== 'copy-out' && parsed.file) {
      problems.push(`${at}: ${mode} takes a whole package; for one file, copy it out`)
    }
    if (mode === 'copy-out') {
      const bad = appPathProblem(to)
      if (to === undefined) problems.push(`${at}.to: copy-out records where the file was copied to`)
      else if (bad) problems.push(`${at}.to: ${bad}`)
    } else if (to !== undefined) {
      problems.push(`${at}.to: only a copy-out records a destination`)
    }
    if (kind === undefined ? mode === 'patch' : !KINDS.includes(/** @type {string} */ (kind))) {
      problems.push(`${at}.kind: fix or change, got ${JSON.stringify(kind)}`)
    }
    if (reason === undefined) {
      if (mode !== 'copy-out') problems.push(`${at}.reason: ${mode} records why`)
    } else if (typeof reason !== 'string' || reason.trim() === '') {
      problems.push(`${at}.reason: must be a sentence`)
    }
    if (typeof since !== 'string' || !VERSION_RE.test(since)) {
      problems.push(`${at}.since: the kit version it was recorded at, got ${JSON.stringify(since)}`)
    }
  }
  return problems
}

/** What is wrong with a reason as an explanation; empty when it says what and why. */
export function reasonProblems(reason) {
  const text = typeof reason === 'string' ? reason.trim() : ''
  if (text.length < REASON_MIN) {
    return [`the reason must say what changed and why, in at least ${REASON_MIN} characters`]
  }
  if (VAGUE_REASON.test(text))
    return ['the reason must say why the change is needed, not who asked']
  return []
}

/**
 * What is wrong with an `overrides` value; empty when it is well formed.
 * @param {unknown} overrides
 */
export function overridesProblems(overrides) {
  if (overrides == null) return []
  if (typeof overrides !== 'object' || Array.isArray(overrides)) {
    return ['`overrides` must be an object keyed by dependency name']
  }
  const problems = []
  for (const [name, record] of Object.entries(overrides)) {
    const at = `overrides["${name}"]`
    if (!DEPENDENCY_RE.test(name)) {
      problems.push(`${at}: the key must be a dependency name`)
      continue
    }
    if (record == null || typeof record !== 'object' || Array.isArray(record)) {
      problems.push(`${at}: must be { version, reason }`)
      continue
    }
    const { version, reason, since } = /** @type {Record<string, unknown>} */ (record)
    if (typeof version !== 'string' || version.trim() === '') {
      problems.push(`${at}.version: the version the app resolves instead`)
    }
    if (typeof reason !== 'string' || reason.trim() === '') {
      problems.push(`${at}.reason: why the app needs that version`)
    }
    if (since !== undefined && (typeof since !== 'string' || !VERSION_RE.test(since))) {
      problems.push(`${at}.since: a kit version, got ${JSON.stringify(since)}`)
    }
  }
  return problems
}

// ------------------------------------------------------------------ the reader

/**
 * @typedef {{ mode: 'copy-out' | 'patch' | 'eject', kind?: 'fix' | 'change', reason?: string,
 *   since: string, to?: string, [field: string]: unknown }} OwnershipRecord
 */

/**
 * The records of `.rocketflare.json` (already parsed) split by what they own:
 * `{ records, packages: { [id]: record }, files: { [key]: record }, overrides, problems }`. With
 * problems the split is empty: a caller refuses, never guesses.
 * @param {unknown} kitManifest
 * @param {{ packages?: string[] | null }} [options]
 */
export function readOwnership(kitManifest, options = {}) {
  const m = /** @type {{ ownership?: unknown, overrides?: unknown } | null} */ (kitManifest)
  const problems = [
    ...ownershipProblems(m?.ownership, options.packages ?? null),
    ...overridesProblems(m?.overrides),
  ]
  const out = { records: {}, packages: {}, files: {}, overrides: {}, problems }
  if (problems.length) return out
  for (const [key, record] of Object.entries(m?.ownership ?? {})) {
    out.records[key] = record
    if (key.includes('/')) out.files[key] = record
    else out.packages[key] = record
  }
  out.overrides = { ...(m?.overrides ?? {}) }
  return out
}

/** The mode a package is owned in (`patch`, `eject`), or null when it is sealed or unreadable. */
export function packageMode(kitManifest, id) {
  const record = /** @type {any} */ (kitManifest)?.ownership?.[id]
  return record && PACKAGE_MODES.includes(record.mode) ? record.mode : null
}

/**
 * Whether the app has left the kit: it has kit packages, and `ownership` records every one of them
 * as ejected. Nothing of the kit is then sealed and no kit release is taken, so the tools that
 * exist for the kit's seal and its upgrades stand down by themselves: the guard stops steering
 * scaffold edits and the update check stops offering releases. `kit:own <package> release` on any
 * one of them brings both back. `packages` is the list of kit packages in the tree (`kitPackages`
 * in the test tiers); a plugin package in it is not counted.
 *
 * Installed plugin packages do not change the answer: a plugin is released on its own clock and
 * from its own repository, so an app that took every kit package keeps its plugins sealed (the
 * guard still refuses edits to them, `kit:verify` still checks them) until it ejects each one.
 * @param {unknown} kitManifest
 * @param {readonly string[]} packages
 */
export function leftTheKit(kitManifest, packages) {
  const kit = packages.filter(id => packageKindOf(id) === 'kit')
  return kit.length > 0 && kit.every(id => packageMode(kitManifest, id) === 'eject')
}

/** The one line that says what leaving the kit changes, for `kit:own` and the guard. */
export const LEFT_THE_KIT_LINE =
  'Every kit package is ejected, so this app has left the kit: nothing of the kit is sealed and no kit release is taken. The guard stops steering scaffold edits (it still refuses hand edits to generated files, and edits to an installed plugin package it has not ejected) and the update check stops offering releases; `pnpm kit:own <package> release` on any package brings both back (docs/CONCEPTS.md §13).'

// ------------------------------------------------------------------ the writer

/** A record with its fields in the written order. */
export function orderRecord(record) {
  const out = {}
  for (const field of FIELD_ORDER) if (record[field] !== undefined) out[field] = record[field]
  for (const [field, value] of Object.entries(record)) {
    if (!(field in out) && value !== undefined) out[field] = value
  }
  return out
}

/** An `ownership` object with its keys in byte order and each record's fields in order. */
export function orderOwnership(ownership) {
  const out = {}
  for (const key of Object.keys(ownership).sort(byteOrder)) out[key] = orderRecord(ownership[key])
  return out
}

/**
 * The manifest with `ownership` (and `overrides`, when given) set, and `localEdits` gone. The keys
 * take `localEdits`' place when it was there, else follow `guard`, else go at the end; each comes
 * with its `$` note. Every other key keeps its place and its value.
 */
export function withOwnership(manifest, ownership, overrides = undefined) {
  const insert = []
  if (!('ownership' in manifest)) insert.push(['$ownership', OWNERSHIP_NOTE], ['ownership', null])
  if (overrides !== undefined && !('overrides' in manifest)) {
    insert.push(['$overrides', OVERRIDES_NOTE], ['overrides', null])
  }
  const legacy = k => k === '$localEdits' || k === 'localEdits'
  const entries = Object.entries(manifest)
  const out = []
  let placed = insert.length === 0
  for (const [key, value] of entries) {
    if (legacy(key)) {
      if (!placed) out.push(...insert)
      placed = true
      continue
    }
    out.push([key, value])
    if (key === 'guard' && !placed && !entries.some(([k]) => legacy(k))) {
      out.push(...insert)
      placed = true
    }
  }
  if (!placed) out.push(...insert)
  const result = Object.fromEntries(out)
  result.ownership = orderOwnership(ownership)
  if (overrides !== undefined) result.overrides = overrides
  return result
}

/** `.rocketflare.json` at `root`, parsed. Throws when it is missing or not JSON. */
export function readKitManifestFile(root) {
  return JSON.parse(readFileSync(path.join(root, KIT_MANIFEST), 'utf8'))
}

/** Write `.rocketflare.json` in Biome's JSON layout. */
export function writeKitManifestFile(root, manifest) {
  writeFileSync(path.join(root, KIT_MANIFEST), formatJson(manifest))
}

// ------------------------------------------------------------------ from `localEdits`

/**
 * The 0.x record, `localEdits` (`[{ path, kind, reason, seamConsidered, date }]`), as `ownership`.
 *
 * - An entry whose path is inside a sealed package becomes a `patch` record for that package, with
 *   the entry's kind and reason (two entries in one package join their reasons). No patch file
 *   comes with it: the record is a patch opened and not yet saved, which `kit:verify` passes while
 *   the package is still the release's and names `kit:own <id> patch --save` once it differs.
 * - Any other entry is a scaffold file, the app's own from birth: it needs no record, and is
 *   returned in `dropped` so the caller can show its reason before it goes.
 *
 * `packageOf(path)` places a path in a package (`{ id }` or null); the default reads the path as it
 * stands (`packages/kit-<id>/…`, `packages/plugin-<id>/…`). A 0.x copy's paths are older (`apps/web/src/…`): the replant
 * passes the map from the release it replants from.
 * @param {unknown} localEdits
 * @param {{ since: string, packageOf?: (p: string) => { id: string } | null,
 *   existing?: Record<string, OwnershipRecord> }} options
 */
export function convertLocalEdits(localEdits, options) {
  const packageOf =
    options.packageOf ??
    (p => {
      const placed = sealedPackageOf(p)
      return placed ? { id: placed.id } : null
    })
  const ownership = { ...(options.existing ?? {}) }
  const converted = []
  const dropped = []
  const skipped = []
  for (const entry of Array.isArray(localEdits) ? localEdits : []) {
    const p = typeof entry?.path === 'string' ? entry.path : null
    if (!p) {
      skipped.push({ entry, why: 'it has no path' })
      continue
    }
    const kind = KINDS.includes(entry.kind) ? entry.kind : 'change'
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : ''
    const placed = packageOf(p)
    if (!placed) {
      dropped.push({ path: p, kind, reason })
      continue
    }
    const current = ownership[placed.id]
    if (current && current.mode !== 'patch') {
      skipped.push({ entry, why: `${placed.id} is already owned as ${current.mode}` })
      continue
    }
    const said = `${p}: ${reason || '(no reason was recorded)'}`
    ownership[placed.id] = current
      ? {
          ...current,
          kind: current.kind === 'fix' && kind === 'fix' ? 'fix' : 'change',
          reason: current.reason ? `${current.reason}; ${said}` : said,
        }
      : { mode: 'patch', kind, reason: said, since: options.since }
    converted.push({ path: p, id: placed.id })
  }
  return { ownership: orderOwnership(ownership), converted, dropped, skipped }
}
