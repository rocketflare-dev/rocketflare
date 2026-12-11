/**
 * `node scripts/replant.mjs guidance <replant worktree> [--apply] [--json] [--inventory <file>]`:
 * the copy's own text in the files a coding agent loads, written to its 1.0 home (the rules are
 * `./guidance-lib.mjs`). A plan by default; `--apply` writes the files in the replant worktree,
 * commits them in one commit with a `Replant-Item` trailer for each item it finishes, and records
 * every item in the state. Idempotent: a second run finds every file as it would write it, and
 * writes and commits nothing.
 *
 * What it reads: the inventory's `guidance` files (kit guidance the copy edited), its `rf-*` skill
 * files the copy edited (`regenerated` machinery, whose own text is still the app's), its own
 * guidance files (`own` under `.claude/`, `docs/`, or a CLAUDE.md / AGENTS.md anywhere) and the
 * guidance files of its own and external plugins. Kit guidance the copy never had (`deleted`) and
 * kit guidance it left alone (`identical`) need nothing: the fresh tree brings them; both are
 * counted, never reported as deletions.
 *
 * The items it leaves for the agent (state `todo`): `guidance-review` (blocks resembling kit
 * lines, in a comment), `guidance-parked` (a CLAUDE.md whose folder is gone or sealed),
 * `guidance-rule-paths` (a rule glob that matches nothing in 1.0), `guidance-stale-paths` (0.x
 * paths left in own text), `guidance-size` (a file over 40,000 characters, with a proposed split),
 * `guidance-conflict` (the 1.0 file changed since the plant: not overwritten), `guidance-skill-diff`
 * (an edited non-markdown skill file, written as its diff).
 *
 * Exit 0 done or planned · 1 refused · 2 usage. Kit repository only (`kitOnly`).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { blocksOf, frontmatterOf } from '../../packages/kit-tools/src/upgrade/guidance-split.mjs'
import { isGuidancePath, itemId } from './classify.mjs'
import { consoleIo, EXIT, parseArgs } from './common.mjs'
import {
  baseFor,
  compareDomains,
  deadGlobs,
  guidanceHome,
  isAutoLoaded,
  isSealedPath,
  ownGuidanceHome,
  pathLookup,
  rebaseLinks,
  renderAppFile,
  resemblances,
  rewritePaths,
  rulePaths,
  SIZE_LIMIT,
  separateNormalised,
  sizeProposal,
  sizeReport,
  withTableSeparators,
} from './guidance-lib.mjs'
import {
  blobBytes,
  blobText,
  commitWrites,
  dirtyPaths,
  judgeWrites,
  kitSide,
  loadSortInputs,
  worktreeTrees,
} from './sort-context.mjs'
import { countItems, mergeItems, writeState } from './state.mjs'

export const USAGE = `usage: node scripts/replant.mjs guidance <replant worktree> [--apply] [--json] [--inventory <file>]

The copy's own text in its guidance files (CLAUDE.md, rules, kit documents, edited rf-* skills),
written to its 1.0 home in the replant worktree: below @KIT.md, in .claude/rules/app/, in docs/app/.
A plan unless --apply; --apply writes, commits once and records the items in the state.

  --apply             write the files and commit them (without: print the plan, write nothing)
  --json              the plan or the result as JSON
  --inventory <file>  the inventory's JSON (default: the workbench's .upgrade/replant/<slug>/inventory.json)`

const RF_SKILL = /^\.claude\/skills\/rf-[^/]+\//
const isOwnGuidance = p =>
  isGuidancePath(p) &&
  !/^\.claude\/settings(\.local)?\.json$/.test(p) &&
  !p.startsWith('docs/upgrades/')

/** The plan: every source file's verdict, the writes, the items. Reads only. */
/**
 * The item text for the copy's own text in a kit skill. 1.0 replaces a kit skill whole; the app's
 * additions to one live in `docs/app/skills/<skill>.md`, which the 1.0 skill tells the agent to
 * read before it starts, so the copy's own text of a `SKILL.md` goes there and still governs (the
 * pilot's "production only, never staging" in the provisioning skill keeps protecting it). Any
 * other skill file has no such slot: its text is kept under `docs/app/kit-edits/`, not loaded, and
 * the item says so and where an agent would read it.
 */
