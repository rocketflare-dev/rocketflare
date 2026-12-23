/**
 * The deprecation rule (`CONTRIBUTING.md`, "Changing the public surface"): this tree's ledger against the
 * ledger RELEASED at a git ref, and what a release may do to a public export within a major. Kit
 * repository only (`kitOnly`): a copy publishes no ledger.
 *
 * **Where a released ledger lives.** Nowhere but the tag:
 * `git show <tag>:packages/kit-tools/ledger/<pkg>.json` (`docs/ledger/` in a tag before 1.6.0).
 * `kit:release` refuses a stale ledger, so the release commit carries the fresh files and the tag
 * points at them; no other artefact is written or needed.
 *
 * **The baseline.** The rule is enforced against the last release that SHIPPED a ledger. A ref
 * whose tree has no ledger (every tag before 1.0.0) is "no baseline": the diff says so and
 * nothing is enforced, so the 1.0.0 release, cut against 0.51.x, is the first ledger and the
 * baseline of every release after it. The pending fragments written before it carry no `exports`
 * and need none.
 *
 * **The rules**, per public row changed since the ref (a kit-internal row is listed and free: one
 * lockstep version covers every package):
 *
 * - added (or kit-internal → public): free of a declaration, but a minor: a patch release that
 *   adds a public row, or deprecates one, is refused (semver; at PR time a note says so);
 * - hash changed: a fragment's `exports` names it `compatible` or `breaking`;
 * - removed (or public → kit-internal): a fragment names it `removed`;
 * - `breaking` and `removed` only for a row deprecated in the released ledger at the ref (or, for
 *   `breaking` with `member`, that member), and only in a release at least one minor after the
 *   first released ledger that carries the deprecation (`since`, derived from the tags, never
 *   read from the tag's text). A major release lifts the age rule, never the declaration.
 *
 * A declaration names a row by its key; for a hash change it covers every key with the same origin
 * (one declaration re-exported under several entries is one change).
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  compareVersions,
  FRAGMENT_EXPORT_CHANGES,
  VERSION_RE,
} from '../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import { LEDGER_DIR, OLD_LEDGER_DIR } from './ledger-hash.mjs'

export { LEDGER_DIR, OLD_LEDGER_DIR }

// ---------------------------------------------------------------- git

/** `git <args>` in `root`: stdout, or null when git refuses (an unknown ref, no such path). */
export function gitRead(root, args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch {
    return null
  }
}

/** Does `ref` name a commit here? */
/** The plugin entries' ledger an old tag's `docs/ledger/` held, which `readLedgerAt` leaves out. */
const PLUGIN_ENTRIES_LEDGER = 'plugin-entries.json'

export function refExists(root, ref, { git = gitRead } = {}) {
  return git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null
}

/**
 * The ledger at a git ref, `Map<key, row>`, or null when that tree has no ledger (a release
 * before the first ledger). A tag before 1.6.0 holds it in `docs/ledger/`, read when the ref has
 * none in `LEDGER_DIR`. Throws when the ref itself does not resolve: that is a missing tag (a
 * shallow clone, tags not fetched), not "no baseline".
 */
export function readLedgerAt(root, ref, { git = gitRead } = {}) {
  if (!refExists(root, ref, { git })) {
    throw new Error(`${ref} does not resolve here — fetch the release tags (git fetch --tags)`)
  }
  const filesIn = dir =>
    (git(root, ['ls-tree', '--name-only', `${ref}`, `${dir}/`]) ?? '')
      .split('\n')
      .map(l => l.trim())
      // The package ledgers only: the plugin entries' ledger is keyed by import specifier and
      // carries no tier, so its rows are not a package's.
      .filter(l => l.endsWith('.json') && path.basename(l) !== PLUGIN_ENTRIES_LEDGER)
  let files = filesIn(LEDGER_DIR)
  if (files.length === 0) files = filesIn(OLD_LEDGER_DIR)
  if (files.length === 0) return null
  const rows = new Map()
  for (const file of files) {
    const text = git(root, ['show', `${ref}:${file}`])
    if (text === null) throw new Error(`${ref}:${file} cannot be read`)
    for (const [key, row] of Object.entries(JSON.parse(text).rows ?? {})) rows.set(key, row)
  }
  return rows
}

