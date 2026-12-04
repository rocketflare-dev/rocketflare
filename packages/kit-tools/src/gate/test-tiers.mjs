/**
 * Which kit packages' tests this repository runs (docs/CONCEPTS.md §4, "Package tests").
 *
 * A kit package (`packages/kit-*`) keeps its tests in `packages/<id>/tests/<kind>/`, and they run
 * in the app's own vitest projects, because the app is the host they drive. Which packages:
 *
 * - in the kit repository (`.rocketflare.json` `app` is null), every package;
 * - in an app, only the packages it has taken over: an `ownership` record with mode `patch` or
 *   `eject`. A sealed package's tests ran when the kit released it, so the app does not collect
 *   them. A `copy-out` record names one file the app copied into its own tree; the package stays
 *   sealed, so it does not count;
 * - `TEST_SEALED_PACKAGES=<id>[,<id>…]` or `=all` adds sealed packages for one run (a person
 *   checking a sealed package against this app). Their host tests run over this app, so a test of
 *   a unit the app removed can fail.
 *
 * This file is the one answer. The web projects collect through `testDirs` (the test kit's
 * `setup/isolation`), the cli and eval apps' vitest configs through `packageTestDirs`, and
 * `pnpm test` and `pnpm gate` print `tiersLine`. Static JSON cannot ask, so two kinds of file hold
 * a written form of it: the three tsconfig `include`s (a copy typechecks only its owned packages'
 * tests) and Biome's `files.includes` (a copy lints no sealed package). `writtenFormEdits` derives
 * both from `ownership` alone (never from the variable), and the app's `tests/config/test-tiers.test.ts`
 * holds them equal; `node packages/kit-tools/bin/test-tiers.mjs --write` rewrites them.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** The variable that adds sealed packages' tests to one run: a comma list of ids, or `all`. */
export const SEALED_TESTS_ENV = 'TEST_SEALED_PACKAGES'

/** The three ways an app owns a piece of a kit package (`.rocketflare.json` `ownership`). */
export const OWNERSHIP_MODES = Object.freeze(['copy-out', 'patch', 'eject'])

/** The modes that make a package's tests the app's to run. */
export const TESTED_MODES = Object.freeze(['patch', 'eject'])

const MANIFEST_FILE = '.rocketflare.json'
const PACKAGE_ID = /^kit-[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * The programs that typecheck package tests, and the test kinds each holds. Every package test is
 * in exactly one: the web app's projects run `api`, `ui` and `config`; the cli's `cli`; the eval
 * app's `evals`. A config that does not exist (an app without a cli) is skipped.
 */
export const TYPECHECK_PROGRAMS = Object.freeze([
  Object.freeze({
    config: 'apps/web/tsconfig.json',
    kinds: Object.freeze(['api', 'ui', 'config']),
  }),
  Object.freeze({ config: 'apps/cli/tsconfig.json', kinds: Object.freeze(['cli']) }),
  Object.freeze({ config: 'apps/evals/tsconfig.json', kinds: Object.freeze(['evals']) }),
])

export const BIOME_CONFIG = 'biome.json'

/** The kit packages in `root`, sorted: every `packages/kit-*` folder. */
export function kitPackages(root) {
  const dir = path.join(root, 'packages')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && PACKAGE_ID.test(e.name))
    .map(e => e.name)
    .sort()
}

/**
 * What is wrong with an `ownership` value, one line each; empty when it is well formed. A missing
 * or null value is no ownership. Keys are a package id (`kit-ai`) or a file inside one
 * (`kit-ui/src/components/Card.tsx`); fields this file does not read are left alone.
 * @param {unknown} ownership
 * @param {string[]} packages the kit packages that exist
 */
