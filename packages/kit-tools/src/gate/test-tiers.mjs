/**
 * Which kit packages' tests this repository runs (docs/CONCEPTS.md §13.6, "The gate in an app").
 *
 * A kit package (`packages/kit-*`, and an installed plugin's `packages/plugin-*`) keeps its tests
 * in `packages/<id>/tests/<kind>/`, and they run in the app's own vitest projects, because the app
 * is the host they drive. Which packages:
 *
 * - in the kit repository (`.rocketflare.json` `app` is null), every package;
 * - in an app, none by default, edited or not: a package's tests ran when the kit released it,
 *   and an edit or an ownership record never pulls them into the app's gate. The app's gate runs
 *   its own tests and the conformance suites;
 * - `TEST_KIT_PACKAGES=<id>[,<id>…]` or `=all` adds packages for one run (a person checking an
 *   edited package against this app). Their host tests run over this app, so a test of a unit the
 *   app removed can fail. `TEST_SEALED_PACKAGES`, the old name, is still read, with a line saying so;
 * - a plugin package the app wrote itself (no release manifest, no lock row) is not in the tiers:
 *   it is the app's, so Biome lints it, and its tests are the plugin tooling's to collect.
 *
 * This file is the one answer. The web projects collect through `testDirs` (the test kit's
 * `setup/isolation`), the cli and eval apps' vitest configs through `packageTestDirs`, and
 * `pnpm test` and `pnpm gate` print `tiersLine`. Static JSON cannot ask, so two kinds of file hold
 * a written form of what kind of repository this is: the three tsconfig `include`s (the kit
 * typechecks every package's tests, an app none) and Biome's `files.includes` (an app lints no kit
 * or installed plugin package). `writtenFormEdits` derives both from the repository and its
 * packages, never from `ownership` or the variable; the app's `tests/config/test-tiers.test.ts`
 * holds them equal, and `node packages/kit-tools/bin/test-tiers.mjs --write` rewrites them (the
 * rename and `plugin add` run it).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { PACKAGE_KINDS } from '../repository/source-roots.mjs'
import { OWNERSHIP_MODES, ownershipProblems, PACKAGE_MODES } from '../upgrade/ownership.mjs'
import {
  classifyPluginFolders,
  packageKindOf,
  SEALED_PACKAGE_RE,
  sealedPackageFolders,
} from '../upgrade/release-manifest.mjs'

// The record's one schema lives with its reader and writer; these two stay exported here, where
// the app's own tests first found them.
export { OWNERSHIP_MODES, ownershipProblems }

/** The variable that adds kit packages' tests to one run: a comma list of ids, or `all`. */
export const KIT_TESTS_ENV = 'TEST_KIT_PACKAGES'

/**
 * The variable's old name, still read when `TEST_KIT_PACKAGES` is unset.
 * @deprecated Use KIT_TESTS_ENV.
 */
export const SEALED_TESTS_ENV = 'TEST_SEALED_PACKAGES'

/**
 * The ownership modes that once made a package's tests the app's to run.
 * @deprecated No replacement: an ownership record no longer pulls a package's tests in.
 */
export const TESTED_MODES = PACKAGE_MODES

const MANIFEST_FILE = '.rocketflare.json'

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

/** The kit packages in `root`, sorted: every `packages/kit-*` folder (no plugin package). */
export function kitPackages(root) {
  const dir = path.join(root, 'packages')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && packageKindOf(e.name) === 'kit')
    .map(e => e.name)
    .sort()
}

/**
 * The sealed packages whose tests the tiers sort, sorted: in the kit repository every package
 * folder; in an app the kit packages and the installed plugin packages (`classifyPluginFolders`),
 * never the app's own plugins, plus `extra` (the upgrader asks over a release tree, which holds
 * none of the app's plugins).
 * @param {string} root
 * @param {{ kit: boolean, extra?: readonly string[] }} options
 */
export function tieredPackages(root, { kit, extra = [] }) {
  const folders = sealedPackageFolders(root)
  const plugins = kit ? null : classifyPluginFolders(root)
  const ids = folders.filter(
    id =>
      kit ||
      packageKindOf(id) === 'kit' ||
      plugins?.sealed.includes(id) ||
      plugins?.kit.includes(id)
  )
  return [...new Set([...ids, ...extra.filter(id => SEALED_PACKAGE_RE.test(id))])].sort()
}

/**
 * The packages an app has patched or ejected, with the mode, in package order. Throws, naming
 * every problem, when the record is malformed.
 * @deprecated No replacement: an ownership record no longer pulls a package's tests in.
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
 * The packages `TEST_KIT_PACKAGES` adds: none when unset or empty, every one for `all`. Throws on
 * an id that is not a package, so a typo never runs fewer tests than asked for.
 * @param {string | undefined} value
 * @param {string[]} packages
 * @param {string} [name] the variable the value came from, named in the error
 */
export function sealedOverride(value, packages, name = KIT_TESTS_ENV) {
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
      `${name}: no package ${unknown.join(', ')} (one of ${packages.join(', ')}, or all)`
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
 *   forced: string[],
 *   collected: string[],
 *   skipped: string[],
 *   variable: string | null,
 * }} TestTiers
 *   `packages` every kit package and installed plugin package; `forced` those the variable added;
 *   `collected` whose tests this run collects; `skipped` not collected; `variable` the name the
 *   request was read from (`TEST_SEALED_PACKAGES` when only the old name was set), null for none
 */