/**
 * The guidance step writes installed plugins' guidance (their `CLAUDE.md`, skills, docs) before
 * the plugins step runs: said in the plan, so nobody reads it as the plugin carried. Null when
 * there is none.
 */
export function pluginGuidanceNote(files) {
  const own = files.filter(f => f.kind === 'plugin')
  if (!own.length) return null
  const ids = [...new Set(own.map(f => f.plugin))].sort()
  return `Plugins' guidance: ${own.length} file(s) of ${ids.join(', ')} written here as the copy had them, BEFORE the plugins step (it runs after the rewrite): that step carries the rest of each plugin, gives these files the kit's names back, and leaves any you changed meanwhile. A plugin it installs from its published package drops its docs/plugins/<id>/ again: a published plugin's docs are its repository's.`
}

export function skillEditReason(skillPath, target) {
  const skill = /^\.claude\/skills\/([^/]+)\//.exec(skillPath)?.[1] ?? skillPath
  if (target === `docs/app/skills/${skill}.md`)
    return (
      `the copy's own text in the kit skill ${skill}, carried to ${target}: the 1.x skill tells the agent to read that file before it starts; it may add to and narrow the skill, never relax the skill's non-negotiables. ` +
      `Read it now: keep what still holds (a warning, a limit, a 'never', a step of the app's own), drop what 1.x's ${skill} already says or made obsolete, and keep it short — it is read every time ${skill} runs`
    )
  return (
    `the copy's own text in the kit skill ${skill}, kept in ${target}: NOT LOADED any more, so an agent running ${skill} no longer reads it. ` +
    `1.x replaces kit skills whole, and only a SKILL.md has a slot for the app's additions (docs/app/skills/${skill}.md). Read it now: a rule an agent must follow (a warning, a limit, a 'never') goes where every session reads it, ` +
    `the app's own CLAUDE.md (a section naming ${skill}) or a rule in .claude/rules/app/ (with \`paths:\` when it is about some files); ` +
    `a whole procedure becomes a skill of the app's own (.claude/skills/<name>/, not rf-*). Then delete ${target}, or drop the text if 1.x made it obsolete`
  )
}

