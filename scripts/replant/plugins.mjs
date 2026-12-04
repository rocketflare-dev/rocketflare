/**
 * `node scripts/replant.mjs plugins <replant worktree> [--apply] [--json] [--plugin-source <dir>]…`:
 * the copy's installed plugins onto the 1.0 tree, one commit per plugin.
 *
 * Every plugin the copy's committed `.rocketflare.json` records, by where it came from (the rule is
 * `pluginOrigin` in `classify.mjs`, which the inventory reads too):
 *
 * - **the kit's reference plugin** (`example-feature`) is a package in 1.0, put there (or removed
 *   with the copy's removal) by the plant. Each file of it the copy edited is an item naming the
 *   file's 1.0 home; nothing is written.
 * - **a published plugin** is carried in its tree shape, every file at the copy's bytes from the
 *   branch point with the names 0.x's rename gave the app given back by rule (the rewriter's
 *   reversal: `@<slug>/shared`, the theme names, the other fixed names), its barrel lines written
 *   with the plugin command's own `addBarrelLine`, and its surface record carried. Its toml
 *   bindings and dependencies were carried by `carry` (checked here: one missing is an item). With
 *   `--plugin-source` naming a clone of its repository, the files the copy edited (found by the
 *   inventory, comparing with the release at the recorded commit) stay as edited, each an item with
 *   its diff under `.upgrade/replant-<v>/plugins/<id>/`; without one its edits are "not compared",
 *   one item. A release of it since then that is a plugin PACKAGE is an item naming the command
 *   that moves it (`pnpm plugin upgrade <id> --to <version>`), run once the replant is merged.
 * - **the app's own plugin** is carried whole, its code through the import rewrite (the rewriter's
 *   own pass, `planRewrite({ plugins })`), its surface recorded `appOwned: true`.
 *
 * A file the guidance step already carried is left as it is. After the commits, two checks of the
 * worktree as it stands, each run only when the worktree has what it needs (an install):
 * `plugin check --json` (a failure is an item, warnings are recorded per plugin) and a
 * `db:generate` probe, its output thrown away (a statement on a plugin's table, or a destructive
 * one, is an item: the carried plugins' tables must need nothing).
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
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addBarrelLine } from '../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { containedPath } from '../../packages/kit-tools/src/repository/repo-paths.mjs'
import {
  applyReplacements,
  deriveNames,
  KIT,
} from '../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import { biomeFormatter } from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { itemId, pluginOf, repoKey } from './classify.mjs'
import { consoleIo, EXIT, git, gitOut, realish, TRAILER, WORKBENCH } from './common.mjs'
import { lsTree, readBlobs, tryGit } from './git-read.mjs'
import { kitLayoutHome, takeInventory } from './inventory.mjs'
import { loadMaps } from './maps.mjs'
import { loadPinRename } from './normalise.mjs'
import {
  BARREL_FIRST,
  barrelEdits,
  checkByPlugin,
  FORMATTED_FILE,
  packageMajor,
  pluginFileBytes,
  pluginItemId,
  pluginSourceMap,
  probeStatements,
  surfaceRecord,
  unrecordedPluginDirs,
  withBarrelFirst,
} from './plugins-lib.mjs'
import { openRelease } from './release.mjs'
import { planRewrite } from './rewrite.mjs'
import { reversalFor } from './rewrite-lib.mjs'
import { mergeItems, stateDirOf, writeState } from './state.mjs'
import { loadWorktreeState } from './status.mjs'

export const USAGE = `usage: node scripts/replant.mjs plugins <worktree> [--apply] [--check] [--json] [--plugin-source <dir>]...

The copy's installed plugins onto the 1.0 tree, one commit each: a published plugin carried in its
tree shape at the copy's bytes (the kit's names given back), the app's own through the import
rewrite, the kit's reference plugin left to 1.0's package (the copy's edits to it as items).

  --apply                write and commit (without: the plan, and nothing written)
  --plugin-source <dir>  a clone of a plugin's repository (repeatable): the copy's edits to that
                         plugin are found by comparing with the release it installed
  --check                the checks alone, on the worktree as it stands (after \`pnpm install\`)
  --json                 the plan as JSON

After the commits: \`plugin check\` and a \`db:generate\` probe (its output thrown away), when the
worktree is installed with the plugins' dependencies; otherwise install, then run with --check.`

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
  // 1.0's names for the app (the workbench's rename is 1.0's), as its plugin command derives them.
  const names = deriveNames(state.copy.app.slug, state.copy.app.display, {
    ...(state.copy.app.domain ? { domain: state.copy.app.domain } : {}),
  })
  return { kitDir, layout, inventory, oldTree, oldBytes, manifest, reversal, isBinary, names }
}

/** A release file as 1.0's `plugin add` writes it: text in the app's names, a licence as is. */
function materialise(buf, p, c) {
  if (c.isBinary(buf) || /(^|\/)LICEN[CS]E(\.\w+)?$/i.test(p)) return buf
  return Buffer.from(applyReplacements(buf.toString('utf8'), c.names).text)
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
export async function planPlugins(state, wt, { sources = [] } = {}) {
  const c = await buildContext(state, wt, sources)
  const surfaces = (c.manifest.surfaces ?? []).filter(s => s.kind === 'plugin')
  const summaries = new Map((c.inventory.plugins ?? []).map(p => [p.id, p]))
  const sourceDirs = pluginSourceMap(sources, dir => {
    const r = tryGit(dir, ['remote', 'get-url', 'origin'])
    return r.ok ? r.out.trim() : null
  })
  const done = new Set(state.items.filter(i => i.state === 'done').map(i => i.id))

  // The app's own plugins' code, through the import rewriter, in one pass.
  const appIds = surfaces.filter(s => summaries.get(s.id)?.origin === 'app').map(s => s.id)
  const pendingApp = appIds.filter(id => !done.has(pluginItemId(id)))
  let rewritten = new Map()
  let rewriteItems = []
  let rewriteProblem = null
  if (pendingApp.length) {
    try {
      const r = await planRewrite({
        worktree: wt,
        kitDir: c.kitDir,
        from: state.copy.base,
        to: state.release.commit,
        layout: c.layout,
        plugins: pendingApp,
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
    const summary = summaries.get(s.id)
    const origin = summary?.origin ?? 'external'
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
      itemId: pluginItemId(s.id),
      done: done.has(pluginItemId(s.id)),
      source: s.source ?? null,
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
        release: 0,
        reversed: 0,
        rewritten: 0,
      },
      manifest: anchor,
    }
    plugins.push(entry)
    // Committed already: its commit says what was done; nothing is planned again.
    if (entry.done) continue
    if (origin === 'kit') {
      if (!anchorText)
        entry.notes.push(`the copy removed it; the plant's examples step removed 1.0's package`)
      else
        entry.notes.push(
          `1.0's package (packages/plugin-${s.id}/ and its scaffold), put there by the plant`
        )
      for (const f of files.filter(f => f.plugin.status === 'edited')) {
        entry.items.push({
          id: itemId('plugin-example-edit', f.path),
          kind: 'plugin-example-edit',
          paths: [f.path],
          title: `${f.path}: the copy edited ${s.id}'s file; its 1.0 home is ${f.home?.path ?? 'not known'} (${f.home?.kind ?? '?'})`,
          detail: { home: f.home ?? null, inventory: f.id },
          patch: f.patch ?? null,
        })
      }
      continue
    }
    if (origin === 'app') {
      entry.notes.push(
        "the app's own plugin: carried whole, its code through the import rewrite, recorded appOwned"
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
    } else {
      const edited = files.filter(f => f.plugin.status === 'edited')
      const notCompared = files.filter(f => f.plugin.status === 'not-compared')
      const notUpstream = files.filter(f => f.plugin.status === 'not-upstream')
      for (const f of edited) {
        entry.items.push({
          id: itemId('plugin-edit', f.path),
          kind: 'plugin-edit',
          state: 'deferred',
          reason: `kept in the tree: ${s.id}'s next upgrade carries it (its diff is beside the state)`,
          paths: [f.path],
          title: `${f.path}: the copy's edit to ${s.id} ${s.source?.version ?? ''}, kept`,
          detail: { upstreamPath: f.plugin.upstreamPath ?? null, inventory: f.id },
          patch: f.patch ?? null,
        })
      }
      if (notCompared.length) {
        entry.items.push({
          id: itemId('plugin-not-compared', s.id),
          kind: 'plugin-not-compared',
          paths: [],
          title: `${s.id}: its ${notCompared.length} file(s) were not compared with its release (${notCompared[0].plugin.reason}); run \`plugins\` with --plugin-source <a clone of ${s.source?.repo ?? 'its repository'}> to find the copy's edits before its next upgrade`,
        })
      }
      if (notUpstream.length) {
        entry.notes.push(
          `${notUpstream.length} file(s) the copy added to it (not in its release): carried, kept`
        )
      }
      const dir = sourceDirs.get(repoKey(s.source?.repo))
      if (dir) {
        const tags = gitTry(dir, ['tag', '--list', `${s.id}-v*`])
          .split('\n')
          .filter(Boolean)
        const subdir = (s.source?.subdir ?? '').replace(/^\/|\/$/g, '')
        const at = name => (subdir ? `${subdir}/${name}` : name)
        const has = (tag, name) => tryGit(dir, ['cat-file', '-e', `${tag}:${at(name)}`]).ok
        const major = packageMajor({
          id: s.id,
          installed: s.source?.version ?? null,
          tags,
          shapeAt: tag => ({
            package: has(tag, 'plugin.json') && has(tag, 'package.json'),
            tree: has(tag, 'rocketflare-plugin.json'),
          }),
        })
        if (major) {
          entry.items.push({
            id: itemId('plugin-package-major', s.id),
            kind: 'plugin-package-major',
            state: 'deferred',
            reason: 'after the replant is merged: the upgrade is the plugin command’s',
            paths: [],
            title: `${s.id}: ${major.tag} is a plugin package; once the replant is merged, \`${major.command}\` reports the move (remove the tree, add the package) and the copy's edits to carry`,
            detail: major,
          })
        } else entry.notes.push(`no plugin-package release of it in ${dir}`)
      } else
        entry.notes.push(
          'its repository was not given (--plugin-source): no package release looked for'
        )
    }

    // The files.
    const testOrder = []
    // A published plugin's file the inventory found identical to its release is written as 1.0's
    // `plugin add` writes the release (its clone given): the release's text through 1.0's rename
    // in the app's names, the bytes the next `plugin upgrade` compares the tree with.
    const upstreamDir = origin === 'external' ? sourceDirs.get(repoKey(s.source?.repo)) : null
    const identical = upstreamDir
      ? files.filter(f => f.plugin.status === 'identical' && f.evidence?.kitOid)
      : []
    const released = identical.length
      ? readBlobs(
          upstreamDir,
          identical.map(f => f.evidence.kitOid)
        )
      : new Map()
    for (const f of files) {
      const bytes = c.oldBytes(f.path)
      if (!bytes) continue
      const raw = f.plugin.status === 'identical' ? released.get(f.evidence?.kitOid) : undefined
      const release = raw ? materialise(raw, f.path, c) : undefined
      const out = release
        ? {
            bytes: release,
            changed: Buffer.compare(release, bytes) !== 0,
            reversed: 0,
            release: true,
          }
        : pluginFileBytes({
            path: f.path,
            bytes,
            reversal: c.reversal,
            isBinary: c.isBinary,
            rewritten: origin === 'app' ? (rewritten.get(f.path) ?? null) : null,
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
            title: `${f.path}: 1.0's tree already has a different file here; ${s.id}'s was not written`,
          })
          continue
        }
      }
      const first = withBarrelFirst(
        f.path,
        out.bytes.toString('utf8'),
        `apps/web/src/plugins/${s.id}/tests/`
      )
      if (first !== null) {
        out.bytes = Buffer.from(first)
        out.changed = true
        testOrder.push(f.path)
      }
      if (out.rewrite) entry.counts.rewritten += out.changed ? 1 : 0
      if (out.reversed) entry.counts.reversed += 1
      if (out.release) entry.counts.release += 1
      entry.writes.push({
        path: f.path,
        bytes: out.bytes,
        format: !out.release && !out.rewrite && out.changed && FORMATTED_FILE.test(f.path),
        mode: c.oldTree.get(f.path)?.mode ?? null,
      })
    }
    entry.counts.written = entry.writes.length
    if (testOrder.length) {
      entry.items.push({
        id: itemId('plugin-test-order', s.id),
        kind: 'plugin-test-order',
        state: 'deferred',
        reason:
          "a line the replant added: kept until the plugin's own release (or 1.0's test kit) loads the barrel first",
        paths: testOrder,
        title: `${testOrder.length} of ${s.id}'s test file(s) load the plugin API first (\`${BARREL_FIRST}\`, which imports the server barrel): 1.0's test kit loads the app only when a test asks, and a test entering the plugin first read the barrel half-imported`,
      })
    }

    // Its barrel lines and its record.
    const planned = new Set(entry.writes.map(w => w.path))
    const finalAnchor = entry.writes.find(w => w.path === s.anchor)
    let manifest = anchor
    try {
      if (finalAnchor) manifest = JSON.parse(finalAnchor.bytes.toString('utf8'))
    } catch {}
    entry.manifest = manifest
    entry.surface = surfaceRecord({ ...s }, origin)
    entry.barrelHas = p => planned.has(p) || nowBytes(wt, p) !== null

    // Its wiring the carries were to bring: dependencies and bindings.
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
          id: itemId('plugin-wiring', `${s.id}\0binding\0${name}`),
          kind: 'plugin-wiring',
          paths: lacking,
          title: `${lacking.join(' and ')} lack${lacking.length === 1 ? 's' : ''} ${s.id}'s binding ${name}: carry it from the copy's toml`,
        })
      }
    }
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
      .map(f => f.id),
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
  p.barrels = edits.map(e => (e.missing ? `${e.file} (missing in 1.0)` : e.file))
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