/** The request for one run: the value and the name it came from (the old name as an alias). */
function requested(env) {
  const now = String(env[KIT_TESTS_ENV] ?? '').trim()
  if (now) return { value: now, name: KIT_TESTS_ENV }
  const old = String(env[SEALED_TESTS_ENV] ?? '').trim()
  if (old) return { value: old, name: SEALED_TESTS_ENV }
  return { value: '', name: null }
}

/**
 * The answer for `root`.
 * @param {string} root the repository root
 * @param {{ env?: Record<string, string | undefined>, manifest?: unknown,
 *   plugins?: readonly string[] }} [options] `manifest` stands in for the file (the rename asks as
 *   the app it is about to become); `plugins` adds installed plugin packages a release tree lacks
 * @returns {TestTiers}
 */
export function testTiers(root, options = {}) {
  const env = options.env ?? process.env
  const manifest =
    options.manifest !== undefined ? options.manifest : readManifestFile(path.resolve(root))
  const m = /** @type {{ app?: unknown } | null} */ (manifest)
  const packages = tieredPackages(path.resolve(root), {
    kit: m != null && m.app == null,
    extra: options.plugins ?? [],
  })
  // The kit always has its manifest; a checkout without one is read as an app that owns nothing.
  if (m != null && m.app == null) {
    return {
      repository: 'kit',
      packages,
      forced: [],
      collected: [...packages],
      skipped: [],
      variable: null,
    }
  }
  const request = requested(env)
  const forced = sealedOverride(request.value, packages, request.name ?? KIT_TESTS_ENV)
  return {
    repository: 'app',
    packages,
    forced,
    collected: [...forced],
    skipped: packages.filter(id => !forced.includes(id)),
    variable: forced.length > 0 ? request.name : null,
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
  const how = `${KIT_TESTS_ENV}=<id>[,<id>…]|all runs a package's`
  if (tiers.forced.length === 0) {
    return `package tests: not collected — the ${tiers.skipped.length} kit packages' tests ran in the kit's release; ${how}`
  }
  const rest = tiers.skipped.length
    ? `; the ${tiers.skipped.length} other packages' are not (${how})`
    : ''
  const alias =
    tiers.variable === SEALED_TESTS_ENV
      ? ` (${SEALED_TESTS_ENV} is the old name: use ${KIT_TESTS_ENV})`
      : ''
  return `package tests: ${tiers.forced.join(', ')} collected (${tiers.variable ?? KIT_TESTS_ENV}), over this app${rest}${alias}`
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

const KIND_PREFIXES = Object.values(PACKAGE_KINDS).join('|')

/** A tsconfig `include` entry this file writes: anything under a sealed package's `tests/`. */
const TEST_INCLUDE = new RegExp(`^(?:\\.\\./)*packages/(?:${KIND_PREFIXES})[^/]+/tests/`)

/** A Biome `files.includes` entry this file writes: one whole sealed package left out. */
const BIOME_SKIP = new RegExp(`^!packages/(?:${KIND_PREFIXES})[a-z0-9-]+$`)

/**
 * The packages whose tests the written forms name: every one in the kit, none in an app. Never the
 * variable's: a file in git does not change for one run.
 * @param {TestTiers} tiers
 */
function writtenPackages(tiers) {
  return tiers.repository === 'kit' ? tiers.packages : []
}

/**
 * The package-test entries one tsconfig's `include` holds. In the kit, one glob per kind over
 * every package; in an app, none.
 * @param {string} root
 * @param {{ config: string, kinds: readonly string[] }} program
 * @param {TestTiers} tiers
 * @param {(id: string, kind: string) => boolean} [hasTests] whether a package has tests of a kind
 *   (default: its folder under `root`; the upgrader asks across a release tree and the app)
 */
export function typecheckIncludes(root, program, tiers, hasTests = undefined) {
  const has = hasTests ?? ((id, kind) => existsSync(path.join(root, 'packages', id, 'tests', kind)))
  const up = path.relative(path.dirname(path.join(root, program.config)), root) || '.'
  const at = rest => path.posix.join(up.split(path.sep).join('/'), 'packages', rest)
  if (tiers.repository === 'kit') {
    // One glob per kind and package kind present (`kit-*`, and `plugin-*` once the kit vendors one).
    const prefixes = Object.values(PACKAGE_KINDS).filter(prefix =>
      tiers.packages.some(id => id.startsWith(prefix))
    )
    return prefixes.flatMap(prefix =>
      program.kinds.map(kind => at(`${prefix}*/tests/${kind}/**/*`))
    )
  }
  return writtenPackages(tiers).flatMap(id =>
    program.kinds.filter(kind => has(id, kind)).map(kind => at(`${id}/tests/${kind}/**/*`))
  )
}

/**
 * Biome's skip entries: in an app, every kit package and installed plugin package, edited or not
 * (the kit's code, linted by its release; the app's lint settings must not fail it); none in the kit.
 * @param {TestTiers} tiers
 */
export function biomeSkips(tiers) {
  return tiers.repository === 'kit' ? [] : tiers.packages.map(id => `!packages/${id}`)
}

/**
 * The files whose written form differs from `tiers`, each with its text as it should be. `read`
 * returns a file's current text (the rename passes its edits in progress); a missing file is
 * skipped. Only the package-test entries of `include` and the package skips of Biome's
 * `files.includes` are touched; every other entry, and the rest of the file, stays as written.
 * @param {string} root
 * @param {TestTiers} tiers
 * @param {{ read?: (rel: string) => string | null,
 *   hasTests?: (id: string, kind: string) => boolean }} [options]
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
      typecheckIncludes(root, program, tiers, options.hasTests)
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