export async function planGuidance({ wt, state, report, plant, kit, inventoryDir }) {
  const trees = worktreeTrees(wt, plant)
  const { plantTree, headTree } = trees
  const ownPaths = report.files
    .filter(f => f.class === 'own' || (f.class === 'plugin' && f.plugin?.origin !== 'kit'))
    .map(f => f.path)
  const nowFiles = [...new Set([...headTree.keys(), ...ownPaths])]
  const dirs = new Set()
  for (const f of nowFiles) {
    let d = path.posix.dirname(f)
    while (d !== '.' && !dirs.has(d)) {
      dirs.add(d)
      d = path.posix.dirname(d)
    }
  }
  const nowSet = new Set(nowFiles)
  const has = p => nowSet.has(p) || dirs.has(p.replace(/\/$/, ''))
  const roots = [
    ...new Set([...kit.pinTree.keys()].filter(p => p.includes('/')).map(p => p.split('/')[0])),
  ]
  const map = await kit.pathMap()
  const lookup = pathLookup(map, has)
  const before = report.files.filter(f => f.class !== 'deleted').map(f => f.path)
  const homeOfOld = p => {
    if (map.isPinFile(p)) {
      const h = map.file(p)
      return h.path
    }
    return p
  }
  const release = state.release.version
  const pin = report.kit.pin.version ?? report.kit.pin.commit.slice(0, 12)

  const pending = new Map() // target → { text, from: [ids] }
  const startOf = (target, fallback) => {
    if (pending.has(target)) return pending.get(target).text
    const e = plantTree.get(target)
    return e ? (blobText(wt, e.oid) ?? '') : fallback
  }
  const put = (target, text, id) => {
    const had = pending.get(target)
    pending.set(target, { text, from: [...(had?.from ?? []), id] })
  }

  const files = []
  const items = []
  const counts = { identical: 0, neverAdded: 0, noOwnText: 0 }
  const rewriteAll = text => rewritePaths(text, roots, lookup)
  // The app's domain and the kit's: a block differing only by the rename's domain swap is the kit's.
  const appDomains = compareDomains(state.copy?.app?.domain)

  for (const f of report.files) {
    const cls = f.class
    const guidanceLike = cls === 'guidance' || (cls === 'regenerated' && RF_SKILL.test(f.path))
    if (cls === 'identical' && f.area === 'guidance') counts.identical += 1
    if (cls === 'deleted' && isGuidancePath(f.path) && !f.path.startsWith('docs/upgrades/'))
      counts.neverAdded += 1
    if (guidanceLike) {
      const home = guidanceHome(f.path, { has })
      if (home.kind === 'skill-diff') {
        const diffFile = f.diff ? path.join(inventoryDir, f.diff) : null
        const diff = diffFile && existsSync(diffFile) ? readFileSync(diffFile, 'utf8') : null
        files.push({ path: f.path, class: cls, target: home.target, kind: home.kind })
        if (diff) put(home.target, diff, f.id)
        items.push({
          id: f.id,
          kind: 'guidance-skill-diff',
          paths: [f.path, home.target],
          reason: diff
            ? `the copy's edit of a kit skill file, as a diff in ${home.target}: make it a skill of the app's own, or drop it`
            : "the copy's edit of a binary kit skill file: no diff to keep; compare by hand",
        })
        continue
      }
      const copyText = blobText(wt, f.evidence?.copyOid) ?? ''
      const rels = kit.releaseTexts(f.path)
      const s = separateNormalised(
        copyText,
        rels.map(r => r.text),
        { domains: appDomains }
      )
      const rewrites = []
      const stale = []
      const own = withTableSeparators(s.app, copyText).map(b => {
        if (b.kind === 'fence') return b
        const r = rewriteAll(b.text)
        rewrites.push(...r.rewritten)
        stale.push(...r.stale)
        return { ...b, text: rebaseLinks(r.text, f.path, home.target) }
      })
      const resembled = resemblances(s.edited, rels)
      const entry = {
        path: f.path,
        class: cls,
        target: home.target,
        kind: home.kind,
        ownBlocks: own.length,
        resembledBlocks: resembled.length,
        kitBlocks: s.kit,
        releases: rels.map(r => r.release),
        rewritten: dedupe(rewrites),
        stale: [...new Set(stale)],
      }
      files.push(entry)
      if (own.length === 0 && resembled.length === 0) {
        counts.noOwnText += 1
        continue
      }
      const dir = path.posix.dirname(f.path) === '.' ? '' : path.posix.dirname(f.path)
      const base = startOf(
        home.target,
        baseFor(home, {
          kitBeside: has(dir ? `${dir}/KIT.md` : 'KIT.md'),
          frontmatter: frontmatterOf(copyText),
        })
      )
      put(
        home.target,
        renderAppFile(base, { own, resembled }, { source: f.path, pin, release }),
        f.id
      )
      const kind =
        home.kind === 'parked'
          ? 'guidance-parked'
          : home.kind === 'skill-edit'
            ? 'guidance-skill-edit'
            : resembled.length > 0
              ? 'guidance-review'
              : 'guidance'
      items.push({
        id: f.id,
        kind,
        paths: [f.path, home.target],
        ...(kind === 'guidance-parked'
          ? {
              reason: `${home.reason}: its own text is kept in ${home.target}, not loaded; move it where it governs (${parkedHint(f.path, map)})`,
            }
          : kind === 'guidance-skill-edit'
            ? {
                reason: skillEditReason(f.path, home.target),
              }
            : kind === 'guidance-review'
              ? {
                  reason: `${resembled.length} block(s) resembling kit text, in a comment in ${home.target}: keep as the app's own or delete`,
                }
              : {}),
      })
      if (home.kind === 'rule') ruleItems(f.id, f.path, copyText, items, entry)
      if (entry.stale.length) staleItem(f.id, f.path, home.target, entry.stale, items)
      continue
    }
    if (cls === 'own' && isOwnGuidance(f.path)) {
      const home = ownGuidanceHome(f.path, { has })
      const bytes = blobBytes(wt, f.evidence?.copyOid)
      if (!bytes) continue
      const isText = f.path.endsWith('.md') && !bytes.includes(0)
      let content = bytes
      const entry = {
        path: f.path,
        class: cls,
        target: home.target,
        kind: home.kind,
        rewritten: [],
        stale: [],
      }
      if (isText) {
        const r = rewriteAll(bytes.toString('utf8'))
        entry.rewritten = dedupe(r.rewritten)
        entry.stale = r.stale
        content = rebaseLinks(r.text, f.path, home.target)
        const there = plantTree.get(home.target) || pending.has(home.target)
        if (there && /(^|\/)CLAUDE\.md$/.test(home.target)) {
          // 1.0 put the app's stub here (beside a KIT.md): the copy's own file goes below it.
          const base = startOf(home.target, '')
          content = renderAppFile(
            base,
            { own: blocksOf(content), resembled: [] },
            {
              source: f.path,
              pin,
              release,
            }
          )
          entry.kind = 'own-appended'
        }
      }
      files.push(entry)
      put(home.target, content, f.id)
      items.push({
        id: f.id,
        kind: home.kind === 'parked' ? 'guidance-parked' : 'guidance-own',
        paths: [f.path, home.target],
        ...(home.kind === 'parked'
          ? {
              reason: `${home.reason}: kept in ${home.target}, not loaded; move it where it governs`,
            }
          : {}),
      })
      if (isText && /^\.claude\/rules\/.+\.md$/.test(f.path))
        ruleItems(f.id, f.path, bytes.toString('utf8'), items, entry)
      if (entry.stale.length) staleItem(f.id, f.path, home.target, entry.stale, items)
      continue
    }
    if (cls === 'plugin' && f.plugin?.origin !== 'kit' && isOwnGuidance(f.path)) {
      const bytes = blobBytes(wt, f.evidence?.copyOid)
      if (!bytes) continue
      files.push({ path: f.path, class: cls, target: f.path, kind: 'plugin', plugin: f.plugin.id })
      put(f.path, bytes, f.id)
      items.push({ id: f.id, kind: 'guidance-plugin', paths: [f.path] })
    }
  }

  // Rules' globs: judged once every file is known.
  function ruleItems(id, source, text, list, entry) {
    const dead = deadGlobs(rulePaths(text), { now: nowFiles, before, home: homeOfOld })
    entry.deadGlobs = dead
    if (dead.length === 0) return
    list.push({
      id: `${id}:paths`,
      kind: 'guidance-rule-paths',
      paths: [source],
      reason: dead
        .map(
          d =>
            `\`${d.glob}\` matches nothing in 1.x (it matched ${d.before} file(s) in the copy${d.wentTo.length ? `, now in ${d.wentTo.map(w => `${w.where} (${w.files})`).join(', ')}` : ''}): point it at the app's files, or drop the rule`
        )
        .join('; '),
      source: { deadGlobs: dead },
    })
  }

  const writes = [...pending].map(([p, { text, from }]) => ({ path: p, content: text, from }))
  const judged = judgeWrites(wt, writes, trees)
  for (const w of judged) {
    if (w.action !== 'conflict') continue
    for (const id of w.from) {
      const item = items.find(i => i.id === id)
      if (item) {
        item.kind = 'guidance-conflict'
        item.reason = `${w.path} changed since the plant: not overwritten; merge the copy's text by hand`
      }
    }
  }

  // Sizes: every auto-loaded file this writes.
  const sizes = []
  const oversized = []
  const folderOk = d => has(d) && !isSealedPath(`${d}/`)
  for (const w of judged) {
    if (!isAutoLoaded(w.path)) continue
    const text = Buffer.isBuffer(w.content) ? w.content.toString('utf8') : w.content
    sizes.push({ path: w.path, chars: text.length })
    if (text.length > SIZE_LIMIT) {
      const r = sizeReport(w.path, text, { roots, folderOk })
      oversized.push({ path: w.path, ...r })
      items.push({
        id: itemId('guidance-size', w.path),
        kind: 'guidance-size',
        paths: [w.path],
        reason: sizeProposal(w.path, r).join(' '),
        source: { chars: r.chars, sections: r.sections },
      })
    }
  }

  for (const item of items) item.paths = [...new Set(item.paths)]
  // A file's item is done by this commit when the file is written and nothing is left to review.
  const writtenBy = new Map()
  for (const w of judged) for (const id of w.from) writtenBy.set(id, w.action)
  for (const item of items) {
    const finished = ['guidance', 'guidance-own', 'guidance-plugin'].includes(item.kind)
    item.state = finished && writtenBy.get(item.id) !== 'conflict' ? 'done' : 'todo'
  }
  return { files, writes: judged, items, counts, sizes, oversized }
}

