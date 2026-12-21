/**
 * `node scripts/replant.mjs plugins <replant worktree> [--apply] [--json] [--plugin-source <dir>]…
 * [--own <id>]…`: the copy's installed plugins onto the 1.0 tree, one commit per plugin.
 *
 * 1.0 has one plugin shape, the package, so every 0.x tree plugin leaves this step as one. By where
 * it came from (the rule is `pluginOrigin` in `classify.mjs`, which the inventory reads too):
 *
 * - **the kit's reference plugin** (`example-feature`) is a package in 1.0, put there (or removed
 *   with the copy's removal) by the plant. Each file of it the copy edited is an item naming the
 *   file's 1.0 home, re-made as a direct edit to the package; nothing is written.
 * - **the app's own plugin** is carried whole in its tree shape, its code through the import
 *   rewrite (the rewriter's own pass, `planRewrite({ plugins })`), its surface recorded
 *   `appOwned: true`, then converted by 1.0's own `pnpm plugin convert <id> --apply` into
 *   `packages/plugin-<id>/` and its scaffold. What convert leaves for the author is an item each.
 * - **a published plugin** becomes its package release, installed by 1.0's own `pnpm plugin add`
 *   from the `--plugin-source` clone: the newest release that is a plugin package and whose `kit`
 *   range admits the release (`packageRelease`). Each file the copy edited or added (found by the
 *   inventory, comparing with the release it installed) is an item with its diff under
 *   `.upgrade/replant-<v>/plugins/<id>/` and its home in the package (`packageHomeOf`): the agent
 *   re-makes it as a direct edit to the package file, which `pnpm plugin upgrade` merges from then
 *   on, or in the scaffold the add laid out, which is the app's.
 * - **a published plugin the app clearly diverged from** (`--own <id>`, the agent's judgement from
 *   the plan's divergence line) is carried as the app's own plugin instead: its tree at the copy's
 *   bytes through the import rewrite, `appOwned: true`, then `plugin convert`. The choice is
 *   recorded on the plugin's item (`carriedAs`), in its commit and in the replant report.
 *
 * A published plugin with no clone given, or no package release that admits the release, is not
 * carried: an item names both ways out (the clone, or `--own`), and the step is not done until it
 * is. Its toml bindings were carried by `carry` (checked here: one missing is an item). A worktree
 * without 1.0's plugin command (a fixture's) leaves the add or the convert as an item naming it.
 *
 * After the commits, three checks of the worktree as it stands, each run only when the worktree has
 * what it needs (an install): `plugin check --json` (a failure is an item, warnings are recorded
 * per plugin), Biome over each converted package (a finding is a `plugin-lint` item, never first
 * met by a later `done`) and a `db:generate` probe, its output thrown away (a statement on a plugin's table,
 * or a destructive one, is an item: the carried plugins' tables must need nothing).
 *
 * Without `--apply`: the plan, nothing written. Run again, a plugin already committed is skipped;
 * one stopped part way is done again from the last commit. Kit repository only (`kitOnly`).
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addBarrelLine } from '../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import { packageHomeOf } from '../../packages/kit-tools/src/plugins/package/plugin-package.mjs'
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { containedPath } from '../../packages/kit-tools/src/repository/repo-paths.mjs'
import { KIT } from '../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import { biomeFormatter } from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { otherTreeEnv } from '../lib/scratch-checkout.mjs'
import { itemId, pluginOf, repoKey } from './classify.mjs'
import {
  consoleIo,
  EXIT,
  gateBiomeArgs,
  git,
  gitOut,
  realish,
  TRAILER,
  WORKBENCH,
} from './common.mjs'
import { lsTree, readBlobs, tryGit } from './git-read.mjs'
import { kitLayoutHome, takeInventory } from './inventory.mjs'
import { loadMaps } from './maps.mjs'
import { loadPinRename } from './normalise.mjs'
import {
  barrelEdits,
  carriedScaffoldPaths,
  checkByPlugin,
  divergence,
  FORMATTED_FILE,
  groupConvertLeft,
  isPluginDoc,
  packageInstallGaps,
  packageRelease,
  pluginFileBytes,
  pluginItemId,
  pluginSourceMap,
  probeStatements,
  repointConverted,
  routeTypecheck,
  settleRewriteItems,
  splitTypecheck,
  surfaceRecord,
  typecheckErrorsByFile,
  unrecordedPluginDirs,
} from './plugins-lib.mjs'
import { openRelease } from './release.mjs'
import { planRewrite } from './rewrite.mjs'
import { reversalFor } from './rewrite-lib.mjs'
import { mergeItems, stateDirOf, writeState } from './state.mjs'
import { loadWorktreeState } from './status.mjs'

export const USAGE = `usage: node scripts/replant.mjs plugins <worktree> [--apply] [--check] [--json] [--plugin-source <dir>]... [--own <id>]...

The copy's installed plugins onto the 1.x tree as packages, one commit each: a published plugin as
its package release (\`plugin add\`), the copy's edits to it as items re-made on the package; the
app's own through the import rewrite, then \`plugin convert\`; the kit's reference plugin left to
1.0's package (the copy's edits to it as items).

  --apply                write and commit (without: the plan, and nothing written)
  --plugin-source <dir>  a clone of a plugin's repository (repeatable): its package releases are
                         read there, and the copy's edits found by comparing with the release it
                         installed
  --own <id>             a published plugin the app clearly diverged from (repeatable): carry it as
                         the app's own plugin (its tree, then \`plugin convert\`) instead of the
                         published package plus the app's edits
  --check                the checks alone, on the worktree as it stands (after \`pnpm install\`)
  --json                 the plan as JSON

After the commits: \`plugin check\`, Biome over each converted package and a \`db:generate\`
probe (its output thrown away), when the worktree is installed with the plugins' dependencies; otherwise install, then run with --check.`

const REPORT = 'plugins.json'

/** `[--plugin-source <dir>]…` and the rest. */
export function parsePluginArgs(argv) {
  const out = {
    positional: [],
    apply: false,
    check: false,
    json: false,
    help: false,
    sources: [],
    own: [],
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') out.apply = true
    else if (a === '--json') out.json = true
    else if (a === '--check') out.check = true
    else if (a === '--help' || a === '-h') out.help = true
    else if (a === '--plugin-source' || a.startsWith('--plugin-source=')) {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i]
      if (!v || v.startsWith('--')) return { error: '--plugin-source needs a value' }
      out.sources.push(path.resolve(v))
    } else if (a === '--own' || a.startsWith('--own=')) {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i]
      if (!v || v.startsWith('--')) return { error: '--own needs a plugin id' }
      out.own.push(v)
    } else if (a.startsWith('--')) return { error: `unknown option ${a}` }
    else out.positional.push(a)
  }
  return out
}

/** Everything the plan reads, built once. */
async function buildContext(state, wt, sources) {
  const release = openRelease({
    kit: state.release.source ?? WORKBENCH,
    version: state.release.version,
    fetch: false,
  })
  if (release.problem) throw new Error(release.problem)
  if (release.commit !== state.release.commit) {
    throw new Error(
      `release ${state.release.version} is ${release.commit.slice(0, 12)} now, the replant's is ${state.release.commit.slice(0, 12)}`
    )
  }
  const kitDir = release.gitDir
  const base = state.copy.base
  const { layout, tests } = await kitLayoutHome()
  const inventory = await takeInventory({
    copy: wt,
    kitDir,
    to: state.release.commit,
    ref: base,
    layout,
    testHomes: tests,
    pluginSources: sources,
  })
  const pin = inventory.kit.pin.commit
  const oldTree = lsTree(wt, base)
  const manifest = JSON.parse(
    readBlobs(wt, [oldTree.get(inventory.copy.provenance).oid])
      .get(oldTree.get(inventory.copy.provenance).oid)
      .toString('utf8')
  )
  const lib = await loadPinRename(kitDir, pin)
  let reversal
  let isBinary
  try {
    const app = state.copy.app
    const names = lib.rename.deriveNames(app.slug, app.display, { domain: app.domain })
    let namespace = []
    try {
      namespace =
        (await loadMaps({ kitDir, pin, target: state.release.commit, layout })).namespace ?? []
    } catch {}
    reversal = reversalFor({
      slug: app.slug,
      translate: t => lib.rename.applyReplacements(t, names).text,
      fixedNames: KIT.fixed,
      namespaceTokens: namespace,
    })
    isBinary = lib.rename.isBinary
  } finally {
    lib.cleanup?.()
  }
  const blobCache = new Map()
  const oldBytes = p => {
    const e = oldTree.get(p)
    if (!e) return null
    if (!blobCache.has(e.oid)) blobCache.set(e.oid, readBlobs(wt, [e.oid]).get(e.oid))
    return blobCache.get(e.oid)
  }
  return { kitDir, layout, inventory, oldTree, oldBytes, manifest, reversal, isBinary }
}

