/**
 * The replant's plugin step, its pure parts: what each kind of installed plugin becomes on the
 * 1.0 tree (`plugins.mjs` reads git, writes and runs 1.0's plugin command; this module decides).
 * 1.0 has one plugin shape, the package (`packages/plugin-<id>/` on `@rocketflare/kit-sdk`), so
 * every 0.x tree plugin leaves the replant as a package:
 *
 * | the copy's plugin                                 | on the 1.0 tree                                                                  |
 * | ------------------------------------------------- | -------------------------------------------------------------------------------- |
 * | the kit's reference plugin (`example-feature`)    | 1.0's package (the plant's); each copy edit an item, re-made on the package file |
 * | the app's own plugin (its repository the copy's)  | its tree through the import rewrite, then `pnpm plugin convert`: `appOwned`      |
 * | a published plugin (a tree, from its repository)  | `pnpm plugin add` of its package release whose `kit` range admits 1.0; each      |
 * |                                                   | copy edit an item, re-made as a direct edit to the package (the default)         |
 * | a published plugin that clearly diverged (`--own`) | carried as the app's own plugin: its tree, then `pnpm plugin convert`           |
 *
 * Which of the last two a published plugin the app edited becomes is the agent's judgement
 * (`divergence` gives the evidence), recorded on the plugin's item and in its commit. A published
 * plugin with no package release that admits 1.0 is not carried: an item says how to settle it.
 *
 * Kit repository only (`kitOnly`).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  BARREL_KINDS,
  BARRELS,
  kitRangeAdmits,
} from '../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import { itemId, repoKey } from './classify.mjs'
import { classifyStatement } from './destructive-sql.mjs'
import { publicFormsOfModule } from './public-forms.mjs'
import { reverseNames } from './rewrite-lib.mjs'
import { splitStatements } from './sql-lexer.mjs'

/** Text files whose names the reversal gives back: code, configuration and the plugin's guidance. */
export const REVERSED_FILE =
  /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|css|html|toml|ya?ml|sql|md|mdx)$/
/** Files the formatter takes when the reversal changed them (an import may need re-sorting). */
export const FORMATTED_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|css)$/

/** The item a plugin's own commit finishes: the inventory's id for it. */
export const pluginItemId = id => itemId('plugin', id)

/**
 * One plugin file's bytes on the 1.0 tree: `{ bytes, changed, reversed }`. `rewritten` is the
 * import rewriter's text for an app-owned plugin's code file (it already gave the names back).
 */
export function pluginFileBytes({ path: p, bytes, reversal, isBinary, rewritten = null }) {
  if (rewritten !== null && rewritten !== undefined) {
    const text = bytes.toString('utf8')
    return {
      bytes: Buffer.from(rewritten),
      changed: rewritten !== text,
      reversed: 0,
      rewrite: true,
    }
  }
  if (isBinary(bytes) || !REVERSED_FILE.test(p)) return { bytes, changed: false, reversed: 0 }
  const text = bytes.toString('utf8')
  const r = reverseNames(text, reversal)
  return { bytes: Buffer.from(r.text), changed: r.text !== text, reversed: r.count }
}

/**
 * A barrel's text with `id`'s line(s) added (`addBarrelLine`, the plugin command's own), for each
 * half the plugin ships: `[{ kind, file, before, after }]`, only the barrels that change.
 * `has(path)` says whether a half exists on the tree being written; `read(path)` reads a barrel.
 */
export function barrelEdits({ id, manifest, has, read, addBarrelLine }) {
  const out = []
  for (const kind of BARREL_KINDS) {
    const b = BARRELS[kind]
    if (!has(b.half(id))) continue
    const before = read(b.file)
    if (before === null) {
      out.push({ kind, file: b.file, before: null, after: null, missing: true })
      continue
    }
    const after = addBarrelLine(before, kind, id, manifest)
    if (after !== before) out.push({ kind, file: b.file, before, after })
  }
  return out
}

/** The copy's surface record before `plugin convert`: unchanged, and `appOwned: true` for the app's own. */
export function surfaceRecord(surface, origin) {
  const { origin: _o, ...rest } = surface
  return origin === 'app' ? { ...rest, appOwned: true } : rest
}