const dedupe = list => {
  const seen = new Set()
  return list.filter(x => {
    if (seen.has(x.from)) return false
    seen.add(x.from)
    return true
  })
}

function staleItem(id, source, target, stale, items) {
  items.push({
    id: `${id}:stale-paths`,
    kind: 'guidance-stale-paths',
    paths: [source, target],
    reason: `0.x path(s) left in ${target} with no single 1.x path: ${stale.map(p => `\`${p}\``).join(', ')}. Nothing checks an app's guidance for stale paths later: fix each by hand`,
    source: { stale },
  })
}

function parkedHint(old, map) {
  const dir = path.posix.dirname(old)
  const to = map.dir(dir)
  return to
    ? `the kit's files of ${dir}/ are now in ${to}/`
    : `the kit's files of ${dir}/ moved or went`
}

/** The plan as lines for a person. */
export function planLines(plan, { apply, commit }) {
  const lines = []
  const by = a => plan.writes.filter(w => w.action === a).length
  lines.push(
    `Guidance: ${plan.files.length} file(s) of the copy's own text; ${plan.writes.length} app file(s) to write (${by('write')} to write, ${by('unchanged')} already as written, ${by('conflict')} changed since the plant).`,
    `  Kit guidance the copy left alone: ${plan.counts.identical} (dropped; the fresh tree brings it). Kit guidance the copy never had: ${plan.counts.neverAdded} (the fresh tree brings it; not a deletion). Edited files with no own text left after the split: ${plan.counts.noOwnText}.`
  )
  for (const f of plan.files) {
    const w = plan.writes.find(x => x.path === f.target)
    const detail = []
    if (f.ownBlocks !== undefined)
      detail.push(
        `${f.ownBlocks} own block(s), ${f.resembledBlocks} resembling kit text, ${f.kitBlocks} kit`
      )
    if (f.rewritten?.length)
      detail.push(`paths rewritten: ${f.rewritten.map(r => `${r.from} → ${r.to}`).join(', ')}`)
    if (f.stale?.length) detail.push(`0.x paths left: ${f.stale.join(', ')}`)
    lines.push(
      `  ${(w?.action ?? 'nothing').padEnd(9)} ${f.path} → ${f.target} [${f.kind}]${detail.length ? `  (${detail.join('; ')})` : ''}`
    )
  }
  const pluginNote = pluginGuidanceNote(plan.files)
  if (pluginNote) lines.push(pluginNote)
  if (plan.sizes.length) {
    lines.push('Auto-loaded files written, characters:')
    for (const s of plan.sizes)
      lines.push(
        `  ${String(s.chars).padStart(7)}  ${s.path}${s.chars > SIZE_LIMIT ? '  OVER 40,000' : ''}`
      )
  }
  for (const o of plan.oversized) lines.push(...sizeProposal(o.path, o))
  const todo = plan.items.filter(i => i.state !== 'done')
  lines.push(
    `Items: ${plan.items.length - todo.length} done by this commit, ${todo.length} for the agent.`
  )
  for (const i of todo) lines.push(`  ${i.id}  ${i.kind}: ${i.reason ?? i.paths.join(', ')}`)
  if (apply)
    lines.push(
      commit
        ? `Committed ${commit.slice(0, 12)}.`
        : 'Nothing to commit: every file is already as it would be written.'
    )
  else if (plan.writes.some(w => w.action === 'write'))
    lines.push('Nothing was written. --apply writes and commits.')
  return lines
}