const nowBytes = (wt, p) => {
  try {
    if (!lstatSync(path.join(wt, p)).isFile()) return null
    return readFileSync(path.join(wt, p))
  } catch {
    return null
  }
}

/** The plan: one entry per recorded plugin, and the copy-wide items. */
export async function planPlugins(state, wt, { sources = [], own = [] } = {}) {
  const c = await buildContext(state, wt, sources)
  const surfaces = (c.manifest.surfaces ?? []).filter(s => s.kind === 'plugin')
  const summaries = new Map((c.inventory.plugins ?? []).map(p => [p.id, p]))
  const sourceDirs = pluginSourceMap(sources, dir => {
    const r = tryGit(dir, ['remote', 'get-url', 'origin'])
    return r.ok ? r.out.trim() : null
  })
  const done = new Set(state.items.filter(i => i.state === 'done').map(i => i.id))
  const ownIds = new Set(own)
  const originOf = s => summaries.get(s.id)?.origin ?? 'external'
  const unknownOwn = [...ownIds].filter(
    id => !surfaces.some(s => s.id === id && originOf(s) === 'external')
  )
  if (unknownOwn.length) {
    throw new Error(
      `--own names ${unknownOwn.join(', ')}, which the copy did not install from a plugin repository`
    )
  }
  // How each is carried: the kit's package, a conversion of the tree, or a published package.
  const modeOf = s => {
    const origin = originOf(s)
    if (origin === 'kit') return 'kit'
    if (origin === 'app' || ownIds.has(s.id)) return 'convert'
    return 'package'
  }

  // The trees to convert, their code through the import rewriter, in one pass.
  const convertIds = surfaces.filter(s => modeOf(s) === 'convert').map(s => s.id)
  const pendingConvert = convertIds.filter(id => !done.has(pluginItemId(id)))
  let rewritten = new Map()
  let rewriteItems = []
  let rewriteProblem = null
  if (pendingConvert.length) {
    try {
      const r = await planRewrite({
        worktree: wt,
        kitDir: c.kitDir,
        from: state.copy.base,
        to: state.release.commit,
        layout: c.layout,
        plugins: pendingConvert,
      })
      rewritten = r.texts ?? new Map()
      rewriteItems = r.items
    } catch (err) {
      rewriteProblem = err.message
    }
  }

  const tables = new Map()
  const plugins = []
  for (const s of surfaces) {
    const origin = originOf(s)
    const mode = modeOf(s)
    const files = c.inventory.files.filter(f => f.class === 'plugin' && f.plugin?.id === s.id)
    const anchorText = c.oldBytes(s.anchor)?.toString('utf8') ?? null
    let anchor = null
    try {
      anchor = anchorText ? JSON.parse(anchorText) : null
    } catch {}
    tables.set(s.id, anchor?.schema?.tables ?? [])
    const entry = {
      id: s.id,
      origin,
      mode,
      carriedAs: mode === 'kit' ? 'kit' : mode === 'package' ? 'published' : 'own',
      itemId: pluginItemId(s.id),
      done: done.has(pluginItemId(s.id)),
      source: s.source ?? null,
      release: null,
      unresolved: null,
      divergence: origin === 'external' ? divergence(files) : null,
      writes: [],
      barrels: [],
      surface: null,
      notes: [],
      items: [],
      counts: {
        files: files.length,
        written: 0,
        guidance: 0,
        same: 0,
        reversed: 0,
        rewritten: 0,
      },
      manifest: anchor,
    }
    plugins.push(entry)
    // Committed already: its commit says what was done; nothing is planned again.
    if (entry.done) continue
    if (mode === 'kit') {
      if (!anchorText)
        entry.notes.push(`the copy removed it; the plant's examples step removed 1.x's package`)
      else
        entry.notes.push(
          `1.x's package (packages/plugin-${s.id}/ and its scaffold), put there by the plant`
        )
      for (const f of files.filter(f => f.plugin.status === 'edited')) {
        entry.items.push({
          id: itemId('plugin-example-edit', f.path),
          kind: 'plugin-example-edit',
          paths: [f.path, ...(f.home?.path && f.home.path !== f.path ? [f.home.path] : [])],
          title: `${f.path}: the copy edited ${s.id}'s file; its 1.x home is ${f.home?.path ?? 'not known'} (${f.home?.kind ?? '?'}): re-make the edit there`,
          detail: { home: f.home ?? null, inventory: f.id },
          patch: f.patch ?? null,
        })
      }
      continue
    }
    if (mode === 'package') {
      planPublished(entry, s, files, { sourceDirs, state, wt })
      continue
    }

    // A tree to convert: the app's own, or a published one the app diverged from (`--own`).
    entry.notes.push(
      origin === 'app'
        ? "the app's own plugin: its tree carried whole, its code through the import rewrite, recorded appOwned, then `plugin convert` makes it a package"
        : `a published plugin carried as the app's own (--own): its tree at the copy's bytes through the import rewrite, recorded appOwned, then \`plugin convert\` makes it a package; ${s.source?.repo ?? 'its repository'}'s releases no longer reach it`
    )
    if (rewriteProblem) {
      entry.items.push({
        id: itemId('plugin-rewrite', `${s.id}\0problem`),
        kind: 'plugin-rewrite',
        paths: [],
        title: `${s.id}: the import rewrite could not run (${rewriteProblem}); its files carry the kit's names given back, their imports as the copy wrote them`,
      })
    }
    for (const r of rewriteItems.filter(r => pluginOf(r.file, [s]))) {
      entry.items.push({
        id: itemId('plugin-rewrite', r.id),
        kind: 'plugin-rewrite',
        paths: [r.file],
        title: `${r.file}:${r.line}: ${r.detail}`,
        detail: { rewriteKind: r.kind, specifier: r.specifier, line: r.line },
      })
    }
    const notCompared = files.filter(f => f.plugin.status === 'not-compared')
    if (origin === 'external' && notCompared.length) {
      entry.notes.push(
        `its ${notCompared.length} file(s) were not compared with its release (${notCompared[0].plugin.reason}): carried as the copy has them`
      )
    }

    // The files, at the copy's bytes: the kit's names given back, an own plugin's code rewritten.
    for (const f of files) {
      const bytes = c.oldBytes(f.path)
      if (!bytes) continue
      const out = pluginFileBytes({
        path: f.path,
        bytes,
        reversal: c.reversal,
        isBinary: c.isBinary,
        rewritten: rewritten.get(f.path) ?? null,
      })
      const now = nowBytes(wt, f.path)
      const guidance = /\.mdx?$/.test(f.path)
      if (now) {
        if (Buffer.compare(now, out.bytes) === 0) {
          entry.counts[guidance ? 'guidance' : 'same'] += 1
          continue
        }
        // The guidance step carried the plugin's text as the copy had it: the names go back here,
        // as in the plugin's code, so its guidance names what 1.0 has (`@rocketflare/shared`).
        // Text the guidance step changed is its own, and stays.
        if (guidance) entry.counts.guidance += 1
        if (guidance && Buffer.compare(now, bytes) !== 0) continue
        if (!guidance && Buffer.compare(now, bytes) === 0) {
          entry.counts.same += 1
          continue
        }
        if (!guidance) {
          entry.items.push({
            id: itemId('plugin-collision', f.path),
            kind: 'plugin-collision',
            paths: [f.path],
            title: `${f.path}: 1.x's tree already has a different file here; ${s.id}'s was not written`,
          })
          continue
        }
      }
      if (out.rewrite) entry.counts.rewritten += out.changed ? 1 : 0
      if (out.reversed) entry.counts.reversed += 1
      entry.writes.push({
        path: f.path,
        bytes: out.bytes,
        format: !out.rewrite && out.changed && FORMATTED_FILE.test(f.path),
        mode: c.oldTree.get(f.path)?.mode ?? null,
      })
    }
    entry.counts.written = entry.writes.length

    // Its barrel lines and its record, as the tree `plugin convert` reads.
    const planned = new Set(entry.writes.map(w => w.path))
    const finalAnchor = entry.writes.find(w => w.path === s.anchor)
    let manifest = anchor
    try {
      if (finalAnchor) manifest = JSON.parse(finalAnchor.bytes.toString('utf8'))
    } catch {}
    entry.manifest = manifest
    entry.surface = surfaceRecord({ ...s }, 'app')
    entry.barrelHas = p => planned.has(p) || nowBytes(wt, p) !== null

    // Its wiring the carries were to bring: dependencies.
    const pkgText = p => nowBytes(wt, p)?.toString('utf8') ?? null
    for (const [dirName, deps] of Object.entries(manifest?.dependencies ?? {})) {
      const pkg = pkgText(`${dirName}/package.json`)
      if (!pkg) continue
      let parsed = {}
      try {
        parsed = JSON.parse(pkg)
      } catch {}
      const have = { ...parsed.dependencies, ...parsed.devDependencies }
      const missing = Object.keys(deps).filter(d => !(d in have))
      if (missing.length) {
        entry.items.push({
          id: itemId('plugin-wiring', `${s.id}\0deps\0${dirName}`),
          kind: 'plugin-wiring',
          paths: [`${dirName}/package.json`],
          title: `${dirName}/package.json lacks ${s.id}'s dependencies ${missing.join(', ')}: add them (the copy's versions) and run pnpm install`,
        })
      }
    }
    bindingItems(entry, s.id, manifest, pkgText)
  }

  // Plugin folders the committed records do not name.
  const copyItems = []
  for (const dir of unrecordedPluginDirs(c.oldTree.keys(), surfaces)) {
    copyItems.push({
      id: itemId('plugin-unrecorded', dir),
      kind: 'plugin-unrecorded',
      paths: [dir],
      title: `${dir}: a plugin folder the copy's committed .rocketflare.json does not record (an install with --local records to the git-ignored .rocketflare.local.json): not carried; record it in the copy and run \`plugins\` again`,
    })
  }

  // The barrel files and the theme names: the inventory's and carry's items this step finishes.
  const barrelFiles = new Set([
    'packages/shared/src/plugins/index.ts',
    'apps/web/src/plugins/server.ts',
    'apps/web/src/plugins/ui.ts',
    'apps/web/src/plugins/schema.ts',
    'apps/web/src/plugins/worker-exports.ts',
    'apps/cli/src/plugins/index.ts',
  ])
  const pluginPaths = new Set(c.inventory.files.filter(f => f.class === 'plugin').map(f => f.path))
  const covers = [
    ...c.inventory.files
      .filter(f => barrelFiles.has(f.path) && f.class !== 'identical' && f.class !== 'deleted')
      .map(f => f.id)
      .filter(id => !done.has(id)),
    ...state.items
      .filter(
        i =>
          i.id === 'carry:theme:other-files' &&
          i.state !== 'done' &&
          (i.paths ?? []).every(p => pluginPaths.has(p))
      )
      .map(i => i.id),
  ]
  return { plugins, copyItems, covers, tables, inventory: c.inventory }
}