export function ownershipProblems(ownership, packages) {
  if (ownership == null) return []
  if (typeof ownership !== 'object' || Array.isArray(ownership)) {
    return ['`ownership` must be an object keyed by package id or package file']
  }
  const problems = []
  for (const [key, record] of Object.entries(ownership)) {
    const at = `ownership["${key}"]`
    const [id, ...rest] = key.split('/')
    const file = rest.join('/')
    if (!PACKAGE_ID.test(id ?? '') || (rest.length > 0 && !file)) {
      problems.push(`${at}: the key must be a package id (kit-ai) or a file in one (kit-ui/src/…)`)
      continue
    }
    if (!packages.includes(id)) {
      problems.push(`${at}: there is no package ${id} (packages: ${packages.join(', ')})`)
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
    if (mode === 'copy-out' && !file) {
      problems.push(`${at}: copy-out names one file of a package, not the package`)
    }
    if (mode !== 'copy-out' && file) {
      problems.push(`${at}: ${mode} takes a whole package; for one file, copy it out`)
    }
    if (mode === 'copy-out' && typeof to !== 'string') {
      problems.push(`${at}.to: copy-out records where the file was copied to`)
    }
    if (kind !== undefined && kind !== 'fix' && kind !== 'change') {
      problems.push(`${at}.kind: fix or change, got ${JSON.stringify(kind)}`)
    }
    for (const [name, value] of Object.entries({ reason, since, to })) {
      if (value !== undefined && typeof value !== 'string') {
        problems.push(`${at}.${name}: must be a string`)
      }
    }
  }
  return problems
}

/**
 * The packages an app has patched or ejected, with the mode, in package order. Throws, naming
 * every problem, when the record is malformed: a test run must not guess which tests to collect.
 * @param {unknown} ownership
 * @param {string[]} packages
 * @returns {{ id: string, mode: 'patch' | 'eject' }[]}
 */
export function ownedPackages(ownership, packages) {
  const problems = ownershipProblems(ownership, packages)
  if (problems.length) {
    throw new Error(`${MANIFEST_FILE} ownership is malformed:\n  ${problems.join('\n  ')}`)
  }
  const records = /** @type {Record<string, { mode: string }>} */ (ownership ?? {})
  return packages
    .filter(id => TESTED_MODES.includes(records[id]?.mode))
    .map(id => ({ id, mode: /** @type {'patch' | 'eject'} */ (records[id].mode) }))
}

/**
 * The sealed packages `TEST_SEALED_PACKAGES` adds: none when unset or empty, every one for `all`.
 * Throws on an id that is not a package, so a typo never runs fewer tests than asked for.
 * @param {string | undefined} value
 * @param {string[]} packages
 */
export function sealedOverride(value, packages) {
  const raw = String(value ?? '').trim()
  if (!raw) return []
  if (raw === 'all') return [...packages]
  const ids = raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  const unknown = ids.filter(id => !packages.includes(id))
  if (unknown.length) {
    throw new Error(
      `${SEALED_TESTS_ENV}: no package ${unknown.join(', ')} (one of ${packages.join(', ')}, or all)`
    )
  }
  return packages.filter(id => ids.includes(id))
}

/** `.rocketflare.json` in `root`, parsed, or null when there is none. */
export function readManifestFile(root) {
  const file = path.join(root, MANIFEST_FILE)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8'))
}

/**
 * @typedef {{
 *   repository: 'kit' | 'app',
 *   packages: string[],
 *   owned: { id: string, mode: 'patch' | 'eject' }[],
 *   forced: string[],
 *   collected: string[],
 *   sealed: string[],
 *   skipped: string[],
 * }} TestTiers
 *   `packages` every kit package; `owned` the app's patched and ejected ones; `forced` sealed ones
 *   the variable added; `collected` whose tests this run collects; `sealed` not owned (in the kit,
 *   none); `skipped` sealed and not collected
 */

/**
 * The answer for `root`.
 * @param {string} root the repository root
 * @param {{ env?: Record<string, string | undefined>, manifest?: unknown }} [options] `manifest`
 *   stands in for the file (the rename asks as the app it is about to become)
 * @returns {TestTiers}
 */
export function testTiers(root, options = {}) {
  const env = options.env ?? process.env
  const manifest =
    options.manifest !== undefined ? options.manifest : readManifestFile(path.resolve(root))
  const packages = kitPackages(path.resolve(root))
  const m = /** @type {{ app?: unknown, ownership?: unknown } | null} */ (manifest)
  // The kit always has its manifest; a checkout without one is read as an app that owns nothing.
  if (m != null && m.app == null) {
    return {
      repository: 'kit',
      packages,
      owned: [],
      forced: [],
      collected: [...packages],
      sealed: [],
      skipped: [],
    }
  }
  const owned = ownedPackages(m?.ownership, packages)
  const ownedIds = owned.map(o => o.id)
  const forced = sealedOverride(env[SEALED_TESTS_ENV], packages).filter(
    id => !ownedIds.includes(id)
  )
  const collected = packages.filter(id => ownedIds.includes(id) || forced.includes(id))
  const sealed = packages.filter(id => !ownedIds.includes(id))
  return {
    repository: 'app',
    packages,
    owned,
    forced,
    collected,
    sealed,
    skipped: sealed.filter(id => !forced.includes(id)),
  }
}

/**
 * The one line `pnpm test`, `pnpm gate` and `pnpm gate --list` print about package tests.
 * @param {TestTiers} tiers
 */
export function tiersLine(tiers) {
  if (tiers.repository === 'kit') {
    return `package tests: every package's (${tiers.packages.length}), the kit repository`
  }
  const how = `${SEALED_TESTS_ENV}=<id>[,<id>…]|all runs a sealed package's too`
  const owned = tiers.owned.map(o => `${o.id} (${o.mode === 'patch' ? 'patched' : 'ejected'})`)
  const forced = tiers.forced.map(id => `${id} (${SEALED_TESTS_ENV})`)
  const ran = [...owned, ...forced]
  if (ran.length === 0) {
    return `package tests: not collected — the ${tiers.skipped.length} sealed packages' tests ran in the kit's release; ${how}`
  }
  const rest = tiers.skipped.length
    ? `; the ${tiers.skipped.length} other sealed packages' are not (${how})`
    : ''
  return `package tests: ${ran.join(', ')} collected, over this app${rest}`
}

/**
 * The folders of one kind of test the run collects: `packages/<id>/tests/<kind>` for each collected
 * package that has one, absolute, in package order.
 * @param {string} root
 * @param {string} kind `api`, `ui`, `config`, `cli`, `evals`
 * @param {TestTiers} [tiers]
 */
export function packageTestDirs(root, kind, tiers = testTiers(root)) {
  return tiers.collected
    .map(id => path.join(path.resolve(root), 'packages', id, 'tests', kind))
    .filter(dir => existsSync(dir))
}

// ---------------------------------------------------------------- the written forms

/** A tsconfig `include` entry this file writes: anything under a kit package's `tests/`. */
const TEST_INCLUDE = /^(?:\.\.\/)*packages\/kit-[^/]+\/tests\//

/** A Biome `files.includes` entry this file writes: one whole kit package left out. */
const BIOME_SKIP = /^!packages\/kit-[a-z0-9-]+$/

/**
 * The packages whose tests the written forms name: every one in the kit, the owned ones in an app.
 * Never the variable's: a file in git does not change for one run.
 * @param {TestTiers} tiers
 */
function writtenPackages(tiers) {
  return tiers.repository === 'kit' ? tiers.packages : tiers.owned.map(o => o.id)
}

/**
 * The package-test entries one tsconfig's `include` holds. In the kit, one glob per kind over
 * every package; in an app, one entry per owned package and kind it has.
 * @param {string} root
 * @param {{ config: string, kinds: readonly string[] }} program
 * @param {TestTiers} tiers
 */
export function typecheckIncludes(root, program, tiers) {
  const up = path.relative(path.dirname(path.join(root, program.config)), root) || '.'
  const at = rest => path.posix.join(up.split(path.sep).join('/'), 'packages', rest)
  if (tiers.repository === 'kit') return program.kinds.map(kind => at(`kit-*/tests/${kind}/**/*`))
  return writtenPackages(tiers).flatMap(id =>
    program.kinds
      .filter(kind => existsSync(path.join(root, 'packages', id, 'tests', kind)))
      .map(kind => at(`${id}/tests/${kind}/**/*`))
  )
}

/**
 * Biome's skip entries: in an app, every sealed package (a sealed package is the kit's, linted by
 * its release); none in the kit. An ejected or patched package is the app's, so Biome lints it.
 * @param {TestTiers} tiers
 */
export function biomeSkips(tiers) {
  return tiers.repository === 'kit' ? [] : tiers.sealed.map(id => `!packages/${id}`)
}

/**
 * The files whose written form differs from `tiers`, each with its text as it should be. `read`
 * returns a file's current text (the rename passes its edits in progress); a missing file is
 * skipped. Only the package-test entries of `include` and the package skips of Biome's
 * `files.includes` are touched; every other entry, and the rest of the file, stays as written.
 * @param {string} root
 * @param {TestTiers} tiers
 * @param {{ read?: (rel: string) => string | null }} [options]
 * @returns {{ file: string, text: string, now: string[], want: string[] }[]}
 */
export function writtenFormEdits(root, tiers, options = {}) {
  const read =
    options.read ??
    (rel => (existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), 'utf8') : null))
  const out = []
  for (const program of TYPECHECK_PROGRAMS) {
    const text = read(program.config)
    if (text == null) continue
    const edit = rewriteArray(
      text,
      ['include'],
      TEST_INCLUDE,
      typecheckIncludes(root, program, tiers)
    )
    if (edit) out.push({ file: program.config, ...edit })
  }
  const biome = read(BIOME_CONFIG)
  if (biome != null) {
    const edit = rewriteArray(biome, ['files', 'includes'], BIOME_SKIP, biomeSkips(tiers))
    if (edit) out.push({ file: BIOME_CONFIG, ...edit })
  }
  return out
}