export async function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, { values: ['inventory'], flags: ['apply', 'json'] })
  if (parsed.error) {
    io.warn(`replant guidance: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant guidance: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  const inputs = loadSortInputs(parsed.positional[0], { inventory: parsed.values.inventory })
  if (inputs.problem) {
    io.warn(`replant guidance: ${inputs.problem}`)
    return EXIT.refused
  }
  const { wt, state, report, plant, inventoryFile } = inputs
  if (parsed.flags.apply) {
    const dirty = dirtyPaths(wt)
    if (dirty.length) {
      io.warn(
        `replant guidance: the worktree has uncommitted changes (${dirty.slice(0, 5).join(', ')}): commit or discard them first`
      )
      return EXIT.refused
    }
  }
  const kit = await kitSide(report)
  try {
    const plan = await planGuidance({
      wt,
      state,
      report,
      plant,
      kit,
      inventoryDir: path.dirname(inventoryFile),
    })
    let commit = null
    if (parsed.flags.apply) {
      const done = plan.items.filter(i => i.state === 'done')
      const doneHere = done.filter(i =>
        plan.writes.some(w => w.action === 'write' && w.from.includes(i.id))
      )
      commit = commitWrites(wt, plan.writes, {
        subject: `Replant ${state.release.version}: the copy's own guidance text in its ${state.release.version} homes`,
        body: [
          `${plan.writes.filter(w => w.action === 'write').length} file(s) written from ${plan.files.length} of the copy's; ${plan.items.length - done.length} item(s) left for the agent.`,
        ],
        phase: 'guidance',
        done: doneHere.map(i => i.id),
      })
      for (const i of doneHere) i.commit = commit
      mergeItems(state, plan.items)
      // A known item finished now takes its state and commit (mergeItems keeps a known one's).
      for (const i of doneHere) {
        const had = state.items.find(x => x.id === i.id)
        if (had && commit) Object.assign(had, { state: 'done', commit })
      }
      writeState(state)
    }
    if (parsed.flags.json) {
      io.log(
        JSON.stringify(
          {
            worktree: wt,
            inventory: inventoryFile,
            files: plan.files,
            writes: plan.writes.map(({ content, ...w }) => w),
            counts: plan.counts,
            sizes: plan.sizes,
            oversized: plan.oversized,
            items: plan.items,
            commit,
            state: parsed.flags.apply ? countItems(state.items) : null,
          },
          null,
          2
        )
      )
    } else io.log(...planLines(plan, { apply: parsed.flags.apply, commit }))
    return EXIT.ok
  } finally {
    kit.close()
  }
}
