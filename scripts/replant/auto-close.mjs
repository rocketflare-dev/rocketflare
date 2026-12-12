/**
 * The item loop's closures by rule: items the tool closes itself, because the item and the
 * worktree alone decide them with certainty and nothing is to be changed. The rehearsal spent most
 * of its loop on such items, each read in full and closed with `--nothing` by hand.
 *
 * Never silent: `next` closes them with no commit, each a record in `closed.json`
 * (`closed.mjs`, with its rule and reason) that the loop's next commit carries, prints them, and
 * `finish`'s report lists them in a section of their own. (A branch from before carries them in
 * one commit per run, `Replant-Item: <id>` and `Replant-Auto: <id> — <rule>: <reason>`, still
 * read.) Conservative by design: a rule that cannot be sure leaves the item to the
 * agent. The rules:
 *
 * - **`range-kept`**: a config leftover where the app only changed (or added) a dependency's
 *   caret range within the same major, and 1.0's own range was kept (`^5.1.0` against 1.0's
 *   `^5.0.5`). A different major, a range that is not a plain caret (`~`, `>=`, `workspace:`, a
 *   tag, a prerelease) or a removed dependency stays an item. On a `0.x` range the minor is the
 *   major (`^0.3` and `^0.4` do not overlap). A lint, format or type-check tool (`LINT_TOOLS` in
 *   `carry-config.mjs`: Biome, TypeScript…) whose 1.0 range sits below the app's floor stays an
 *   item: the app's suppressions may name a rule only its version has, and the gate's lint fails.
 * - **`import-gone`**: an import item (the rewriter's `import-*`, the plugins step's
 *   `plugin-rewrite` and `plugin-convert-left`) whose importing file no longer exists (dropped by
 *   another item, or moved and then rewritten without it), or no longer holds the specifier. Only
 *   when the file held the specifier when the loop first saw the item (`importSeen`, recorded at
 *   intake by `observeImports`): the rewriter can re-point a relative specifier as it moves a file,
 *   so an absence it caused is no evidence. A file moved (a `git mv`, the rewriter, `plugin
 *   convert`) is followed to its new place, and the item stays open while that place still holds
 *   the specifier.
 * - **`no-dev-vars`**: the `.dev.vars` leftover when the copy has no `apps/web/.dev.vars`: nothing to
 *   carry.
 *
 * Run at `next` time, with no item doing and nothing uncommitted (items close as others are done,
 * so creation time is too early). Kit repository only.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { lintFloorNote } from './carry-config.mjs'
import { addClosed, closedRecord } from './closed.mjs'
import { TRAILER } from './common.mjs'
import { currentHome, LOOP_TRAILER, orderedOpen } from './next-lib.mjs'
import { writeState } from './state.mjs'

/** The rules' ids, each with the line the report gives it. */
export const AUTO_RULES = Object.freeze({
  'range-kept': "a dependency's caret range the app changed within its major; 1.x's range kept",
  'import-gone': 'an import whose file is gone, or no longer holds it',
  'no-dev-vars': 'the copy has no .dev.vars to carry',
  'test-mechanical':
    "a copy of a kit test that differs from the kit's text at the pin only in formatting and import moves (the tests step)",
})

/** `^X`, `^X.Y`, `^X.Y.Z` (no prerelease, no build): `{ major, minor, patch }`, else null. */
export function caretRange(range) {
  const m = /^\^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(range ?? '').trim())
  if (!m) return null
  return { major: Number(m[1]), minor: m[2] === undefined ? null : Number(m[2]), patch: m[3] }
}

/**
 * Whether two caret ranges share their major (on `0.x`, their minor too, as a caret reads it):
 * false for anything that is not a plain caret range.
 */
export function sameMajor(a, b) {
  const x = caretRange(a)
  const y = caretRange(b)
  if (!x || !y || x.major !== y.major) return false
  if (x.major > 0) return true
  return x.minor !== null && x.minor === y.minor
}

/** The description `carry-config` writes for a dependency version it kept (an older state's item). */
const CHANGED =
  /^(\S+) (dependencies|devDependencies|optionalDependencies|peerDependencies)\.(\S+): the app changed it from (\S+) to (\S+); 1\.[0x] has (\S+) — kept 1\.[0x]'s$/
const ADDED =
  /^(\S+) (dependencies|devDependencies|optionalDependencies|peerDependencies)\.(\S+): the app added (\S+); 1\.[0x] brings (\S+) — kept 1\.[0x]'s$/