/** `<id>-v<semver>` tags of a plugin, as `{ tag, version }`, ascending. */
export function releaseTagsOf(tags, id) {
  const re = new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-v(\\d+\\.\\d+\\.\\d+)$`)
  return tags
    .map(t => {
      const m = re.exec(t)
      return m ? { tag: t, version: m[1] } : null
    })
    .filter(Boolean)
    .sort((a, b) => compareVersion(a.version, b.version))
}

export function compareVersion(a, b) {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

/**
 * The release of a published plugin the replant installs: the newest `<id>-vX.Y.Z` tag that is a
 * plugin PACKAGE (`plugin.json` and `package.json` at the plugin's folder, no
 * `rocketflare-plugin.json`) and whose `kit` range admits the kit release `kit`. `shapeAt(tag)`
 * reads the folder at a tag: `{ package, tree, range }` (`range` the `plugin.json` `kit`, or null).
 * `{ tag, version, range }`, or `{ problem }` saying why none fits.
 */
export function packageRelease({ id, tags, kit, shapeAt }) {
  const packages = []
  for (const t of releaseTagsOf(tags, id).reverse()) {
    const shape = shapeAt(t.tag)
    if (!shape.package || shape.tree) continue
    packages.push({ ...t, range: shape.range ?? null })
    if (shape.range && kitRangeAdmits(shape.range, kit))
      return { tag: t.tag, version: t.version, range: shape.range }
  }
  if (packages.length === 0) return { problem: `no release of ${id} is a plugin package` }
  const newest = packages[0]
  return {
    problem: `no package release of ${id} admits kit ${kit} (the newest, ${newest.version}, declares ${newest.range ? `"kit": "${newest.range}"` : 'no kit range'})`,
  }
}

/**
 * How far the copy's tree of a published plugin is from its release, from the inventory's records
 * of its files: `{ files, edited, added, lines }`. The evidence for the agent's choice between the
 * published package with the app's edits (the default) and the app's own plugin (`--own`).
 */
export function divergence(files) {
  // Its docs are no part of how far the app took the plugin: they are its repository's.
  const code = files.filter(f => !isPluginDoc(f.plugin?.id, f.path))
  const edited = code.filter(f => f.plugin?.status === 'edited')
  const added = code.filter(f => f.plugin?.status === 'not-upstream')
  return {
    files: code.length,
    edited: edited.length,
    added: added.length,
    lines: edited.reduce((n, f) => n + (f.edit?.added ?? 0) + (f.edit?.removed ?? 0), 0),
  }
}

/**
 * What a `db:generate` run emitted after the plugins were carried, sorted: each statement with the
 * plugin whose table it names (`"<table>"`), whether it is destructive (`classifyStatement`).
 * `tables` maps a plugin id to its tables (its `plugin.json` `schema.tables`).
 */
export function probeStatements(sql, tables) {
  const owner = new Map()
  for (const [id, names] of tables) for (const t of names) owner.set(t, id)
  return splitStatements(sql).map(statement => {
    const named = [...statement.text.matchAll(/"([A-Za-z_][\w$]*)"/g)].map(m => m[1])
    const plugin = named.map(n => owner.get(n)).find(Boolean) ?? null
    const found = classifyStatement(statement)
    return {
      text: statement.text.trim(),
      line: statement.line,
      plugin,
      destructive: found ? `${found.kind}: ${found.why}` : null,
    }
  })
}

/**
 * `plugin check --json`'s findings, by plugin: `Map<id, { failures, warnings }>` (a finding's key
 * starts `<id>:`, or its message names `apps/web/src/plugins/<id>/`). Findings that name no plugin
 * of `ids` go under `''`.
 */
export function checkByPlugin(report, ids) {
  const out = new Map([['', { failures: [], warnings: [] }]])
  for (const id of ids) out.set(id, { failures: [], warnings: [] })
  const owner = f => {
    const key = String(f.key ?? f.id ?? '')
    const head = key.split(':')[0]
    if (ids.includes(head)) return head
    const text = `${f.message ?? ''} ${f.file ?? ''}`
    return ids.find(id => text.includes(`/plugins/${id}/`)) ?? ''
  }
  for (const f of report?.failures ?? []) out.get(owner(f)).failures.push(f.message ?? String(f))
  for (const f of report?.warnings ?? []) out.get(owner(f)).warnings.push(f.message ?? String(f))
  return out
}

/** Each `--plugin-source` clone by the `repoKey` of its `origin` remote (`remoteOf(dir)`). */
export function pluginSourceMap(dirs, remoteOf) {
  const out = new Map()
  for (const dir of dirs) {
    const key = repoKey(remoteOf(dir))
    if (key) out.set(key, dir)
  }
  return out
}

/**
 * Plugin folders the copy has but its committed records do not name (an install with `--local`
 * records to the git-ignored `.rocketflare.local.json`): `[dir]`.
 */
export function unrecordedPluginDirs(paths, surfaces) {
  const ids = new Set(surfaces.map(s => s.id))
  const out = new Set()
  for (const p of paths) {
    const m = /^apps\/web\/src\/plugins\/([^/]+)\/plugin\.json$/.exec(p)
    if (m && !ids.has(m[1])) out.add(`apps/web/src/plugins/${m[1]}/`)
  }
  return [...out].sort()
}

/**
 * The copy's own files of plugin `p` that sit where its package's scaffold lands: the path-taken
 * refusal of a dry `plugin add --json`, kept only when every path it names is one of the copy's
 * files of this plugin (a skill the guidance step carried as the copy had it, say). Those are
 * removed before the add, which lays the release's file there; the copy's edit to each is already
 * an item (`plugin-edit`), re-made on what the add wrote. Any other taken path is left to refuse.
 */
export function carriedScaffoldPaths(json, copyPaths) {
  let plan = null
  try {
    plan = JSON.parse(json)
  } catch {
    return []
  }
  const taken = (plan?.refusals ?? []).filter(r => r.code === 'path-taken')
  if (!taken.length || (plan.refusals ?? []).length !== taken.length) return []
  const paths = taken
    .flatMap(r => r.details ?? [])
    .map(d => /^(.+): the app has its own file there$/.exec(d)?.[1] ?? null)
  return paths.length && paths.every(rel => rel !== null && copyPaths.has(rel)) ? paths : []
}

/** An item title without its leading `<file>:<line>: `. */
const withoutSite = title => String(title ?? '').replace(/^\S+?:\d+: /, '')

/**
 * The import-rewrite items of a plugin `plugin convert` just made a package, settled against what
 * convert reports: `{ items, dropped }`. The rewrite ran on the 0.x tree, so its items name the
 * tree's paths (`apps/web/src/plugins/<id>/…`), which convert moved (`placed`, `{ from, to }`);
 * an import it could not rewrite convert finds again and leaves at the package path (`left`,
 * `{ file, line, specifier }`, `file` the tree path). Such a pair is one fix: the rewrite item is
 * dropped (its id in `dropped`) and convert's stays, carrying the rewrite's advice
 * (`detail.rewrite`, and its title after "the import rewrite:"). A pair is the same file and
 * specifier (the rewrite's line is the 0.x text's, convert's the rewritten one's, so lines can
 * differ: the nearest is taken), or, with no specifier, the same file and line. A rewrite item
 * convert does not repeat follows its file to the package path; one on a file that did not move
 * is kept as it is.
 * @param {readonly { id: string, kind: string, paths: string[], title?: string, detail?: { line?: number, specifier?: string } }[]} items
 * @param {readonly { from: string, to?: string | null }[]} placed
 * @param {readonly { file?: string, line?: number, specifier?: string }[]} left
 */
export function settleRewriteItems(items, placed, left) {
  const moved = new Map(placed.filter(p => p.to && p.to !== p.from).map(p => [p.from, p.to]))
  const repeat = (from, detail) => {
    const sameFile = left.filter(l => l.file === from)
    const bySpecifier = detail?.specifier
      ? sameFile.filter(l => l.specifier === detail.specifier)
      : []
    if (bySpecifier.length) {
      const line = Number(detail?.line ?? 0)
      return bySpecifier.reduce((a, b) =>
        Math.abs(Number(b.line ?? 0) - line) < Math.abs(Number(a.line ?? 0) - line) ? b : a
      )
    }
    return sameFile.find(l => (l.line ?? '') === (detail?.line ?? '')) ?? null
  }
  const leftItemOf = l =>
    items.find(
      i =>
        i.kind === 'plugin-convert-left' &&
        i.detail?.left?.file === l.file &&
        (i.detail?.left?.line ?? '') === (l.line ?? '') &&
        (i.detail?.left?.specifier ?? '') === (l.specifier ?? '')
    ) ?? null
  const advice = new Map()
  const out = []
  const dropped = []
  for (const i of items) {
    const from = i.paths?.[0]
    if (i.kind !== 'plugin-rewrite' || !from || !moved.has(from)) {
      out.push(i)
      continue
    }
    const l = repeat(from, i.detail)
    if (l) {
      dropped.push(i.id)
      const at = leftItemOf(l)
      if (at) {
        if (!advice.has(at)) advice.set(at, [])
        advice.get(at).push(withoutSite(i.title))
      }
      continue
    }
    const to = moved.get(from)
    out.push({
      ...i,
      paths: [to, ...i.paths.slice(1)],
      ...(i.title
        ? { title: i.title.startsWith(from) ? `${to}${i.title.slice(from.length)}` : i.title }
        : {}),
    })
  }
  const merged = out.map(i => {
    const more = [...new Set(advice.get(i) ?? [])].filter(Boolean)
    if (!more.length) return i
    return {
      ...i,
      title: `${i.title ?? ''}; the import rewrite: ${more.join('; ')}`,
      detail: { ...(i.detail ?? {}), rewrite: more },
    }
  })
  return { items: merged, dropped }
}

/**
 * A plugin's `plugin-convert-left` items grouped: those leaving the same import the same way (one
 * kind, specifier, detail and rewrite advice) are one fix, so one item lists every site
 * (`detail.sites`, each a convert `left`; `paths` every file). Sixty files each importing
 * `@/plugins/api/peers` are one item, not sixty. A self-path stays one item per site: each is its
 * own depth. A group of one is left as it is.
 * @template {{ id: string, kind: string, paths: string[], title?: string, detail?: { left?: { kind?: string, file?: string, to?: string | null, line?: number, specifier?: string, detail?: string }, rewrite?: string[] } }} T
 * @param {readonly T[]} items
 * @param {string} id the plugin's id
 * @returns {T[]}
 */
export function groupConvertLeft(items, id) {
  const groups = new Map()
  const keyOf = i => {
    const l = i.detail?.left
    if (i.kind !== 'plugin-convert-left' || !l || l.kind === 'self-path') return null
    return [l.kind, l.specifier ?? '', l.detail ?? '', ...(i.detail?.rewrite ?? [])].join('\0')
  }
  for (const i of items) {
    const k = keyOf(i)
    if (k === null) continue
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(i)
  }
  const out = []
  const done = new Set()
  for (const i of items) {
    const k = keyOf(i)
    const group = k === null ? null : groups.get(k)
    if (!group || group.length < 2) {
      out.push(i)
      continue
    }
    if (done.has(k)) continue
    done.add(k)
    const sites = group.map(g => g.detail.left)
    const files = [...new Set(sites.map(l => l.to ?? l.file).filter(Boolean))]
    const byFile = files.map(f => {
      const lines = sites
        .filter(l => (l.to ?? l.file) === f)
        .map(l => l.line)
        .filter(Boolean)
      return lines.length ? `${f}:${lines.join(',')}` : f
    })
    const l = sites[0]
    const rewrite = group[0].detail?.rewrite ?? []
    out.push({
      ...group[0],
      id: itemId('plugin-convert-left', `${id}\0group\0${k}`),
      paths: files,
      title: `\`plugin convert\` left ${l.kind}${l.specifier ? ` ('${l.specifier}')` : ''}${l.detail ? `: ${l.detail}` : ''}, at ${sites.length} sites, one fix: ${byFile.join('; ')}${rewrite.length ? `; the import rewrite: ${rewrite.join('; ')}` : ''}`,
      detail: { ...group[0].detail, left: l, sites },
    })
  }
  return out
}