/** Every `X.Y.Z` tag here, oldest first. */
export function releaseTags(root, { git = gitRead } = {}) {
  return (git(root, ['tag', '--list']) ?? '')
    .split('\n')
    .map(t => t.trim())
    .filter(t => VERSION_RE.test(t))
    .sort(compareVersions)
}

/** The last release whose porting note is in `docs/upgrades` (`X.Y.Z.md`): the release's base. */
export function lastReleasedVersion(root) {
  const dir = path.join(root, 'docs/upgrades')
  if (!existsSync(dir)) return null
  const versions = readdirSync(dir)
    .map(f => f.replace(/\.md$/, ''))
    .filter(v => VERSION_RE.test(v))
    .sort(compareVersions)
  return versions.at(-1) ?? null
}

/**
 * `since(key, member?)`: the first release whose ledger carries the row (or its member) deprecated
 * and every release from it up to `refVersion` too, or null when the ledger at `refVersion` does
 * not. Derived from the released ledgers, never written by hand: a deprecation is as old as the
 * first release that shipped it.
 */
export function deprecationHistory({ refVersion, tags, readAt }) {
  const older = tags
    .filter(t => VERSION_RE.test(t) && compareVersions(t, refVersion) <= 0)
    .sort((a, b) => compareVersions(b, a))
  const cache = new Map()
  const at = tag => {
    if (!cache.has(tag)) cache.set(tag, readAt(tag))
    return cache.get(tag)
  }
  return (key, member) => {
    let since = null
    for (const tag of older) {
      const row = at(tag)?.get(key)
      const deprecated = member
        ? row?.deprecatedMembers?.some(m => m.member === member)
        : Boolean(row?.deprecated)
      if (!deprecated) break
      since = tag
    }
    return since
  }
}

/** `1.2.3` → `1.3.0`: the first release a deprecation shipped in `since` may be acted on. */
export function removableFrom(since) {
  const [major, minor] = since.split('.').map(Number)
  return `${major}.${minor + 1}.0`
}

// ---------------------------------------------------------------- the diff

const pkgOf = key => key.slice(0, key.indexOf('/'))
const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/**
 * This tree's rows (`after`: `generate()`'s, with `origin` and `refOrigins`) against a released
 * ledger (`before`: `Map<key, row>` as the files hold it). Pure.
 *
 * `changes`: one per key that was added, removed or whose hash changed, with the tier that
 * governs it (`before`'s for a removal, `after`'s otherwise); a tier move is a removal (public →
 * kit-internal) or an addition (kit-internal → public), `via: 'tier'`. A changed row carries
 * `sameAs` (the first key of the same declaration, when it is not that key), `refsChanged` (the
 * names in its shape whose own declarations changed, resolved through their ORIGINS, so two
 * different `User` types are never one) and `namedBy` (how many rows name its declaration).
 * `deprecations`: each row or member deprecated here and not at the ref.
 */