/**
 * The array at `keys` in a JSON text with the entries matching `owns` replaced by `want` (where the
 * first of them stood, else at the end), or null when it already holds exactly those. The array is
 * printed as Biome prints one: on one line when it fits in 100 columns, else one entry a line.
 */
function rewriteArray(text, keys, owns, want) {
  const parsed = JSON.parse(text)
  const current = keys.reduce((v, k) => v?.[k], parsed)
  if (!Array.isArray(current)) return null
  const now = current.filter(e => typeof e === 'string' && owns.test(e))
  if (now.length === want.length && now.every((e, i) => e === want[i])) return null
  const first = current.findIndex(e => typeof e === 'string' && owns.test(e))
  const kept = current.filter(e => !(typeof e === 'string' && owns.test(e)))
  const at = first === -1 ? kept.length : first
  const next = [...kept.slice(0, at), ...want, ...kept.slice(at)]
  const span = arraySpan(text, keys)
  if (!span) throw new Error(`cannot find ${keys.join('.')} in the file`)
  const lineStart = text.lastIndexOf('\n', span.key) + 1
  const indent = /^\s*/.exec(text.slice(lineStart))?.[0] ?? ''
  const prefix = text.slice(lineStart, span.open)
  const suffix = /^\s*,/.test(text.slice(span.close + 1)) ? ',' : ''
  const flat = `[${next.map(e => JSON.stringify(e)).join(', ')}]`
  const printed =
    next.length === 0
      ? '[]'
      : prefix.length + flat.length + suffix.length <= 100
        ? flat
        : `[\n${next.map(e => `${indent}  ${JSON.stringify(e)}`).join(',\n')}\n${indent}]`
  return {
    text: text.slice(0, span.open) + printed + text.slice(span.close + 1),
    now,
    want,
  }
}