/**
 * A config leftover's dependency: `{ file, section, name, pin, app, ten, change }`, from
 * `source.dependency` (`carry-config`), else read from its description; null for any other item.
 */
export function dependencyOf(item) {
  if (item.kind !== 'carry-leftover' || !item.id.startsWith('carry:config:')) return null
  const d = item.source?.dependency
  if (d && typeof d === 'object') return d
  const text = item.source?.description ?? ''
  const c = CHANGED.exec(text)
  if (c) {
    const [, file, section, name, pin, app, ten] = c
    return { file, section, name, pin, app, ten, change: 'changed' }
  }
  const a = ADDED.exec(text)
  if (a) {
    const [, file, section, name, app, ten] = a
    return { file, section, name, pin: null, app, ten, change: 'added' }
  }
  return null
}

/** Rule `range-kept`: the reason, or null. */
export function rangeKeptReason(item) {
  const d = dependencyOf(item)
  if (!d?.ten || d.ten === 'none' || !d.app) return null
  if (!sameMajor(d.app, d.ten)) return null
  if (d.change === 'changed' && d.pin && !sameMajor(d.pin, d.app)) return null
  // A lint or format tool never goes below the app's floor by rule (its item says why).
  if (lintFloorNote(d.name, d.app, d.ten)) return null
  return `1.x's range kept; same major (${d.section}.${d.name}: the app ${d.change === 'added' ? 'added' : 'had'} ${d.app}, 1.x has ${d.ten})`
}

/**
 * The import an item is about: `{ file, specifier }`, or null. A specifier that is not a module's
 * (`import.meta.dirname`, a parse failure's empty one) is none.
 */
export function importRef(item) {
  const s = item.source ?? {}
  let file = null
  let specifier = null
  if (item.kind?.startsWith('import-')) {
    file = s.file ?? null
    specifier = s.specifier ?? null
  } else if (item.kind === 'plugin-rewrite') {
    file = item.paths?.[0] ?? null
    specifier = s.detail?.specifier ?? null
  } else if (item.kind === 'plugin-convert-left') {
    const left = s.detail?.left ?? {}
    file = left.to ?? item.paths?.[0] ?? null
    specifier = left.specifier ?? null
  }
  if (!file || typeof specifier !== 'string' || !specifier || /^import\.meta\b/.test(specifier))
    return null
  return { file, specifier }
}

/**
 * Every import an item is about: `[{ file, specifier }]`. A grouped `plugin-convert-left`
 * (`detail.sites`, one import left in many files) has one per site; any other item `importRef`'s.
 */
export function importRefs(item) {
  const sites = item.kind === 'plugin-convert-left' ? item.source?.detail?.sites : null
  if (Array.isArray(sites) && sites.length) {
    const out = []
    for (const l of sites) {
      const file = l?.to ?? l?.file ?? null
      const specifier = l?.specifier
      if (!file || typeof specifier !== 'string' || !specifier || /^import\.meta\b/.test(specifier))
        continue
      if (!out.some(r => r.file === file)) out.push({ file, specifier })
    }
    return out
  }
  const one = importRef(item)
  return one ? [one] : []
}

/** Whether `text` holds `specifier` as a string literal (any quote). */
export function holdsSpecifier(text, specifier) {
  return [`'`, `"`, '`'].some(q => text.includes(`${q}${specifier}${q}`))
}

const readText = file => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/**
 * Record, on every open import item the loop has not seen yet, whether its file holds its
 * specifier now (`item.importSeen = { file, held }`): `import-gone` closes only an item whose
 * file held it then. Run when the item is taken in, before any item's work. Returns whether any
 * was recorded. An item already doing is left unrecorded (its file may be mid-change).
 */
export function observeImports(state, wt) {
  let changed = false
  for (const item of state.items) {
    if (item.state !== 'todo' || item.importSeen) continue
    const refs = importRefs(item)
    if (!refs.length) continue
    const held = refs.map(r => {
      const text = readText(path.join(wt, r.file))
      return text !== null && holdsSpecifier(text, r.specifier)
    })
    item.importSeen = { file: refs[0].file, held: held.some(Boolean) }
    // A group's sites, each with whether it held the import then.
    if (refs.length > 1)
      item.importSeen.files = refs.map((r, k) => ({ file: r.file, held: held[k] }))
    changed = true
  }
  return changed
}

