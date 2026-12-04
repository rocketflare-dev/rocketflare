/**
 * The replant's plugin step, its pure parts: what each kind of installed plugin becomes on the
 * 1.0 tree (`plugins.mjs` reads git and writes; this module decides).
 *
 * | the copy's plugin                               | on the 1.0 tree                                         |
 * | ----------------------------------------------- | ------------------------------------------------------- |
 * | the kit's reference plugin (`example-feature`)  | 1.0's package (the plant's); each copy edit an item     |
 * | a published plugin (a tree, from its repository) | its tree at the copy's bytes, the kit's names given back |
 * | the app's own plugin (its repository the copy's) | its tree through the import rewrite, `appOwned: true`   |
 *
 * A published plugin's files keep the copy's bytes but for the names 0.x's rename gave the app
 * (`@<slug>/shared`, `<slug>-light`/`-dark` and the other fixed names): the rewriter's reversal,
 * nothing more, so an unedited plugin is its release again and `plugin upgrade` has the baseline it
 * expects. The edits the copy made stay in the tree, each an item with its diff.
 *
 * Kit repository only (`kitOnly`).
 */
import { BARREL_KINDS, BARRELS } from '../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import { itemId, repoKey } from './classify.mjs'
import { classifyStatement } from './destructive-sql.mjs'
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

/** The copy's surface record, as 1.0 keeps it: unchanged, and `appOwned: true` for the app's own. */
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
 * Whether a published plugin's repository has released it as a plugin PACKAGE since the copy
 * installed it, the way 1.0's `plugin upgrade` decides (`plugin.json` and `package.json` at the
 * plugin's folder, no `rocketflare-plugin.json`): `{ tag, version, command }` for the newest such
 * release, or null. `shapeAt(tag)` reads the folder at a tag: `{ package, tree }` booleans.
 */
export function packageMajor({ id, installed, tags, shapeAt }) {
  const later = releaseTagsOf(tags, id).filter(
    t => installed === null || compareVersion(t.version, installed) > 0
  )
  for (const t of [...later].reverse()) {
    const shape = shapeAt(t.tag)
    if (shape.package && !shape.tree) {
      return {
        tag: t.tag,
        version: t.version,
        command: `pnpm plugin upgrade ${id} --to ${t.version}`,
      }
    }
  }
  return null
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