function message(state, p, covers) {
  const lines = [
    `Replant: plugin ${p.id}`,
    '',
    p.origin === 'kit'
      ? `${p.id}, the kit's reference plugin: 1.0's package.`
      : p.origin === 'app'
        ? `${p.id}, the app's own plugin: ${p.counts.written} file(s) carried, ${p.counts.rewritten} rewritten by the import rewrite; recorded appOwned.`
        : `${p.id} ${p.source?.version ?? ''} from ${p.source?.repo ?? '?'}: ${p.counts.written} file(s) carried; ${p.counts.release} as 1.0's plugin add writes its release (unedited), ${p.counts.reversed} from the copy's bytes with the kit's names given back.`,
    '',
    ...p.notes.map(n => `- ${n}`),
    ...(p.counts.guidance
      ? [`- ${p.counts.guidance} guidance file(s) were already carried by the guidance step`]
      : []),
    ...(p.barrels?.length ? [`- barrels: ${p.barrels.join(', ')}`] : []),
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

/** The state items of a plugin's leftovers; a diff written beside the state for each patch. */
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

function applyPlugin(state, wt, p, covers) {
  mergeItems(state, [
    { id: p.itemId, kind: 'plugin', paths: [], source: { plugin: p.id, origin: p.origin } },
  ])
  const item = state.items.find(i => i.id === p.itemId)
  item.state = 'doing'
  mergeItems(state, stateItems(state, wt, p))
  writeState(state)
  const paths = p.origin === 'kit' ? [] : writePlugin(wt, p)
  if (paths.length) {
    gitOut(wt, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      input: `${paths.join('\0')}\0`,
      env: { GIT_LITERAL_PATHSPECS: '1' },
    })
  }
  gitOut(wt, ['commit', '--no-verify', '-q', '--allow-empty', '-F', '-'], {
    input: message(state, p, covers),
  })
  const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
  if (process.env.REPLANT_KILL_AFTER === `plugins:${p.id}`) process.kill(process.pid, 'SIGKILL')
  Object.assign(item, {
    state: 'done',
    commit: sha,
    source: { plugin: p.id, origin: p.origin, counts: p.counts },
  })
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

/** The checks after the commits: items, and the report beside the state. */
function afterChecks(state, wt, plan) {
  const ids = plan.plugins.map(p => p.id)
  const check = runCheck(wt)
  const probe = runProbe(wt)
  const items = []
  const byPlugin = check.ran ? checkByPlugin(check.report, ids) : null
  if (byPlugin) {
    for (const [id, f] of byPlugin) {
      for (const failure of f.failures) {
        items.push({
          id: itemId('plugin-check', `${id}\0${failure}`),
          kind: 'plugin-check',
          paths: id ? [`apps/web/src/plugins/${id}/`] : [],
          source: {
            plugin: id || null,
            description: `plugin check fails: ${failure.split('\n')[0]}`,
            detail: failure,
          },
        })
      }
    }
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
    const ranFor = i.kind === 'plugin-check' ? check.ran : i.kind === 'plugin-tables' && probe.ran
    if (ranFor && i.state === 'todo' && !now.has(i.id)) {
      i.state = 'done'
      i.reason = 'no longer reported by the checks'
    }
  }
  mergeItems(state, items)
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
    lines.push(
      `• ${p.id} (${p.origin})${p.done ? ' — done' : ''}: ${p.origin === 'kit' ? "1.0's package" : `${p.counts.written} file(s) to write, ${p.counts.guidance} carried by guidance, ${p.counts.same} already there`}`
    )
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
      done: p.done,
      itemId: p.itemId,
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
 * missing }`. The checks need it (the egress check and the generator import the plugins' code).
 */
function installState(wt, plan) {
  if (!existsSync(path.join(wt, 'node_modules')))
    return { ok: false, missing: ['the worktree has no node_modules'] }
  const missing = []
  for (const p of plan.plugins) {
    if (p.origin === 'kit') continue
    for (const [dir, deps] of Object.entries(p.manifest?.dependencies ?? {})) {
      for (const dep of Object.keys(deps)) {
        if (!existsSync(path.join(wt, dir, 'node_modules', dep, 'package.json')))
          missing.push(`${dep} (${dir})`)
      }
    }
  }
  return { ok: missing.length === 0, missing }
}

/** The checks after the commits, when the worktree is installed; what they found, said. */
function checksAndSay(state, wt, plan, options, io) {
  const installed = installState(wt, plan)
  if (!installed.ok) {
    if (!options.json)
      io.log(
        '',
        `The checks did not run: the worktree is not installed with the plugins' dependencies (${installed.missing.slice(0, 5).join(', ')}${installed.missing.length > 5 ? ', …' : ''}).`,
        `Run \`pnpm install\` in it, commit pnpm-lock.yaml, then \`node ${path.join(WORKBENCH, 'scripts/replant.mjs')} plugins ${wt} --check\`.`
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
    plan = await planPlugins(state, wt, { sources: options.sources })
  } catch (err) {
    io.warn(`✖ ${err.message}`, 'Nothing was written.')
    return { exitCode: EXIT.refused }
  }
  const pending = plan.plugins.filter(p => !p.done)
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
        pending.length ? 'Nothing was written. `--apply` carries them.' : 'Every plugin is carried.'
      )
    if (options.check) checksAndSay(state, wt, plan, options, io)
    return { exitCode: EXIT.ok, plan }
  }
  mergeItems(
    state,
    plan.copyItems.map(({ title, ...i }) => ({ ...i, source: { description: title } }))
  )
  writeState(state)
  if (!pending.length) {
    if (!options.json) io.log('', 'Every plugin is carried: nothing to write.')
    if (options.check) checksAndSay(state, wt, plan, options, io)
    return { exitCode: EXIT.ok, plan }
  }
  if (!options.json) io.log('')
  pending.forEach((p, n) => {
    const sha = applyPlugin(state, wt, p, n === pending.length - 1 ? plan.covers : [])
    if (!options.json)
      io.log(
        `✔ ${p.id}: ${sha.slice(0, 12)} (${p.counts.written} file(s), ${p.items.length} item(s))`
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
      },
      io
    )
  ).exitCode
}