/** An item for each of the plugin's toml bindings a toml lacks (the carry was to bring them). */
function bindingItems(entry, id, manifest, pkgText) {
  const tomls = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
  for (const b of manifest?.bindings ?? []) {
    const name = b?.binding ?? b?.name
    if (!name) continue
    const lacking = tomls.filter(t => {
      const text = pkgText(t)
      return text !== null && !new RegExp(`(?:binding|name)\\s*=\\s*"${name}"`).test(text)
    })
    if (lacking.length) {
      entry.items.push({
        id: itemId('plugin-wiring', `${id}\0binding\0${name}`),
        kind: 'plugin-wiring',
        paths: lacking,
        title: `${lacking.join(' and ')} lack${lacking.length === 1 ? 's' : ''} ${id}'s binding ${name}: carry it from the copy's toml`,
      })
    }
  }
}

/**
 * A published plugin's plan: its package release from the clone, the `plugin add` that installs
 * it, and an item per file the copy edited or added, with its home in the package. With no clone,
 * or no package release that admits the kit release, `entry.unresolved` says why (not carried).
 */
function planPublished(entry, s, files, { sourceDirs, state, wt }) {
  const id = s.id
  const dir = sourceDirs.get(repoKey(s.source?.repo))
  const subdir = (s.source?.subdir ?? '').replace(/^\/|\/$/g, '')
  const ways = `give --plugin-source <a clone of ${s.source?.repo ?? 'its repository'}> holding a package release of it for kit ${state.release.version}, or carry it as the app's own plugin with --own ${id}`
  if (!dir) {
    entry.unresolved = `its repository was not given (--plugin-source): ${ways}`
  } else {
    const tags = gitTry(dir, ['tag', '--list', `${id}-v*`])
      .split('\n')
      .filter(Boolean)
    const at = name => (subdir ? `${subdir}/${name}` : name)
    const has = (tag, name) => tryGit(dir, ['cat-file', '-e', `${tag}:${at(name)}`]).ok
    const found = packageRelease({
      id,
      tags,
      kit: state.release.version,
      shapeAt: tag => {
        const pkg = has(tag, 'plugin.json') && has(tag, 'package.json')
        let range = null
        if (pkg) {
          try {
            const m = JSON.parse(gitTry(dir, ['show', `${tag}:${at('plugin.json')}`]))
            range = typeof m.kit === 'string' ? m.kit : null
          } catch {}
        }
        return { package: pkg, tree: has(tag, 'rocketflare-plugin.json'), range }
      },
    })
    if (found.problem) entry.unresolved = `${found.problem}: ${ways}`
    else {
      const listed = gitTry(dir, ['ls-tree', '-r', '--name-only', found.tag, '--', subdir || '.'])
        .split('\n')
        .filter(Boolean)
        .map(p => (subdir ? p.slice(subdir.length + 1) : p))
      entry.release = { ...found, dir, subdir, files: listed }
      entry.copyPaths = new Set(files.map(f => f.path))
    }
  }
  if (entry.unresolved) {
    entry.items.push({
      id: itemId('plugin-unresolved', id),
      kind: 'plugin-unresolved',
      paths: [],
      title: `${id} is not carried: ${entry.unresolved}; then run \`plugins --apply\` again`,
    })
    return
  }
  const r = entry.release
  entry.notes.push(
    `the published package ${id} ${r.version} (${r.tag}, "kit": "${r.range}"), installed by \`pnpm plugin add\`; the copy had ${s.source?.version ?? '?'} as a tree`
  )
  const d = entry.divergence
  if (d.edited || d.added) {
    entry.notes.push(
      `the copy changed ${d.edited} of its ${d.files} file(s) (${d.lines} line(s)) and added ${d.added}: each an item, re-made on the package; when it has clearly diverged, carry it as the app's own instead (--own ${id})`
    )
  }
  const docs = []
  for (const f of files) {
    const status = f.plugin.status
    if (isPluginDoc(id, f.path)) {
      docs.push(f.path)
      continue
    }
    if (status !== 'edited' && status !== 'not-upstream') continue
    const home = packageHomeOf(id, f.path, r.files)
    const where =
      home.kind === 'engine'
        ? `on ${home.path} (the package: a direct edit, merged by its upgrades)`
        : home.kind === 'scaffold'
          ? `on ${home.path} (the scaffold the add laid out: the app's own)`
          : "in the app's own code (a domain), or drop it: no file of the package matches"
    const guessed = home.guessed ? ' (matched by name)' : ''
    entry.items.push({
      id: itemId('plugin-edit', f.path),
      kind: 'plugin-edit',
      // The 0.x path names the copy's text; the package file is where the edit is re-made, so a
      // batch decision on the item owns that file.
      paths: [f.path, ...(home.path && home.path !== f.path ? [home.path] : [])],
      title:
        status === 'edited'
          ? `${f.path}: the copy's edit to ${id} ${s.source?.version ?? ''}, to re-make ${where}${guessed}`
          : `${f.path}: a file the copy added to ${id}'s tree, to keep ${where}${guessed}`,
      detail: {
        change: status === 'edited' ? 'changed' : 'added',
        home,
        upstreamPath: f.plugin.upstreamPath ?? null,
        inventory: f.id,
        package: { version: r.version, tag: r.tag },
      },
      patch: f.patch ?? null,
    })
  }
  if (docs.length) {
    entry.notes.push(
      `the copy's ${docs.length} doc file(s) under docs/plugins/${id}/ dropped: a published plugin's docs are its repository's (its release ${r.version}'s, not the copy's ${s.source?.version ?? ''})`
    )
  }
  const notCompared = files.filter(
    f => f.plugin.status === 'not-compared' && !isPluginDoc(id, f.path)
  )
  if (notCompared.length) {
    entry.items.push({
      id: itemId('plugin-not-compared', id),
      kind: 'plugin-not-compared',
      paths: [],
      title: `${id}: ${notCompared.length} of its file(s) were not compared with the release the copy installed (${notCompared[0].plugin.reason}): read them against ${s.source?.version ?? 'that release'} for an edit to re-make on the package, or carry it as the app's own (--own ${id}) when that release cannot be had`,
    })
  }
  bindingItems(entry, id, entry.manifest, p => nowBytes(wt, p)?.toString('utf8') ?? null)
}