/** Rule `import-gone`: the reason, or null. */
export function importGoneReason(item, state, wt) {
  const refs = importRefs(item)
  if (!refs.length || !item.importSeen?.held) return null
  if (item.importSeen.files) {
    const specifier = refs[0].specifier
    for (const seen of item.importSeen.files) {
      if (!seen.held) continue
      const home = currentHome(state, wt, seen.file)
      if (!home) continue
      const text = readText(path.join(wt, home))
      if (text === null || holdsSpecifier(text, specifier)) return null
    }
    return `none of its ${item.importSeen.files.length} files imports '${specifier}' any more (another item's change re-pointed, removed or dropped each)`
  }
  const ref = refs[0]
  const from = item.importSeen.file ?? ref.file
  const home = currentHome(state, wt, from)
  if (!home) {
    return `${from} is no longer in the worktree (dropped by another item): its import of '${ref.specifier}' went with it`
  }
  const text = readText(path.join(wt, home))
  if (text === null || holdsSpecifier(text, ref.specifier)) return null
  return home === from
    ? `${from} no longer imports '${ref.specifier}' (another item's change re-pointed or removed it)`
    : `${from} is ${home} now, which no longer imports '${ref.specifier}'`
}

/** Rule `no-dev-vars`: the reason, or null. */
export function noDevVarsReason(item, state) {
  if (item.kind !== 'carry-leftover' || !item.id.endsWith(':local-dev-vars')) return null
  const root = state.copy?.root
  if (!root || !existsSync(path.join(root, '.git'))) return null
  if (existsSync(path.join(root, 'apps/web/.dev.vars'))) return null
  return 'the copy has no apps/web/.dev.vars: nothing to carry'
}

/** The open items the rules close now: `[{ item, rule, reason }]`, in the loop's order. */
export function closableByRule(state, wt) {
  const out = []
  for (const item of orderedOpen(state.items)) {
    if (item.state !== 'todo') continue
    const found = [
      ['range-kept', () => rangeKeptReason(item)],
      ['no-dev-vars', () => noDevVarsReason(item, state)],
      ['import-gone', () => importGoneReason(item, state, wt)],
    ]
      .map(([rule, f]) => [rule, f()])
      .find(([, reason]) => reason)
    if (found) out.push({ item, rule: found[0], reason: found[1] })
  }
  return out
}

/** The commit message of one run's closures. */
export function autoCloseMessage(version, closed) {
  return [
    `Replant ${version}: ${closed.length} item(s) closed by rule, nothing changed`,
    '',
    'Each was decided by the item and the worktree alone (scripts/replant/auto-close.mjs in the kit):',
    ...closed.map(c => `- ${c.item.id} (${c.rule}): ${c.reason}`),
    '',
    ...closed.map(c => `${TRAILER.item}: ${c.item.id}`),
    ...closed.map(c => `${LOOP_TRAILER.auto}: ${c.item.id} — ${c.rule}: ${c.reason}`),
    '',
  ].join('\n')
}

/**
 * Close what the rules decide, with no commit: each a record in `closed.json` (`closed.mjs`),
 * which the loop's next commit carries. `{ closed: [{ id, rule, reason }], commit: null }`. The
 * caller makes sure no item is doing and nothing is uncommitted.
 */
export function autoClose(state, wt) {
  const found = closableByRule(state, wt)
  if (found.length === 0) return { closed: [], commit: null }
  addClosed(
    wt,
    state.release.version,
    found.map(({ item, rule, reason }) =>
      closedRecord({ id: item.id, note: reason, auto: rule, nothing: true })
    )
  )
  for (const { item, rule, reason } of found) {
    Object.assign(item, { state: 'done', note: reason, auto: rule })
    delete item.commit
    delete item.reason
  }
  writeState(state)
  return {
    closed: found.map(f => ({ id: f.item.id, rule: f.rule, reason: f.reason })),
    commit: null,
  }
}

/**
 * The `Replant-Auto` values of one commit, by item id: `{ id → { rule, reason } }`. A value is
 * `<id> — <rule>: <reason>`; an id may hold spaces, so it is matched against the commit's own
 * `Replant-Item` ids, the longest first.
 */
export function autoTrailers(trailers) {
  const ids = [...(trailers[TRAILER.item] ?? [])].sort((a, b) => b.length - a.length)
  const out = {}
  for (const v of trailers[LOOP_TRAILER.auto] ?? []) {
    const id = ids.find(i => v.startsWith(`${i} — `))
    if (!id) continue
    const rest = v.slice(id.length + 3)
    const m = /^([a-z-]+): (.*)$/.exec(rest)
    out[id] = m ? { rule: m[1], reason: m[2] } : { rule: null, reason: rest }
  }
  return out
}