/**
 * Re-point the open items whose paths `plugin convert` moved (`placed`: `{ from, to }`), the plugin
 * tree's own `CLAUDE.md` / `README.md` among them, which convert folds into the package's
 * `README.md`: a guidance item (an oversized file, stale paths) then names the file that is
 * there, and its decision changes it. The rewrite's items are `settleRewriteItems`'. Mutates the
 * items; returns the ids it re-pointed.
 * @param {{ id: string, kind?: string, state?: string, paths?: string[], source?: object }[]} items
 * @param {string} id the plugin's id
 * @param {readonly { from: string, to?: string | null }[]} placed
 */
export function repointConverted(items, id, placed) {
  const moved = new Map(placed.filter(p => p.to && p.to !== p.from).map(p => [p.from, p.to]))
  const tree = `apps/web/src/plugins/${id}/`
  for (const name of ['CLAUDE.md', 'README.md']) {
    if (!moved.has(`${tree}${name}`)) moved.set(`${tree}${name}`, `packages/plugin-${id}/README.md`)
  }
  const out = []
  for (const i of items) {
    if (i.state && i.state !== 'todo' && i.state !== 'doing') continue
    if (i.kind === 'plugin-rewrite' || !i.paths?.length) continue
    const paths = [...new Set(i.paths.map(p => moved.get(p) ?? p))]
    if (paths.length === i.paths.length && paths.every((p, k) => p === i.paths[k])) continue
    i.source = { ...(i.source ?? {}), convertedFrom: i.paths }
    i.paths = paths
    out.push(i.id)
  }
  return out
}