export function diffLedgers(before, after) {
  const afterByKey = new Map(after.map(r => [r.key, r]))
  const changes = []
  for (const r of after) {
    const old = before.get(r.key)
    if (!old) {
      changes.push({ key: r.key, pkg: r.pkg, kind: 'added', tier: r.tier, after: r })
    } else if (old.tier === 'public' && r.tier !== 'public') {
      changes.push({
        key: r.key,
        pkg: r.pkg,
        kind: 'removed',
        tier: 'public',
        via: 'tier',
        before: old,
        after: r,
      })
    } else if (old.tier !== 'public' && r.tier === 'public') {
      changes.push({
        key: r.key,
        pkg: r.pkg,
        kind: 'added',
        tier: 'public',
        via: 'tier',
        before: old,
        after: r,
      })
    } else if (old.hash !== r.hash) {
      changes.push({ key: r.key, pkg: r.pkg, kind: 'changed', tier: r.tier, before: old, after: r })
    }
  }
  for (const [key, old] of before) {
    if (!afterByKey.has(key)) {
      changes.push({ key, pkg: pkgOf(key), kind: 'removed', tier: old.tier, before: old })
    }
  }
  changes.sort(byKey)

  // Origins: which keys are one declaration, which declarations changed, who names each.
  const keysOf = new Map()
  for (const r of [...after].sort(byKey)) {
    if (!r.origin) continue
    if (!keysOf.has(r.origin)) keysOf.set(r.origin, [])
    keysOf.get(r.origin).push(r.key)
  }
  const changedOrigins = new Set(
    changes.filter(c => c.kind === 'changed' && c.after.origin).map(c => c.after.origin)
  )
  const namedBy = new Map()
  for (const r of after) {
    const seen = new Set()
    for (const origins of Object.values(r.refOrigins ?? {})) {
      for (const o of origins) {
        if (o === r.origin || seen.has(o)) continue
        seen.add(o)
        namedBy.set(o, (namedBy.get(o) ?? 0) + 1)
      }
    }
  }
  for (const c of changes) {
    if (c.kind !== 'changed') continue
    const origin = c.after.origin
    const first = origin ? keysOf.get(origin)?.[0] : null
    if (first && first !== c.key) c.sameAs = first
    c.namedBy = origin ? (namedBy.get(origin) ?? 0) : 0
    c.refsChanged = []
    for (const [name, origins] of Object.entries(c.after.refOrigins ?? {})) {
      for (const o of origins) {
        if (o !== origin && changedOrigins.has(o)) {
          c.refsChanged.push({ name, origin: o, key: keysOf.get(o)?.[0] ?? null })
        }
      }
    }
  }

  const deprecations = []
  for (const r of [...after].sort(byKey)) {
    const old = before.get(r.key)
    if (r.deprecated && !old?.deprecated) {
      deprecations.push({ key: r.key, pkg: r.pkg, tier: r.tier, use: r.deprecated.use ?? null })
    }
    const had = new Set((old?.deprecatedMembers ?? []).map(m => m.member))
    for (const m of r.deprecatedMembers ?? []) {
      if (had.has(m.member)) continue
      deprecations.push({
        key: r.key,
        pkg: r.pkg,
        tier: r.tier,
        member: m.member,
        use: m.use ?? null,
        ...(m.overload ? { overload: true } : {}),
      })
    }
  }
  // The packages with rows now and none at the ref: a release note sums their additions as one.
  const hadPkg = new Set([...before.keys()].map(pkgOf))
  const newPackages = [...new Set(after.map(r => r.pkg))].filter(p => !hadPkg.has(p)).sort()
  return { changes, deprecations, ...(newPackages.length > 0 ? { newPackages } : {}) }
}

// ---------------------------------------------------------------- the rule

const STRENGTH = { compatible: 0, breaking: 1, removed: 2 }

/**
 * Hold `diff` to the fragments' `exports` (`declarations`: `[{ row, change, member?, file }]`).
 * `sinceOf(key, member?)` is `deprecationHistory`'s; `nextVersion` is the release being cut, or
 * null at PR time (`release-check --unreleased`), where the age rule says when the change may
 * ship instead of failing it. Pure. `{ problems, notes }`, sentences each.
 */