/**
 * Where the array at `keys` sits in `text`: the offset of its key, of `[` and of the matching `]`.
 * Walks the text as JSON (strings and nesting), so a key of the same name deeper down, or inside a
 * string, is never taken for it.
 */
function arraySpan(text, keys) {
  let i = 0
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) i++
  }
  const str = () => {
    const start = i++
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1
    i++
    return JSON.parse(text.slice(start, i))
  }
  /** Skips one value; returns its [start, end] offsets. */
  const value = () => {
    ws()
    const start = i
    if (text[i] === '"') str()
    else if (text[i] === '{' || text[i] === '[') {
      const close = text[i] === '{' ? '}' : ']'
      i++
      ws()
      while (text[i] !== close) {
        if (close === '}') {
          ws()
          str()
          ws()
          i++ // :
        }
        value()
        ws()
        if (text[i] === ',') i++
        ws()
      }
      i++
    } else {
      while (i < text.length && !/[\s,}\]]/.test(text[i])) i++
    }
    return [start, i - 1]
  }
  /** In the object at `i`, the value of `key`: [keyOffset, start, end], or null. */
  const member = key => {
    ws()
    if (text[i] !== '{') return null
    i++
    ws()
    while (text[i] !== '}') {
      ws()
      const keyAt = i
      const k = str()
      ws()
      i++ // :
      ws()
      if (k === key) return { keyAt, valueAt: i }
      value()
      ws()
      if (text[i] === ',') i++
      ws()
    }
    return null
  }
  let keyAt = 0
  for (const key of keys) {
    const found = member(key)
    if (!found) return null
    keyAt = found.keyAt
    i = found.valueAt
  }
  if (text[i] !== '[') return null
  const [open, close] = value()
  return { key: keyAt, open, close }
}