const gitTry = (dir, args) => {
  const r = tryGit(dir, args)
  return r.ok ? r.out : ''
}

/** Write one plugin's files, format what the reversal changed, add its barrel lines and record. */
function writePlugin(wt, p) {
  const texts = new Map()
  for (const w of p.writes) {
    const abs = containedPath(wt, w.path)
    mkdirSync(path.dirname(abs), { recursive: true })
    rmSync(abs, { force: true })
    writeFileSync(abs, w.bytes)
    if (w.mode === '100755') spawnSync('chmod', ['755', abs])
    if (w.format) texts.set(w.path, w.bytes.toString('utf8'))
  }
  if (texts.size) {
    const local = path.join(wt, 'node_modules', '.bin', 'biome')
    const bin = existsSync(local) ? local : path.join(WORKBENCH, 'node_modules', '.bin', 'biome')
    const stage = mkdtempSync(path.join(os.tmpdir(), 'replant-plugins-'))
    try {
      for (const [rel, text] of biomeFormatter(wt, stage, { bin })(texts, p.id))
        writeFileSync(containedPath(wt, rel), text)
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  const edits = barrelEdits({
    id: p.id,
    manifest: p.manifest,
    has: p.barrelHas,
    read: rel => nowBytes(wt, rel)?.toString('utf8') ?? null,
    addBarrelLine,
  })
  for (const e of edits) {
    if (e.missing) continue
    writeFileSync(containedPath(wt, e.file), e.after)
  }
  p.barrels = edits.map(e => (e.missing ? `${e.file} (missing in 1.x)` : e.file))
  const manifestPath = path.join(wt, '.rocketflare.json')
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'))
  m.surfaces ??= []
  const at = m.surfaces.findIndex(s => s.id === p.id)
  if (at === -1) m.surfaces.push(p.surface)
  else m.surfaces[at] = p.surface
  writeFileSync(manifestPath, formatJson(m))
  return [
    ...p.writes.map(w => w.path),
    ...edits.filter(e => !e.missing).map(e => e.file),
    '.rocketflare.json',
  ]
}

/** What the plugin's commit and item say it became. */
function carriedLine(p) {
  if (p.mode === 'kit') return `${p.id}, the kit's reference plugin: 1.x's package.`
  if (p.mode === 'package') {
    const r = p.release
    return `${p.id}: the published package ${r.version} (${r.tag}) from ${p.source?.repo ?? '?'}, installed by \`pnpm plugin add\`, in place of the copy's ${p.source?.version ?? ''} tree. Carried as: published; the copy's edits to it are items, re-made on the package.`
  }
  return `${p.id}, ${p.origin === 'app' ? "the app's own plugin" : `published from ${p.source?.repo ?? '?'} but carried as the app's own (--own)`}: ${p.counts.written} file(s) carried, ${p.counts.rewritten} rewritten by the import rewrite, ${p.counts.reversed} with the kit's names given back; recorded appOwned, then \`plugin convert\`. Carried as: own.`
}

function message(state, p, covers) {
  const lines = [
    `Replant: plugin ${p.id}`,
    '',
    carriedLine(p),
    '',
    ...p.notes.map(n => `- ${n}`),
    ...(p.counts.guidance
      ? [`- ${p.counts.guidance} guidance file(s) were already carried by the guidance step`]
      : []),
    ...(p.barrels?.length ? [`- barrels: ${p.barrels.join(', ')}`] : []),
    ...(p.ran ? [`- ${p.ran}`] : []),
    ...(p.items.length ? ['', 'Left as items:', ...p.items.map(i => `- ${i.id}: ${i.title}`)] : []),
    '',
    `${TRAILER.release}: ${state.release.version}`,
    `${TRAILER.releaseCommit}: ${state.release.commit}`,
    `${TRAILER.from}: ${state.copy.pin}`,
    `${TRAILER.base}: ${state.copy.base}`,
    `${TRAILER.main}: ${state.copy.main}`,
    `${TRAILER.phase}: plugins/${p.id}`,
    `${TRAILER.item}: ${p.itemId}`,
    ...covers.map(id => `${TRAILER.item}: ${id}`),
    '',
  ]
  return lines.join('\n')
}

/** The state items of a plugin's leftovers; a diff written beside the state for each edit. */
function stateItems(state, wt, p) {
  const dir = stateDirOf(wt, state.release.version)
  return p.items.map(i => {
    const source = { plugin: p.id, description: i.title, ...(i.detail ? { detail: i.detail } : {}) }
    if (i.patch) {
      const rel = path.posix.join('plugins', p.id, `${i.paths[0].replaceAll('/', '__')}.diff`)
      mkdirSync(path.join(dir, 'plugins', p.id), { recursive: true })
      writeFileSync(path.join(dir, rel), i.patch)
      source.diff = path.posix.join('.upgrade', `replant-${state.release.version}`, rel)
    }
    return {
      id: i.id,
      kind: i.kind,
      paths: i.paths,
      source,
      ...(i.state ? { state: i.state } : {}),
      ...(i.reason ? { reason: i.reason } : {}),
    }
  })
}

/** 1.0's plugin command in the worktree, as a person runs it: `{ ran, code?, out?, why? }`. */
function runPluginCommand(wt, args) {
  const bin = path.join(wt, 'packages/kit-tools/bin/plugin.mjs')
  if (!existsSync(bin)) return { ran: false, why: 'the worktree has no plugin command' }
  const r = spawnSync(process.execPath, [bin, ...args], {
    cwd: wt,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    env: { ...otherTreeEnv(), FORCE_COLOR: '0' },
  })
  return {
    ran: true,
    code: r.status,
    stdout: r.stdout ?? '',
    out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
  }
}

const lastLines = text => text.trim().split('\n').slice(-3).join(' ').slice(0, 500) || '(no output)'

/** `plugin convert <id> --apply` on the tree just written: the items it leaves, into `p`. */
function convertTree(wt, p) {
  const command = `pnpm plugin convert ${p.id} --apply`
  const r = runPluginCommand(wt, ['convert', p.id, '--apply', '--allow-dirty', '--json'])
  if (!r.ran || (r.code !== 0 && r.code !== 3)) {
    p.items.push({
      id: itemId('plugin-convert', p.id),
      kind: 'plugin-convert',
      paths: [],
      title: `${p.id} is carried as a tree, not yet a package: \`${command}\` ${r.ran ? `refused (exit ${r.code}: ${lastLines(r.out)})` : `did not run (${r.why})`}; run it in the worktree, settle what it leaves, then close`,
      detail: { command },
    })
    p.ran = `${command}: ${r.ran ? `exit ${r.code}` : 'not run'}`
    return
  }
  let plan = null
  try {
    plan = JSON.parse(r.stdout)
  } catch {}
  for (const l of plan?.left ?? []) {
    const at = l.to ?? l.file ?? ''
    p.items.push({
      id: itemId('plugin-convert-left', `${p.id}\0${l.file ?? ''}\0${l.line ?? ''}\0${l.kind}`),
      kind: 'plugin-convert-left',
      paths: at ? [at] : [],
      title: `${at}${l.line ? `:${l.line}` : ''}: \`plugin convert\` left ${l.kind}${l.specifier ? ` ('${l.specifier}')` : ''}${l.detail ? `: ${l.detail}` : ''}`,
      detail: { left: l },
    })
  }
  // The import rewrite's items name the tree's paths, which convert moved: one convert repeats
  // is the same fix (its item stays, at the package path); the rest follow their file.
  const settled = settleRewriteItems(p.items, plan?.placed ?? [], plan?.left ?? [])
  // One import left the same way in many files is one fix: one item listing its sites.
  p.items = groupConvertLeft(settled.items, p.id)
  p.dropped = settled.dropped
  p.placed = plan?.placed ?? []
  p.converted = plan?.dir ?? `packages/plugin-${p.id}`
  p.ran = `${command}: ${p.converted}${plan?.left?.length ? `, ${plan.left.length} item(s) left` : ''}`
}

/** `plugin add <clone>@<tag> --apply` of a published package release, into `p`. */
function addPackage(wt, p) {
  const r = p.release
  const args = ['add', `${r.dir}@${r.tag}`, ...(r.subdir ? ['--subdir', r.subdir] : []), '--apply']
  const command = `pnpm plugin ${args.join(' ')}`
  const dry = runPluginCommand(wt, [
    ...args.filter(a => a !== '--apply'),
    '--allow-dirty',
    '--json',
  ])
  const cleared = dry.ran ? carriedScaffoldPaths(dry.stdout, p.copyPaths ?? new Set()) : []
  if (cleared.length) {
    gitOut(wt, ['rm', '-q', '--', ...cleared])
    p.notes.push(
      `the copy's ${cleared.join(', ')} removed before the add, which lays the release's there: the copy's edit to each is its item`
    )
  }
  const run = runPluginCommand(wt, [...args, '--allow-dirty'])
  // 8: written, but `plugin check` fails it: the checks after the commits make those items.
  if (!run.ran || (run.code !== 0 && run.code !== 8)) {
    p.items.push({
      id: itemId('plugin-add', p.id),
      kind: 'plugin-add',
      paths: [],
      title: `${p.id} ${r.version} is not installed: \`${command}\` ${run.ran ? `refused (exit ${run.code}: ${lastLines(run.out)})` : `did not run (${run.why})`}; run it in the worktree (then \`pnpm install\`), then close`,
      detail: { command },
    })
    p.ran = `${command}: ${run.ran ? `exit ${run.code}` : 'not run'}`
    return
  }
  p.ran = `${command}: installed${run.code === 8 ? ' (plugin check fails it: see the checks)' : ''}`
  // The guidance step wrote the copy's docs for this plugin before the add: a published plugin's
  // docs are its repository's, so they go (the plan's note says so).
  const docs = gitOut(wt, ['ls-files', '-z', '--', `docs/plugins/${p.id}/`])
    .split('\0')
    .filter(Boolean)
  if (docs.length) gitOut(wt, ['rm', '-q', '--', ...docs])
  rmSync(path.join(wt, 'docs/plugins', p.id), { recursive: true, force: true })
}

function applyPlugin(state, wt, p, covers) {
  mergeItems(state, [
    { id: p.itemId, kind: 'plugin', paths: [], source: { plugin: p.id, origin: p.origin } },
  ])
  const item = state.items.find(i => i.id === p.itemId)
  item.state = 'doing'
  mergeItems(state, stateItems(state, wt, p))
  writeState(state)
  if (p.mode === 'convert') {
    const paths = writePlugin(wt, p)
    if (paths.length) {
      gitOut(wt, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
        input: `${paths.join('\0')}\0`,
        env: { GIT_LITERAL_PATHSPECS: '1' },
      })
    }
    convertTree(wt, p)
    // The open items naming a file convert moved (the tree's CLAUDE.md, folded into the package's
    // README.md) name it where it is now.
    repointConverted(state.items, p.id, p.placed ?? [])
    // The rewrite items convert repeated were merged before it ran: they go.
    if (p.dropped?.length) {
      const gone = new Set(p.dropped)
      state.items = state.items.filter(i => !gone.has(i.id) || i.state === 'done')
    }
  } else if (p.mode === 'package') addPackage(wt, p)
  // What the command wrote and removed (`.upgrade/` is ignored, so never added).
  if (p.mode !== 'kit') gitOut(wt, ['add', '-A'])
  mergeItems(state, stateItems(state, wt, p))
  // A plugin an earlier run could not carry is settled by this commit.
  const unresolved = state.items.find(
    i => i.id === itemId('plugin-unresolved', p.id) && i.state !== 'done'
  )
  const closes = [...covers, ...(unresolved ? [unresolved.id] : [])]
  gitOut(wt, ['commit', '--no-verify', '-q', '--allow-empty', '-F', '-'], {
    input: message(state, p, closes),
  })
  const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
  if (process.env.REPLANT_KILL_AFTER === `plugins:${p.id}`) process.kill(process.pid, 'SIGKILL')
  Object.assign(item, {
    state: 'done',
    commit: sha,
    source: {
      plugin: p.id,
      origin: p.origin,
      carriedAs: p.carriedAs,
      ...(p.release ? { release: { version: p.release.version, tag: p.release.tag } } : {}),
      ...(p.divergence ? { divergence: p.divergence } : {}),
      ...(p.ran ? { ran: p.ran } : {}),
      counts: p.counts,
    },
  })
  if (unresolved) Object.assign(unresolved, { state: 'done', commit: sha })
  mergeItems(
    state,
    covers.map(id => ({ id, kind: 'plugin-barrel', paths: [], source: { plugin: p.id } }))
  )
  for (const id of covers)
    Object.assign(
      state.items.find(i => i.id === id),
      { state: 'done', commit: sha }
    )
  state.head = sha
  writeState(state)
  return sha
}

/** `plugin check --json` on the worktree: `{ ran, report?, why? }`. */
function runCheck(wt) {
  const bin = path.join(wt, 'packages/kit-tools/bin/plugin.mjs')
  if (!existsSync(bin)) return { ran: false, why: 'the worktree has no plugin command' }
  if (!existsSync(path.join(wt, 'node_modules')))
    return { ran: false, why: 'the worktree is not installed' }
  const r = spawnSync(process.execPath, [bin, 'check', '--json'], {
    cwd: wt,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  })
  try {
    return { ran: true, report: JSON.parse(r.stdout) }
  } catch {
    return {
      ran: false,
      why: `plugin check printed no report (exit ${r.status}): ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ')}`,
    }
  }
}

/** A plugin package's own typecheck, its output (empty when it passes or cannot run). */
function runPackageTypecheck(wt, id) {
  const r = spawnSync('pnpm', ['--dir', `packages/plugin-${id}`, 'run', '--silent', 'typecheck'], {
    cwd: wt,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    timeout: 600_000,
  })
  return `${r.stdout ?? ''}\n${r.stderr ?? ''}`
}

/**
 * A `db:generate` probe: the migration 1.0's generator would write now, read and thrown away
 * (`{ ran, sql?, why? }`). The worktree is left as it was: the folder's tracked files restored, the
 * new ones removed.
 */
function runProbe(wt) {
  const script = path.join(wt, 'packages/kit-tools/bin/db-generate.ts')
  const tsx = path.join(wt, 'apps/web/node_modules/.bin/tsx')
  if (!existsSync(script) || !existsSync(tsx))
    return { ran: false, why: 'the worktree is not installed (no generator to run)' }
  if (git(wt, ['status', '--porcelain', '--', 'apps/web/migrations']).out.trim())
    return { ran: false, why: 'apps/web/migrations has uncommitted changes' }
  const r = spawnSync(
    tsx,
    ['../../packages/kit-tools/bin/db-generate.ts', '--name', 'replant-plugins-probe'],
    {
      cwd: path.join(wt, 'apps/web'),
      encoding: 'utf8',
      // A database that is not local: the generator's scratch check is skipped (it would need one).
      env: {
        ...process.env,
        DATABASE_URL: 'postgres://replant:probe@probe.invalid/probe',
        PATH: [
          path.join(wt, 'apps/web/node_modules/.bin'),
          path.join(wt, 'node_modules/.bin'),
          process.env.PATH,
        ].join(path.delimiter),
      },
      maxBuffer: 1 << 26,
    }
  )
  const added = git(wt, [
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    'apps/web/migrations',
  ])
    .out.split('\n')
    .filter(l => l.startsWith('?? ') && l.endsWith('.sql'))
    .map(l => l.slice(3))
  const sql = added.map(p => readFileSync(path.join(wt, p), 'utf8')).join('\n')
  gitOut(wt, ['checkout', '--', 'apps/web/migrations'])
  gitOut(wt, ['clean', '-fdq', '--', 'apps/web/migrations'])
  if (r.status !== 0)
    return {
      ran: false,
      why: `db:generate failed (exit ${r.status}): ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ')}`,
    }
  return { ran: true, sql, output: (r.stdout || '').trim() }
}

/**
 * The files of `dir` a Biome run's output names (a diagnostic's header: `<file>:<line>:<col> <rule>`
 * or `<file> format`), sorted and once each.
 */
export function biomeReportedFiles(out, dir) {
  const prefix = `${dir.replace(/\/$/, '')}/`
  const files = new Set()
  for (const line of out.split('\n')) {
    if (!line.startsWith(prefix)) continue
    const file = /^[^\s:]+/.exec(line)?.[0]
    if (file && file.length > prefix.length) files.add(file)
  }
  return [...files].sort()
}

/**
 * Biome over each converted plugin package (the app's own code, which the gate lints): `{ ran,
 * failing: Map<id, output>, why? }`. A lint finding the conversion carried (an unused
 * suppression) is the plugins step's to report, not the first `done` or `finish` that runs Biome.
 * Run with the gate's flags (`gateBiomeArgs`): a warning fails here as it fails the gate's lint.
 */
function runLint(wt, plan) {
  const bin = path.join(wt, 'node_modules', '.bin', 'biome')
  if (!existsSync(bin)) return { ran: false, why: 'the worktree has no Biome', failing: new Map() }
  const failing = new Map()
  for (const p of plan.plugins) {
    if (p.mode !== 'convert' || p.unresolved) continue
    const dir = `packages/plugin-${p.id}`
    if (!existsSync(path.join(wt, dir))) continue
    // Every diagnostic (Biome prints 20 by default): the item's paths are the files it names.
    const args = gateBiomeArgs(wt, [dir])
    args.splice(args.length - 1, 0, '--max-diagnostics=none')
    const r = spawnSync(bin, args, { cwd: wt, encoding: 'utf8', maxBuffer: 1 << 26 })
    if (r.status !== 0) {
      const full = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()
      const out = full.split('\n').slice(-30).join('\n')
      failing.set(p.id, { out: out || `exit ${r.status}`, files: biomeReportedFiles(full, dir) })
    }
  }
  return { ran: true, failing }
}

/** The checks after the commits: items, and the report beside the state. */
/**
 * A `plugin-check` item for `id`'s typecheck errors (`byFile`, already routed to it): the files no
 * other open item holds are its paths, the rest attached to the items that hold them.
 * `{ item, attached }`, `item` null when every file is another item's.
 */
export function typecheckCheckItem(id, byFile, openItems, { cause, key = 'typecheck' }) {
  const split = splitTypecheck(
    byFile,
    openItems.filter(i => i.kind !== 'plugin-check')
  )
  if (split.paths.length === 0) return { item: null, attached: split.attached }
  const others = [...split.attached.keys()]
  return {
    attached: split.attached,
    item: {
      id: itemId('plugin-check', `${id}\0${key}\0${split.paths.join('\0')}`),
      kind: 'plugin-check',
      paths: split.paths,
      source: {
        plugin: id,
        description: `plugin check fails: packages/plugin-${id} does not typecheck (${cause}): ${split.paths.length} file(s) here (${split.paths.join(', ')})${others.length ? `; the errors in ${others.length} other item(s)' files are theirs (${others.join(', ')})` : ''}. A fix that touches another file names it in the decision's "files"`,
        typecheck: split.errors,
      },
    },
  }
}

/** The app's plugin packages that depend on `id`'s package (by its `package.json` name). */
export function dependentPlugins(wt, id) {
  const nameOf = dir => {
    try {
      return JSON.parse(readFileSync(path.join(wt, 'packages', dir, 'package.json'), 'utf8'))
    } catch {
      return null
    }
  }
  const target = nameOf(`plugin-${id}`)?.name
  if (!target) return []
  const dirs = existsSync(path.join(wt, 'packages'))
    ? readdirSync(path.join(wt, 'packages')).filter(d => d.startsWith('plugin-'))
    : []
  return dirs
    .map(d => [d.slice('plugin-'.length), nameOf(d)])
    .filter(
      ([other, pkg]) =>
        other !== id &&
        pkg &&
        ['dependencies', 'devDependencies', 'peerDependencies'].some(k => pkg[k]?.[target])
    )
    .map(([other]) => other)
    .sort()
}

/**
 * After a change to plugin packages closes (`done`), the packages that import them typecheck
 * again: an importer's own error appears only once the dependency's is fixed (its signature
 * changed), and the item that held the dependency's error is closed. Each error in a file no open
 * item holds opens a `plugin-check` item of the importer; the rest are printed on the items that
 * hold them. Returns the ids of the items it opened. `typecheck` is the package's own typecheck
 * (`runPackageTypecheck`; a test gives its own).
 */
export function rederiveDependents(state, wt, changed, { typecheck = runPackageTypecheck } = {}) {
  const touched = new Set()
  for (const p of changed) {
    const m = /^packages\/plugin-([a-z0-9-]+)\//.exec(p)
    if (m) touched.add(m[1])
  }
  const dependents = new Set([...touched].flatMap(id => dependentPlugins(wt, id)))
  const after = `after a change to ${[...touched].map(t => `packages/plugin-${t}`).join(', ')}`
  const opened = []
  const open = () => state.items.filter(i => i.state === 'todo' || i.state === 'doing')
  const place = (id, byFile, cause) => {
    const made = typecheckCheckItem(id, byFile, open(), { cause, key: 'after' })
    for (const [owner, files] of made.attached) {
      const it = state.items.find(i => i.id === owner)
      if (it) it.source = { ...it.source, typecheck: Object.fromEntries(files) }
    }
    if (made.item) opened.push(...mergeItems(state, [made.item]))
  }
  // The errors in another plugin package's files (an importer's tsc reaches into a dependency's
  // sources, the closed one's among them) are that package's, as `afterChecks` routes them.
  const routed = new Map()
  for (const dep of [...dependents].sort()) {
    const byFile = typecheckErrorsByFile(typecheck(wt, dep), `packages/plugin-${dep}`)
    const { own, others } = routeTypecheck(byFile, dep)
    for (const [other, files] of others) {
      if (!routed.has(other)) routed.set(other, { files: new Map(), via: new Set() })
      for (const [f, lines] of files) routed.get(other).files.set(f, lines)
      routed.get(other).via.add(`packages/plugin-${dep}`)
    }
    if (own.size > 0) place(dep, own, `again, ${after}`)
  }
  for (const [other, { files, via }] of [...routed].sort(([a], [b]) => a.localeCompare(b))) {
    place(
      other,
      files,
      `the typecheck of ${[...via].join(', ')}, which imports it, reaches into its sources, ${after}`
    )
  }
  return opened
}

function afterChecks(state, wt, plan) {
  const ids = plan.plugins.map(p => p.id)
  const check = runCheck(wt)
  const probe = runProbe(wt)
  const lint = runLint(wt, plan)
  const items = []
  for (const [id, { out, files }] of lint.failing) {
    items.push({
      id: itemId('plugin-lint', id),
      kind: 'plugin-lint',
      // The files Biome named; the package folder only when it named none (its folder then claims
      // no file that no decision names: `assignFiles`).
      paths: files.length ? files : [`packages/plugin-${id}/`],
      source: {
        plugin: id,
        description: `Biome finds problems in the converted package packages/plugin-${id}/ (\`pnpm exec biome check --write packages/plugin-${id}\` applies the safe fixes; the gate's lint fails on a warning too)`,
        detail: out,
      },
    })
  }
  const byPlugin = check.ran ? checkByPlugin(check.report, ids) : null
  // A typecheck failure names its files: the package's own typecheck again, for every error.
  const typecheckFailures = new Map(
    (check.ran ? (check.report.failures ?? []) : [])
      .filter(f => /^[^:]+:typecheck$/.test(String(f.id ?? '')))
      .map(f => [f.message ?? String(f), String(f.id).split(':')[0]])
  )
  const attachedErrors = new Map()
  /** Another plugin package's errors, found by an importer's typecheck: plugin id → file → errors. */
  const routedErrors = new Map()
  if (byPlugin) {
    for (const [id, f] of byPlugin) {
      for (const failure of f.failures) {
        const base = {
          id: itemId('plugin-check', `${id}\0${failure}`),
          kind: 'plugin-check',
          paths: id ? [`packages/plugin-${id}/`] : [],
          source: {
            plugin: id || null,
            description: `plugin check fails: ${failure.split('\n')[0]}`,
            detail: failure,
          },
        }
        // The errors in another plugin package's files (this package's tsc reaches into a
        // dependency's sources) are that package's: routed to it, never opened here.
        const routed =
          id && typecheckFailures.get(failure) === id
            ? routeTypecheck(
                typecheckErrorsByFile(runPackageTypecheck(wt, id), `packages/plugin-${id}`),
                id
              )
            : null
        for (const [other, files] of routed?.others ?? []) {
          if (!routedErrors.has(other)) routedErrors.set(other, new Map())
          for (const [f, lines] of files) routedErrors.get(other).set(f, lines)
        }
        const split = routed
          ? splitTypecheck(
              routed.own,
              [...state.items, ...items].filter(i => i.kind !== 'plugin-check')
            )
          : null
        // Every error was another package's: that package's item settles it, none here.
        if (split && routed.own.size === 0 && routed.others.size > 0) continue
        if (!split || (split.paths.length === 0 && split.attached.size === 0)) {
          items.push(base)
          continue
        }
        for (const [owner, files] of split.attached) attachedErrors.set(owner, files)
        // Every error in a file another item holds: that item settles it, no item here.
        if (split.paths.length === 0) continue
        const others = [...split.attached.keys()]
        items.push({
          ...base,
          paths: split.paths,
          source: {
            ...base.source,
            description: `plugin check fails: packages/plugin-${id} does not typecheck: ${split.paths.length} file(s) here (${split.paths.join(', ')})${others.length ? `; the errors in ${others.length} other item(s)' files are theirs (${others.join(', ')})` : ''}. A fix that touches another file names it in the decision's "files"`,
            typecheck: split.errors,
          },
        })
      }
    }
  }
  // The routed errors open (or join) the owning package's own item.
  for (const [other, files] of routedErrors) {
    const held = new Set(
      items
        .filter(i => i.kind === 'plugin-check' && i.source?.plugin === other)
        .flatMap(i => i.paths ?? [])
    )
    const rest = new Map([...files].filter(([f]) => !held.has(f)))
    if (rest.size === 0) continue
    const made = typecheckCheckItem(other, rest, [...state.items, ...items], {
      cause: 'the typecheck of a package that imports it reaches into its sources',
    })
    for (const [owner, f] of made.attached) attachedErrors.set(owner, f)
    if (made.item) items.push(made.item)
  }
  let statements = []
  if (probe.ran) {
    statements = probeStatements(probe.sql, plan.tables)
    // The kit's own tables are the database step's (`db:generate`, then `db-check`): reported,
    // never an item here. A carried plugin's table must need nothing.
    for (const s of statements.filter(s => s.plugin)) {
      items.push({
        id: itemId('plugin-tables', s.text),
        kind: 'plugin-tables',
        paths: ['apps/web/migrations/'],
        source: {
          plugin: s.plugin,
          description: `db:generate wants to change ${s.plugin}'s table${s.destructive ? ` (destructive: ${s.destructive})` : ''}: the carried plugin's schema is not the one its migrations made`,
          detail: s.text,
        },
      })
    }
  }
  // A finding an earlier run recorded that this run no longer reports is settled.
  const now = new Set(items.map(i => i.id))
  for (const i of state.items) {
    const ranFor =
      i.kind === 'plugin-check'
        ? check.ran
        : i.kind === 'plugin-lint'
          ? lint.ran
          : i.kind === 'plugin-tables' && probe.ran
    if (ranFor && i.state === 'todo' && !now.has(i.id)) {
      i.state = 'done'
      i.reason = 'no longer reported by the checks'
    }
  }
  mergeItems(state, items)
  for (const [owner, files] of attachedErrors) {
    const it = state.items.find(i => i.id === owner)
    if (it) it.source = { ...it.source, typecheck: Object.fromEntries(files) }
  }
  for (const p of plan.plugins) {
    const item = state.items.find(i => i.id === p.itemId)
    if (!item) continue
    item.source = {
      ...item.source,
      check: byPlugin
        ? { failures: byPlugin.get(p.id).failures.length, warnings: byPlugin.get(p.id).warnings }
        : { notRun: check.why },
    }
  }
  writeState(state)
  const report = {
    lint: lint.ran ? { failing: [...lint.failing.keys()] } : { notRun: lint.why },
    check: check.ran
      ? {
          ok: check.report.ok,
          byPlugin: Object.fromEntries(byPlugin),
          notes: check.report.notes ?? [],
        }
      : { notRun: check.why },
    probe: probe.ran
      ? {
          statements: statements.length,
          plugin: statements.filter(s => s.plugin),
          kit: statements
            .filter(s => !s.plugin)
            .map(s => ({ text: s.text.split('\n')[0], destructive: s.destructive })),
        }
      : { notRun: probe.why },
  }
  const file = path.join(stateDirOf(wt, state.release.version), REPORT)
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`)
  return { report, items }
}

function planLines(plan) {
  const lines = []
  for (const p of plan.plugins) {
    const what = p.done
      ? 'carried'
      : p.mode === 'kit'
        ? "1.x's package"
        : p.unresolved
          ? 'NOT carried (an item says why)'
          : p.mode === 'package'
            ? `the published package ${p.release.version}, by \`plugin add\``
            : `the app's own: ${p.counts.written} file(s) to write, ${p.counts.guidance} carried by guidance, ${p.counts.same} already there, then \`plugin convert\``
    lines.push(`• ${p.id} (${p.origin}): ${what}`)
    for (const n of p.notes) lines.push(`    ${n}`)
    for (const i of p.items) lines.push(`    item: ${i.title}`)
  }
  for (const i of plan.copyItems) lines.push(`• item: ${i.title}`)
  return lines
}

function jsonPlan(plan) {
  return {
    plugins: plan.plugins.map(p => ({
      id: p.id,
      origin: p.origin,
      mode: p.mode,
      carriedAs: p.carriedAs,
      done: p.done,
      itemId: p.itemId,
      release: p.release ? { version: p.release.version, tag: p.release.tag } : null,
      unresolved: p.unresolved,
      divergence: p.divergence,
      counts: p.counts,
      writes: p.writes.map(w => w.path),
      notes: p.notes,
      items: p.items.map(i => ({ id: i.id, kind: i.kind, title: i.title, paths: i.paths })),
    })),
    items: plan.copyItems.map(i => ({ id: i.id, kind: i.kind, title: i.title, paths: i.paths })),
    covers: plan.covers,
  }
}

/**
 * Whether the worktree is installed with every dependency the carried plugins declare: `{ ok,
 * missing }`, each carried plugin package's own included. The checks need it (the egress check,
 * the typecheck and the generator import the plugins' code).
 */
function installState(wt, plan) {
  if (!existsSync(path.join(wt, 'node_modules')))
    return { ok: false, missing: ['the worktree has no node_modules'] }
  // A plugin package just added or converted is a new workspace package: until `pnpm install`
  // links its dependencies (the kit's packages among them), `plugin check`'s typecheck reports
  // every import of it as TS2307.
  const missing = packageInstallGaps(
    wt,
    plan.plugins.filter(p => p.mode !== 'kit' && !p.unresolved).map(p => p.id)
  )
  for (const p of plan.plugins) {
    if (p.mode !== 'convert') continue
    for (const [dir, deps] of Object.entries(p.manifest?.dependencies ?? {})) {
      for (const dep of Object.keys(deps)) {
        if (!existsSync(path.join(wt, dir, 'node_modules', dep, 'package.json')))
          missing.push(`${dep} (${dir})`)
      }
    }
  }
  return { ok: missing.length === 0, missing }
}

/** The item the plugins step opens while the carried packages are not installed. */
export const INSTALL_ITEM = 'plugins:install'

/** The checks after the commits, when the worktree is installed; what they found, said. */
function checksAndSay(state, wt, plan, options, io) {
  const installed = installState(wt, plan)
  if (!installed.ok) {
    const check = `node ${path.join(WORKBENCH, 'scripts/replant.mjs')} plugins ${wt} --check`
    // The install is an item (#375): the loop serves it with the carry leftovers, and its close
    // commits the lock, so the step is never made by hand outside the record.
    mergeItems(state, [
      {
        id: INSTALL_ITEM,
        kind: 'carry-leftover',
        paths: ['pnpm-lock.yaml'],
        source: {
          description: `The carried plugin packages are not installed (${installed.missing.slice(0, 5).join(', ')}${installed.missing.length > 5 ? ', …' : ''}): run \`pnpm install\` in the worktree, close this item (it commits pnpm-lock.yaml; --nothing when the lock did not change), then run \`${check}\`, whose failures become plugin-* items.`,
        },
      },
    ])
    writeState(state)
    if (!options.json)
      io.log(
        '',
        `The checks did not run: the worktree is not installed with the plugins' dependencies (${installed.missing.slice(0, 5).join(', ')}${installed.missing.length > 5 ? ', …' : ''}).`,
        `Run \`pnpm install\` in it, close the item ${INSTALL_ITEM} (it commits pnpm-lock.yaml), then \`${check}\`.`
      )
    return null
  }
  const after = afterChecks(state, wt, plan)
  if (!options.json) {
    const c = after.report.check
    const pr = after.report.probe
    io.log(
      '',
      c.notRun
        ? `plugin check: not run (${c.notRun})`
        : `plugin check: ${c.ok ? 'passes' : 'FAILS'}; warnings ${Object.entries(c.byPlugin)
            .filter(([id]) => id)
            .map(([id, f]) => `${id} ${f.warnings.length}`)
            .join(', ')}`,
      pr.notRun
        ? `db:generate probe: not run (${pr.notRun})`
        : `db:generate probe: ${pr.statements} statement(s): ${pr.plugin.length} on a carried plugin's table; ${pr.kit.length} on the kit's own (${pr.kit.filter(k => k.destructive).length} destructive), the database step's`,
      after.report.lint.notRun
        ? `biome over the converted packages: not run (${after.report.lint.notRun})`
        : `biome over the converted packages: ${after.report.lint.failing.length ? `FAILS in ${after.report.lint.failing.join(', ')}` : 'passes'}`,
      `${after.items.length} item(s) from the checks; the report: ${path.join(stateDirOf(wt, state.release.version), REPORT)}`
    )
  }
  return after
}

/** Run the command: `{ exitCode, plan? }`. */
export async function plugins(options, io = consoleIo()) {
  const loaded = loadWorktreeState(options.worktree)
  if (loaded.problem) {
    io.warn(`✖ ${loaded.problem}`)
    return { exitCode: EXIT.refused }
  }
  const { state, wt } = loaded
  if (state.phases.some(p => p.state !== 'done') || !state.copy.base) {
    io.warn('✖ the plant is not finished: run plant (and carry, rewrite) first')
    return { exitCode: EXIT.refused }
  }
  const dirty = git(wt, ['status', '--porcelain']).out.trim() !== ''
  const doing = state.items.find(i => i.kind === 'plugin' && i.state === 'doing')
  if (options.apply && dirty && !doing) {
    io.warn(
      `✖ ${wt} has uncommitted changes${doing ? ' (a plugin stopped part way: `--apply` resets it and carries it again)' : ': commit or remove them first'}`
    )
    return { exitCode: EXIT.refused }
  }
  if (options.apply && dirty && doing) {
    gitOut(wt, ['reset', '-q', '--hard', 'HEAD'])
    gitOut(wt, ['clean', '-fdq', '-e', '.upgrade'])
    io.log(
      `${doing.source?.plugin ?? doing.id} stopped part way: carried again from the last commit`
    )
  }
  if (doing) doing.state = 'todo'
  let plan
  try {
    plan = await planPlugins(state, wt, { sources: options.sources, own: options.own ?? [] })
  } catch (err) {
    io.warn(`✖ ${err.message}`, 'Nothing was written.')
    return { exitCode: EXIT.refused }
  }
  const pending = plan.plugins.filter(p => !p.done && !p.unresolved)
  const unresolved = plan.plugins.filter(p => !p.done && p.unresolved)
  if (options.json) io.log(JSON.stringify(jsonPlan(plan), null, 2))
  else
    io.log(
      `Plugins of ${state.copy.app.display} (from ${state.copy.pin} to ${state.release.version}):`,
      '',
      ...planLines(plan)
    )
  if (!options.apply) {
    if (!options.json && !options.check)
      io.log(
        '',
        pending.length
          ? 'Nothing was written. `--apply` carries them.'
          : unresolved.length
            ? 'Nothing to carry until the items above are settled.'
            : 'Every plugin is carried.'
      )
    if (options.check) checksAndSay(state, wt, plan, options, io)
    return { exitCode: EXIT.ok, plan }
  }
  mergeItems(
    state,
    plan.copyItems.map(({ title, ...i }) => ({ ...i, source: { description: title } }))
  )
  for (const p of unresolved) mergeItems(state, stateItems(state, wt, p))
  writeState(state)
  if (unresolved.length && !options.json)
    io.log(
      '',
      `Not carried: ${unresolved.map(p => p.id).join(', ')} (each an item: give its clone with a package release for ${state.release.version}, or --own <id>, then --apply again)`
    )
  if (!pending.length) {
    if (!options.json)
      io.log(
        '',
        unresolved.length ? 'Nothing else to write.' : 'Every plugin is carried: nothing to write.'
      )
    if (options.check) checksAndSay(state, wt, plan, options, io)
    return { exitCode: EXIT.ok, plan }
  }
  if (!options.json) io.log('')
  pending.forEach((p, n) => {
    const sha = applyPlugin(state, wt, p, n === pending.length - 1 ? plan.covers : [])
    if (!options.json)
      io.log(
        `✔ ${p.id}: ${sha.slice(0, 12)}, carried as ${p.carriedAs}${p.ran ? ` (${p.ran})` : ''}; ${p.items.length} item(s)`
      )
  })
  checksAndSay(state, wt, plan, options, io)
  return { exitCode: EXIT.ok, plan }
}

export async function main(argv, io = consoleIo()) {
  const parsed = parsePluginArgs(argv)
  if (parsed.error) {
    io.warn(`replant plugins: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant plugins: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  return (
    await plugins(
      {
        worktree: realish(parsed.positional[0]),
        apply: parsed.apply,
        check: parsed.check,
        json: parsed.json,
        sources: parsed.sources,
        own: parsed.own,
      },
      io
    )
  ).exitCode
}