export function checkExports({ diff, declarations, sinceOf, ref, refVersion, nextVersion = null }) {
  const problems = []
  const notes = []
  const byKey = new Map(diff.changes.map(c => [c.key, c]))
  const declared = new Map()
  for (const d of declarations) {
    const change = byKey.get(d.row)
    const at = `${d.file}: exports names ${d.row}`
    if (!FRAGMENT_EXPORT_CHANGES.includes(d.change)) continue // the fragment check reports it
    if (!change) {
      problems.push(`${at}, which did not change since ${ref} (or is in neither ledger)`)
      continue
    }
    if (change.kind === 'added') {
      problems.push(`${at}, which is new since ${ref}: an addition needs no entry`)
      continue
    }
    if ((d.change === 'removed') !== (change.kind === 'removed')) {
      problems.push(
        `${at} as '${d.change}', but it was ${change.kind === 'removed' ? 'removed' : 'changed, not removed'} since ${ref}${change.kind === 'removed' ? " — say 'removed'" : " — say 'compatible' or 'breaking'"}`
      )
      continue
    }
    // A hash change declared on one key covers every key of the same declaration.
    const keys =
      change.kind === 'changed' && change.after.origin
        ? diff.changes
            .filter(c => c.kind === 'changed' && c.after.origin === change.after.origin)
            .map(c => c.key)
        : [change.key]
    for (const k of keys) {
      if (!declared.has(k)) declared.set(k, [])
      declared.get(k).push(d)
    }
  }

  const major = v => Number(v.split('.')[0])
  const isMajor = nextVersion && refVersion && major(nextVersion) > major(refVersion)
  for (const c of diff.changes) {
    if (c.kind === 'added') continue
    if (c.tier !== 'public') continue
    const ds = declared.get(c.key) ?? []
    if (ds.length === 0) {
      const what =
        c.kind === 'removed'
          ? c.via === 'tier'
            ? 'moved to kit-internal'
            : 'removed'
          : 'changed shape'
      problems.push(
        `${c.key} ${what} since ${ref}, and no fragment declares it: add to the fragment's front matter \`exports:\` an entry \`- row: ${c.key}\` with \`change: ${c.kind === 'removed' ? 'removed' : 'compatible'}\`${c.kind === 'removed' ? '' : " (or 'breaking')"}`
      )
      continue
    }
    const strongest = ds.reduce((a, b) => (STRENGTH[b.change] > STRENGTH[a.change] ? b : a))
    if (strongest.change === 'compatible') continue
    const members = ds.filter(d => d.change === 'breaking' && d.member).map(d => d.member)
    const rowLevel = ds.some(d => d.change !== 'compatible' && !d.member)
    const checks = rowLevel ? [null] : members
    for (const member of checks) {
      const name = member ? `${c.key} member ${member}` : c.key
      const was = member
        ? (c.before?.deprecatedMembers ?? []).some(m => m.member === member)
        : Boolean(c.before?.deprecated)
      if (isMajor) {
        notes.push(`${name}: ${strongest.change} in a major release (${nextVersion}), allowed`)
        continue
      }
      if (!was) {
        problems.push(
          `${name} is ${strongest.change === 'removed' ? 'removed' : 'changed incompatibly'} but was not deprecated in the released ledger at ${ref}: deprecate it first (\`@deprecated Use X.\`), release that, and ${strongest.change === 'removed' ? 'remove' : 'change'} it at least one minor later`
        )
        continue
      }
      const since = sinceOf(c.key, member ?? undefined) ?? refVersion
      const from = since ? removableFrom(since) : null
      if (!from) continue
      if (nextVersion) {
        if (compareVersions(nextVersion, from) < 0) {
          problems.push(
            `${name} is deprecated since ${since}: ${strongest.change === 'removed' ? 'its removal' : 'an incompatible change'} may ship from ${from}, not in ${nextVersion}`
          )
        }
      } else {
        notes.push(
          `${name}: deprecated since ${since}, so the release that ships this must be ${from} or later`
        )
      }
    }
  }
  // Semver: a release that adds to the public surface, or deprecates part of it, is a minor.
  // With no next version named (a pull request), `minimum` says which release may ship it.
  let minimum = null
  const additions = diff.changes
    .filter(c => c.kind === 'added' && c.tier === 'public')
    .map(c => c.key)
  const deprecated = diff.deprecations
    .filter(d => d.tier === 'public')
    .map(d => (d.member ? `${d.key} member ${d.member}` : d.key))
  if (refVersion && (additions.length > 0 || deprecated.length > 0)) {
    const minor = `${major(refVersion)}.${Number(refVersion.split('.')[1]) + 1}.0`
    const what = [
      additions.length > 0
        ? `adds ${additions.length} public export(s): ${additions.join(', ')}`
        : '',
      deprecated.length > 0
        ? `deprecates ${deprecated.length} public export(s): ${deprecated.join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('; and ')
    if (nextVersion && isPatchOf(nextVersion, refVersion)) {
      problems.push(
        `${nextVersion} is a patch release, but it ${what} since ${ref}: a release that adds to the public surface or deprecates part of it is a minor — release ${minor} (or later) instead`
      )
    } else if (!nextVersion) {
      minimum = {
        version: minor,
        additions,
        note: `this ${what} since ${ref}, so the release that ships it must be ${minor} or later`,
      }
      notes.push(minimum.note)
    }
  }
  const internal = diff.changes.filter(c => c.tier !== 'public')
  if (internal.length > 0) {
    notes.push(`${internal.length} kit-internal row(s) changed: no promise, listed only`)
  }
  return { problems, notes, minimum }
}

/** `1.0.1` against `1.0.0`: the same major and minor, a later patch. */
function isPatchOf(next, ref) {
  const [a, b] = [next, ref].map(v => v.split('.').map(Number))
  return a[0] === b[0] && a[1] === b[1] && a[2] > b[2]
}

// ---------------------------------------------------------------- the output

const SYMBOL = { added: '+', removed: '-', changed: '~' }

/** The diff as a table, per package: what changed, through which refs, and what was deprecated. */
export function formatDiff(diff, { ref, sinceOf = () => null } = {}) {
  const pkgs = [...new Set([...diff.changes, ...diff.deprecations].map(c => c.pkg))].sort()
  if (pkgs.length === 0) return `no export changed since ${ref}`
  const lines = []
  for (const pkg of pkgs) {
    const own = diff.changes.filter(c => c.pkg === pkg)
    const deps = diff.deprecations.filter(d => d.pkg === pkg)
    const count = kind => own.filter(c => c.kind === kind).length
    lines.push(
      `${pkg}  +${count('added')} added · -${count('removed')} removed · ~${count('changed')} changed · ${deps.length} deprecated`
    )
    for (const c of own) {
      const tier = c.via === 'tier' ? `${c.before.tier}→${c.after.tier}` : c.tier
      let tail = ''
      if (c.kind === 'changed') {
        if (c.sameAs) tail = `  = ${c.sameAs} (same declaration)`
        else {
          const refs = c.refsChanged.map(r => `${r.name} (${r.key ?? r.origin})`)
          tail = [
            refs.length ? `through ${refs.join(', ')}` : '',
            c.namedBy ? `named by ${c.namedBy} row(s)` : '',
          ]
            .filter(Boolean)
            .join(' · ')
          tail = tail ? `  ${tail}` : ''
        }
      }
      if (c.kind === 'removed' && c.before?.deprecated) {
        const since = sinceOf(c.key)
        tail += `  (deprecated${since ? ` since ${since}` : ''})`
      }
      lines.push(`  ${SYMBOL[c.kind]} ${tier.padEnd(22)} ${c.key}${tail}`)
    }
    for (const d of deps) {
      const name = d.member ? `${d.key} .${d.member}${d.overload ? ' (an overload)' : ''}` : d.key
      lines.push(
        `  ! ${'deprecated'.padEnd(22)} ${name}${d.use ? `  → ${d.use}` : '  (no replacement)'}`
      )
    }
  }
  return lines.join('\n')
}

/** The diff as JSON: the same facts, without the rows' in-memory shapes. */
export function diffJson(diff, { ref, sinceOf = () => null } = {}) {
  const slim = r =>
    r && {
      tier: r.tier,
      hash: r.hash,
      ...(r.deprecated ? { deprecated: { use: r.deprecated.use ?? null } } : {}),
    }
  const packages = {}
  const at = pkg => {
    packages[pkg] ??= { added: [], removed: [], changed: [], deprecated: [] }
    return packages[pkg]
  }
  for (const c of diff.changes) {
    const entry = {
      key: c.key,
      tier: c.tier,
      ...(c.via ? { via: c.via } : {}),
      before: slim(c.before) ?? null,
      after: slim(c.after) ?? null,
    }
    if (c.kind === 'changed') {
      Object.assign(entry, {
        sameAs: c.sameAs ?? null,
        refsChanged: c.refsChanged.map(r => ({ name: r.name, key: r.key })),
        namedBy: c.namedBy,
      })
    }
    if (c.kind === 'removed' && c.before?.deprecated) entry.since = sinceOf(c.key)
    at(c.pkg)[c.kind].push(entry)
  }
  for (const d of diff.deprecations) {
    at(d.pkg).deprecated.push({
      key: d.key,
      tier: d.tier,
      ...(d.member ? { member: d.member } : {}),
      ...(d.overload ? { overload: true } : {}),
      use: d.use,
    })
  }
  return { ref, packages }
}

/**
 * The public rows a release adds, summed by where they are: a new package as one line, otherwise
 * one line per subpath (`kit-contracts/./integrations`), sorted. An addition asks nothing of an
 * app, so the note counts them; the released ledger (`packages/kit-tools/ledger/`) lists each row.
 */
export function addedSummary(diff) {
  const fresh = new Set(diff?.newPackages ?? [])
  const counts = new Map()
  for (const c of diff?.changes ?? []) {
    if (c.kind !== 'added' || c.tier !== 'public') continue
    const scope = fresh.has(c.pkg) ? c.pkg : c.key.slice(0, c.key.indexOf('#'))
    counts.set(scope, (counts.get(scope) ?? 0) + 1)
  }
  return [...counts]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([scope, count]) => ({ scope, count, ...(fresh.has(scope) ? { newPackage: true } : {}) }))
}

/**
 * What a release note carries about its exports: the front-matter entries (public rows only: the
 * fragments' declarations, and each new deprecation with its replacement), the additions summed
 * by package or subpath (`addedSummary`), and the table under "What changed". `diff` null (no
 * baseline) carries the declarations alone.
 */
export function noteExports({ diff, declarations }) {
  const entries = []
  const seen = new Set()
  const push = e => {
    const id = `${e.row}|${e.change}|${e.member ?? ''}`
    if (seen.has(id)) return
    seen.add(id)
    entries.push(e)
  }
  for (const d of [...declarations].sort((a, b) => (a.row < b.row ? -1 : 1))) {
    push({ row: d.row, change: d.change, ...(d.member ? { member: d.member } : {}) })
  }
  for (const d of diff?.deprecations ?? []) {
    if (d.tier !== 'public') continue
    push({
      row: d.key,
      change: 'deprecated',
      ...(d.member ? { member: d.member } : {}),
      ...(d.use ? { use: d.use } : {}),
    })
  }
  const internal = (diff?.changes ?? []).filter(c => c.tier !== 'public')
  return {
    entries,
    added: addedSummary(diff),
    internal: internal.map(c => `${c.key} (${c.kind})`),
  }
}

/** `text` with `exports` in its front matter and the exports table ending "What changed". */
export function withExports(text, { entries, added = [], internal = [] }) {
  if (entries.length === 0 && added.length === 0 && internal.length === 0) return text
  const q = v => (/[:#\s]/.test(v) ? JSON.stringify(v) : v)
  const yaml = [
    'exports:',
    ...entries.flatMap(e => [
      `  - row: ${e.row}`,
      `    change: ${e.change}`,
      ...(e.member ? [`    member: ${q(e.member)}`] : []),
      ...(e.use ? [`    use: ${q(e.use)}`] : []),
    ]),
  ]
  // An app must look at a changed, deprecated or removed export: those are listed one by one. An
  // addition asks nothing of it, and a kit-internal row promises nothing: each is one sentence (the
  // released ledger, `packages/kit-tools/ledger/`, lists every row).
  const addedCount = added.reduce((n, a) => n + a.count, 0)
  const fresh = added.filter(a => a.newPackage).map(a => `\`${a.scope}\``)
  const table = [
    '',
    ...(entries.length > 0
      ? [
          '| Export | Change | Replacement |',
          '|---|---|---|',
          ...entries.map(
            e =>
              `| \`${e.row}${e.member ? `.${e.member}` : ''}\` | ${e.change} | ${e.use ? `\`${e.use}\`` : ''} |`
          ),
          '',
        ]
      : []),
    ...(addedCount > 0
      ? [
          `${addedCount} public export${addedCount === 1 ? '' : 's'} added${fresh.length > 0 ? ` (new package${fresh.length === 1 ? '' : 's'}: ${fresh.join(', ')})` : ''}: an addition asks nothing of an app; the ledger lists each.`,
        ]
      : []),
    ...(internal.length > 0
      ? [
          `${internal.length} kit-internal row${internal.length === 1 ? '' : 's'} changed (no promise).`,
        ]
      : []),
  ]
  const withYaml =
    entries.length > 0 ? text.replace(/\n---\n/, `\n${yaml.join('\n')}\n---\n`) : text
  return withYaml.replace(
    /\n## How to apply\n/,
    `\n${table.slice(1).join('\n')}\n\n## How to apply\n`
  )
}

// ---------------------------------------------------------------- the gate

/** The rows of this tree, from `scripts/kit-ledger.mjs` in `root` (its programs, its entries). */
export async function generateRowsAt(root) {
  const mod = await import(pathToFileURL(path.join(root, 'scripts/kit-ledger.mjs')).href)
  return mod.generate().rows
}

/**
 * The whole rule for one release (`nextVersion`) or pull request (`nextVersion: null`), against
 * the release `ref` (a tag). `status`: `no-ledger` (this tree has none: the 0.51 line, a plugin
 * repository), `no-baseline` (the ref has none: nothing to enforce, the first ledgered release
 * becomes the baseline), or `checked`. `generateRows` and `git` are injected by the tests.
 */
export async function ledgerGate({
  root,
  ref,
  nextVersion = null,
  declarations = [],
  generateRows = generateRowsAt,
  git = gitRead,
}) {
  if (!existsSync(path.join(root, LEDGER_DIR))) {
    return { status: 'no-ledger', problems: [], notes: [], diff: null, declarations }
  }
  if (!ref) {
    return {
      status: 'no-baseline',
      problems: [],
      notes: ['no release to compare with: this is the first ledger'],
      diff: null,
      declarations,
    }
  }
  const before = readLedgerAt(root, ref, { git })
  if (!before) {
    return {
      status: 'no-baseline',
      problems: [],
      notes: [
        `${ref} shipped no ledger: the export rule starts with the first release that ships one, whose ledger is the baseline`,
      ],
      diff: null,
      declarations,
    }
  }
  const after = await generateRows(root)
  const diff = diffLedgers(before, after)
  const refVersion = VERSION_RE.test(ref) ? ref : null
  const sinceOf = refVersion
    ? deprecationHistory({
        refVersion,
        tags: releaseTags(root, { git }),
        readAt: tag => readLedgerAt(root, tag, { git }),
      })
    : () => null
  const { problems, notes, minimum } = checkExports({
    diff,
    declarations,
    sinceOf,
    ref,
    refVersion,
    nextVersion,
  })
  return { status: 'checked', problems, notes, minimum, diff, declarations, sinceOf }
}