/**
 * The dependencies of the plugin packages `ids` (`packages/plugin-<id>/package.json`,
 * `dependencies` and `devDependencies`) that the worktree has not linked into the package's
 * `node_modules`, as `<dep> (packages/plugin-<id>)`. A package `plugin add` or `plugin convert`
 * just wrote has none linked until `pnpm install` runs.
 * @param {string} wt
 * @param {readonly string[]} ids
 */
export function packageInstallGaps(wt, ids) {
  const missing = []
  for (const id of ids) {
    const dir = `packages/plugin-${id}`
    const file = path.join(wt, dir, 'package.json')
    if (!existsSync(file)) continue
    let json
    try {
      json = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    for (const dep of Object.keys({ ...json.dependencies, ...json.devDependencies })) {
      if (!existsSync(path.join(wt, dir, 'node_modules', dep, 'package.json'))) {
        missing.push(`${dep} (${dir})`)
      }
    }
  }
  return missing
}

/** A token that builds a path from the file's own place. */
const SELF_PATH = /\b(?:__dirname|__filename|import\.meta\.(?:dirname|filename|url))\b/

/**
 * What a `plugin-convert-left` item can be pointed at, beyond what `plugin convert` said:
 * `{ candidates: string[], forms: string[], hint: string | null }`.
 *
 * - An import of a 0.x module 1.0 no longer has (`@/plugins/api/peers`): the public forms of the
 *   names it gave (`public-forms.mjs`), as candidates.
 * - A path built from the file's own place (`self-path`): the file was at `left.file` and is at
 *   `left.to`, so every `../` counts from the wrong folder. For each line of `text` (the file as it
 *   is now) that builds one from relative pieces, the target the old path resolved to and the
 *   relative path that names it from the new place. A target that moved too (a fixture of the
 *   plugin, which went into the package with it) is followed through `homeOf` (old path → where it
 *   is now, or null when it is nowhere); without it the target is taken as unmoved.
 * @param {{ kind?: string, file?: string, to?: string | null, specifier?: string }} left
 * @param {string | null} text
 * @param {{ homeOf?: (p: string) => string | null }} [options]
 */
export function convertLeftHelp(left, text, { homeOf = p => p } = {}) {
  const forms = left?.specifier ? publicFormsOfModule(left.specifier) : []
  const candidates = [...new Set(forms.flatMap(f => f.candidates))]
  let hint = null
  if (left?.kind === 'self-path' && left.file && left.to && left.file !== left.to) {
    const oldDir = path.posix.dirname(left.file)
    const newDir = path.posix.dirname(left.to)
    const depth = d => d.split('/').length
    const found = []
    for (const line of String(text ?? '').split('\n')) {
      if (!SELF_PATH.test(line)) continue
      const pieces = [...line.matchAll(/(['"`])((?:(?!\1)[^\\$])*)\1/g)].map(m => m[2])
      if (!pieces.length || !/^\.\.?(?:\/|$)/.test(pieces[0])) continue
      const rel = pieces.join('/')
      const target = path.posix.normalize(path.posix.join(oldDir, rel))
      if (target.startsWith('..')) continue
      const home = homeOf(target)
      if (!home) {
        found.push(
          `'${rel}' named ${target} from ${oldDir}, which is not in the worktree any more: find where it went (\`git log --follow\` on it), then count from ${newDir}`
        )
        continue
      }
      let now = path.posix.relative(newDir, home)
      if (!now.startsWith('.')) now = `./${now}`
      found.push(
        `'${rel}' named ${target} from ${oldDir}${home === target ? '' : `, which is ${home} now`}; from ${newDir} it is '${now}'`
      )
    }
    hint = [
      `the file moved from ${oldDir} (${depth(oldDir)} folder(s) deep) to ${newDir} (${depth(newDir)} deep): re-count \`../\` for the package's depth, so the path names the target the old path resolved to`,
      ...found,
    ].join('; ')
  }
  return { candidates, forms: forms.map(f => f.use), hint }
}

/**
 * A package's typecheck output (`tsc --noEmit` in `packageDir`) as its errors by file:
 * `Map<repoPath, string[]>`, each line `<line>:<col> TSnnnn <message>`. A path tsc printed relative
 * to the package is made the worktree's; one outside the package keeps its place.
 * @param {string} output
 * @param {string} packageDir
 */
export function typecheckErrorsByFile(output, packageDir) {
  const out = new Map()
  const re = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/
  for (const raw of String(output ?? '').split('\n')) {
    const m = re.exec(raw.trim())
    if (!m) continue
    const [, file, line, col, code, message] = m
    const rel = path.posix.normalize(path.posix.join(packageDir, file.replaceAll('\\', '/')))
    if (!out.has(rel)) out.set(rel, [])
    out.get(rel).push(`${line}:${col} ${code} ${message}`)
  }
  return out
}

/**
 * A package's typecheck output routed by the package that owns each file: a package's `tsc`
 * reaches into the sources of a plugin package it depends on, and an error there is that
 * package's, never the importer's. `{ own, others }`: `own` the files of `packages/plugin-<id>/`
 * and of anything that is no plugin package (a kit package, the app), `others` a map from each
 * other plugin's id to its files' errors.
 * @param {Map<string, string[]>} byFile
 * @param {string} id
 */
export function routeTypecheck(byFile, id) {
  const own = new Map()
  const others = new Map()
  for (const [file, lines] of byFile) {
    const other = /^packages\/plugin-([a-z0-9-]+)\//.exec(file)?.[1]
    if (!other || other === id) {
      own.set(file, lines)
      continue
    }
    if (!others.has(other)) others.set(other, new Map())
    others.get(other).set(file, lines)
  }
  return { own, others }
}

/**
 * A plugin package's typecheck failure, split by the items that own its files:
 * `{ paths, errors, attached }`. A file an open item already names in its `paths` (not a folder)
 * is that item's: its errors go to `attached` (`Map<itemId, Map<file, errors>>`), so the plugin-check
 * item never holds what another item's change settles. The rest are this item's `paths`, each
 * with its `errors`. An output with no error lines leaves `paths` empty and nothing attached.
 * @param {Map<string, string[]>} byFile
 * @param {readonly { id: string, state?: string, paths?: string[] }[]} openItems
 */
export function splitTypecheck(byFile, openItems) {
  const owner = new Map()
  for (const i of openItems) {
    if (i.state && i.state !== 'todo' && i.state !== 'doing') continue
    for (const p of i.paths ?? []) if (!p.endsWith('/') && !owner.has(p)) owner.set(p, i.id)
  }
  const paths = []
  const errors = {}
  const attached = new Map()
  for (const [file, lines] of byFile) {
    const id = owner.get(file)
    if (id) {
      if (!attached.has(id)) attached.set(id, new Map())
      attached.get(id).set(file, lines)
    } else {
      paths.push(file)
      errors[file] = lines
    }
  }
  return { paths: paths.sort(), errors, attached }
}

/**
 * Whether `p` is one of plugin `id`'s docs in the host (`docs/plugins/<id>/`). A published plugin
 * re-made from its package keeps its docs in its own repository: the copy's are neither carried
 * nor an edit to re-make.
 */
export const isPluginDoc = (id, p) => String(p).startsWith(`docs/plugins/${id}/`)
