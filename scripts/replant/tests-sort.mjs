/**
 * `node scripts/replant.mjs tests <replant worktree> [--apply] [--json] [--inventory <file>]`: the
 * copy's tests sorted into the 1.0 tree (the rules are `./tests-sort-lib.mjs`). A plan by
 * default; `--apply` writes in the replant worktree, commits once with a `Replant-Item` trailer for
 * each item it finishes, writes the three texts of each test an item needs beside the state, and
 * records every item in the state. Idempotent.
 *
 * - A kit test the copy did not change: dropped (it lives in its package now), counted.
 * - A kit test the copy changed: by its home (`tests-sort-lib.mjs`, rules 1 to 7).
 * - The copy's own tests, fixtures and mocks (`own`, kind `test`): carried to the same path; each
 *   import of a test helper that 1.0 does not offer an app's test is listed (an item per file),
 *   with the documented public replacement where there is one. Their imports are rewritten by the
 *   import rewriter, not here.
 * - An app-homed kit test the copy had deleted, which the fresh tree brings back: an item (keep it,
 *   or delete it again), never deleted here.
 *
 * Items left for the agent (state `todo`): `test-reconcile` (an app test carried as the copy's),
 * `test-with-edit` (travels with an edited sealed file's item), `test-remainder` (changes left
 * after extracting the copy's blocks), `test-decide` (a package test no rule settles),
 * `test-unknown-home`, `test-helpers` (own test imports 1.0 does not offer), `test-conflict` (the
 * path is taken in 1.0), `test-deleted-returns`.
 *
 * Exit 0 done or planned · 1 refused · 2 usage. Kit repository only (`kitOnly`).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { addClosed, closedRecord, readClosed } from './closed.mjs'
import { consoleIo, EXIT, parseArgs, WORKBENCH } from './common.mjs'
import { isSealedPath } from './guidance-lib.mjs'
import { createFormatter, normaliserConfig, whitespaceFold } from './normalise.mjs'
import {
  blobBytes,
  blobText,
  commitWrites,
  dirtyPaths,
  judgeWrites,
  kitSide,
  loadSortInputs,
  worktreeTrees,
  writeBesideState,
} from './sort-context.mjs'
import { countItems, mergeItems, stateDirOf, writeState } from './state.mjs'
import {
  extractAddedBlocks,
  extractedPathOf,
  helperImports,
  makeupPinOf,
  mechanicalOnly,
  resolveAtPin,
  specifiersOf,
} from './tests-sort-lib.mjs'

export const USAGE = `usage: node scripts/replant.mjs tests <replant worktree> [--apply] [--json] [--inventory <file>]

The copy's tests sorted into the 1.x tree: unchanged kit tests dropped, changed ones by their home
(kept as the app's, extracted, linked to an edit, or an item), its own tests carried.
A plan unless --apply; --apply writes, commits once and records the items in the state.

  --apply             write and commit (without: print the plan, write nothing)
  --json              the plan or the result as JSON
  --inventory <file>  the inventory's JSON (default: the workbench's .upgrade/replant/<slug>/inventory.json)`

const CODE = /\.[cm]?[jt]sx?$/

/** The plan. Reads only. */
export async function planTests({ wt, state, report, plant, kit, formatter }) {
  const trees = worktreeTrees(wt, plant)
  const { headTree } = trees
  const map = await kit.pathMap()
  const pinHas = p => kit.pinTree.has(p)
  const home = p => (kit.pinTree.has(p) ? map.file(p).path : p)
  const scope = report.copy.app.slug
  const testkitExports = (() => {
    const e = headTree.get('packages/kit-testkit/package.json')
    if (!e) return null
    try {
      return Object.keys(JSON.parse(blobText(wt, e.oid)).exports ?? {})
    } catch {
      return null
    }
  })()
  const editedSealed = new Map(
    report.files
      .filter(f => f.class === 'edited' && f.home?.kind === 'sealed')
      .map(f => [f.path, f])
  )
  const release = state.release.version
  const ext = p => path.posix.extname(p) || '.txt'

  // Rule 5's copies compared with the kit's text at the pin, both through the normaliser (the
  // pin's rename in `kit.pinText`, then one Biome run): which differ only mechanically.
  const mechanical = mechanicalCopies(wt, report, kit, formatter)

  const writes = []
  const items = []
  const dropped = []
  const texts = [] // { id, files: { name: text } }
  const counts = { unchanged: 0, changed: 0, own: 0, deletedByCopy: 0 }
  const threeTexts = (f, copyText, at10) => {
    const e = ext(f.path)
    texts.push({
      id: f.id,
      files: {
        [`kit-at-pin${e}`]: kit.pinText(f.path) ?? '',
        [`copy${e}`]: copyText,
        [`kit-at-${release}${e}`]: at10 ? (blobText(wt, headTree.get(at10)?.oid) ?? '') : '',
      },
    })
    return `.upgrade/replant-${release}/tests/${f.id}/`
  }

  /**
   * The helper imports of a test the replant writes (`at`, read as if at `f.path` in the copy): an
   * item when one names a helper 1.0 moved out of reach, and, for a test the replant extracted
   * (no later step rewrites it), when one names a helper 1.0 moved to a public test-kit entry.
   */
  const helperItem = (f, text, at) => {
    const h = helperImports(text, f.path, { pinHas, scope, home, testkitExports })
    const extracted = at !== f.path
    if (h.problems.length === 0 && !(extracted && h.rewritable > 0)) return
    const reasons = h.problems.map(
      p =>
        `\`${p.specifier}\` (${p.was}${p.now ? ` → ${p.now}` : ''}): ${p.why}${p.replacement ? `; use \`${p.replacement}\`` : '; no public replacement is documented'}`
    )
    if (extracted && h.rewritable > 0) {
      reasons.push(
        `${h.rewritable} import(s) still name the 0.x test helpers 1.x moved to the test kit: \`node <workbench>/scripts/replant.mjs rewrite <worktree> --also ${at} --apply\``
      )
    }
    items.push({
      id: `${f.id}:helpers`,
      kind: 'test-helpers',
      paths: [at],
      state: 'todo',
      reason: reasons.join('; '),
      source: { imports: h.problems, rewritable: h.rewritable },
    })
  }

  for (const f of report.files) {
    if (f.class === 'identical' && f.area === 'test') counts.unchanged += 1
    if (f.class === 'deleted' && /(^|\/)tests?\//.test(f.path)) {
      counts.deletedByCopy += 1
      if (headTree.has(f.path)) {
        items.push({
          id: f.id,
          kind: 'test-deleted-returns',
          paths: [f.path],
          state: 'todo',
          reason: `the copy had deleted this kit test; the 1.x tree has it again as the app's: keep it, or delete it again`,
        })
      }
    }
    if (f.class === 'test') {
      counts.changed += 1
      const copyText = blobText(wt, f.evidence?.copyOid) ?? ''
      const rows = f.testHomes ?? []
      const appRow = rows.find(r => r.home === 'app')
      const pkgRows = rows.filter(r => r.home !== 'app' && r.home !== 'kit-only')
      const base = { path: f.path, homes: rows.map(r => `${r.home}:${r.to}`) }
      if (rows.length === 0) {
        const dir = threeTexts(f, copyText, null)
        items.push({
          id: f.id,
          kind: 'test-unknown-home',
          paths: [f.path],
          state: 'todo',
          rule: 1,
          reason: `a changed kit file under tests/ with no test-homes row: decide by hand (texts in ${dir})`,
        })
        continue
      }
      if (appRow) {
        if (!headTree.has(appRow.to)) {
          dropped.push({
            ...base,
            rule: 2,
            why: `its ${appRow.kind} home ${appRow.to} is not in the replant (the example was removed)`,
          })
          continue
        }
        const dir = threeTexts(f, copyText, appRow.to)
        writes.push({ path: appRow.to, content: copyText, from: [f.id] })
        items.push({
          id: f.id,
          kind: 'test-reconcile',
          paths: [f.path, appRow.to],
          state: 'todo',
          rule: 2,
          reason: `the app's ${appRow.kind} test, carried as the copy changed it: reconcile it with 1.x's (texts in ${dir})${pkgRows.length ? `; its other half is ${pkgRows.map(r => r.to).join(', ')}` : ''}`,
        })
        continue
      }
      if (pkgRows.length === 0) {
        dropped.push({
          ...base,
          rule: 3,
          why: `a kit-only test in 1.x (the kit's own default composition)${makeupPinOf(f.path) ? `; the app holds ${makeupPinOf(f.path)}` : ': the app tests its own composition with its own test'}`,
        })
        continue
      }
      const seam = makeupPinOf(f.path)
      if (seam) {
        // The kit's pin goes; a whole block the copy added (its own describe or it) is the app's
        // and is extracted as rule 6 does, never dropped with the file.
        const pinText = kit.pinText(f.path)
        const own =
          pinText !== null && CODE.test(f.path)
            ? extractAddedBlocks(copyText, pinText, f.path)
            : null
        // Only when every change is a whole new block: a block the copy retitled or edited is the
        // kit's pin changed, and goes with it (named in the dropped line).
        if (own?.text && own.other.length === 0) {
          const target = extractedPathOf(f.path)
          const formatted = formatter
            ? (formatter.formatAll([{ key: 'x', rel: target, text: own.text }]).get('x') ??
              own.text)
            : own.text
          writes.push({ path: target, content: formatted, from: [f.id] })
          items.push({
            id: f.id,
            kind: 'test-extracted',
            paths: [f.path, target],
            state: 'done',
            rule: 4,
            source: { blocks: own.added },
          })
          helperItem(f, own.text, target)
        }
        dropped.push({
          ...base,
          rule: 4,
          why: `it pinned the kit's makeup; 1.x holds ${seam}${own?.text ? (own.other.length === 0 ? `; the copy's ${own.added.length} block(s) are now ${extractedPathOf(f.path)}` : `; the copy's change to it (${[...own.added, ...own.other].slice(0, 3).join('; ')}) goes with it: re-make any of it the app still means in an app test`) : ''}`,
        })
        continue
      }
      const linked = specifiersOf(copyText, f.path)
        .map(s => resolveAtPin(s, f.path, { has: pinHas, scope }))
        .filter(p => p && editedSealed.has(p))
      if (linked.length) {
        const ids = [...new Set(linked.map(p => editedSealed.get(p).id))]
        // Nothing left but formatting and import moves: the copy carries no intent of the app's,
        // and 1.x's own test holds it. Done at rung obsolete, nothing planted, no commit (a record
        // in closed.json, `closed.mjs`); the edit's `--also` accepts it done.
        if (mechanical.has(f.id)) {
          items.push({
            id: f.id,
            kind: 'test-with-edit',
            paths: [f.path, pkgRows[0].to],
            state: 'done',
            rung: 'obsolete',
            auto: 'test-mechanical',
            note: `the copy differs from the kit's text at the pin only in formatting and import moves: ${pkgRows[0].to} holds it in 1.x`,
            rule: 5,
            reason: `only formatting and import moves against the kit's text at the pin: done at rung obsolete, nothing planted (it imports ${[...new Set(linked)].join(', ')}, which the copy edited: ${ids.join(', ')})`,
            source: { linked: ids, mechanical: true },
          })
          continue
        }
        const dir = threeTexts(f, copyText, pkgRows[0].to)
        items.push({
          id: f.id,
          kind: 'test-with-edit',
          paths: [f.path, pkgRows[0].to],
          state: 'todo',
          rule: 5,
          reason: `it imports ${[...new Set(linked)].join(', ')}, which the copy edited (${ids.join(', ')}): it travels with that item's edit (texts in ${dir})`,
          source: { linked: ids },
        })
        continue
      }
      const kitText = kit.pinText(f.path)
      const e =
        kitText !== null && CODE.test(f.path) ? extractAddedBlocks(copyText, kitText, f.path) : null
      if (e?.text) {
        const target = extractedPathOf(f.path)
        const formatted = formatter
          ? (formatter.formatAll([{ key: 'x', rel: target, text: e.text }]).get('x') ?? e.text)
          : e.text
        writes.push({ path: target, content: formatted, from: [f.id] })
        helperItem(f, e.text, target)
        if (e.other.length === 0) {
          items.push({
            id: f.id,
            kind: 'test-extracted',
            paths: [f.path, target],
            state: 'done',
            rule: 6,
            source: { blocks: e.added },
          })
          dropped.push({
            ...base,
            rule: 6,
            why: `the kit's test is in its package; the copy's ${e.added.length} block(s) are now ${target}`,
          })
        } else {
          const dir = threeTexts(f, copyText, pkgRows[0].to)
          items.push({
            id: f.id,
            kind: 'test-remainder',
            paths: [f.path, target],
            state: 'todo',
            rule: 6,
            reason: `the copy's ${e.added.length} block(s) are now ${target}; the rest of its change is not whole blocks (${e.other.slice(0, 3).join('; ')}${e.other.length > 3 ? '; …' : ''}): decide it (texts in ${dir})`,
            source: { blocks: e.added, other: e.other },
          })
        }
        continue
      }
      const dir = threeTexts(f, copyText, pkgRows[0].to)
      items.push({
        id: f.id,
        kind: 'test-decide',
        paths: [f.path, pkgRows[0].to],
        state: 'todo',
        rule: 7,
        reason: `a ${pkgRows[0].home} test the copy changed, with no sealed edit it imports and no whole block of its own: drop it (its intent belongs in an app test) or keep it with a patch of ${pkgRows[0].home} (texts in ${dir})`,
        source: { other: e?.other ?? [] },
      })
      continue
    }
    if (f.class === 'own' && f.kind === 'test') {
      counts.own += 1
      const bytes = blobBytes(wt, f.evidence?.copyOid)
      if (!bytes) continue
      if (isSealedPath(f.path)) {
        items.push({
          id: f.id,
          kind: 'test-conflict',
          paths: [f.path],
          state: 'todo',
          reason: `${f.path} is inside a kit or plugin package in 1.x: an own test cannot live there; move it to the app's tests`,
        })
        continue
      }
      writes.push({ path: f.path, content: bytes, from: [f.id] })
      items.push({ id: f.id, kind: 'test-own', paths: [f.path], state: 'done' })
      if (CODE.test(f.path) && !bytes.includes(0)) {
        helperItem(f, bytes.toString('utf8'), f.path)
      }
    }
  }

  const judged = judgeWrites(wt, writes, trees)
  for (const w of judged) {
    if (w.action !== 'conflict') continue
    for (const id of w.from) {
      const item = items.find(i => i.id === id)
      if (!item) continue
      item.kind = 'test-conflict'
      item.state = 'todo'
      item.reason = `${w.path} is taken in 1.x (or changed since the plant): not overwritten; ${item.reason ?? 'carry it by hand'}`
    }
  }
  return { writes: judged, items, dropped, texts, counts }
}

/**
 * The ids of the changed kit tests whose copy differs from the kit's text at the pin only in
 * formatting and import moves (`mechanicalOnly`): every code test the copy changed, through one
 * Biome run. Empty without a formatter.
 */
export function mechanicalCopies(wt, report, kit, formatter) {
  const out = new Set()
  if (!formatter) return out
  const pairs = []
  for (const f of report.files) {
    if (f.class !== 'test' || !CODE.test(f.path)) continue
    const kitText = kit.pinText(f.path)
    const copyText = blobText(wt, f.evidence?.copyOid)
    if (kitText === null || copyText === null || copyText === undefined) continue
    pairs.push({ f, kitText, copyText })
  }
  if (!pairs.length) return out
  const formatted = formatter.formatAll(
    pairs.flatMap(({ f, kitText, copyText }) => [
      { key: `k\0${f.id}`, rel: f.path, text: kitText },
      { key: `c\0${f.id}`, rel: f.path, text: copyText },
    ])
  )
  for (const { f } of pairs) {
    const k = formatted.get(`k\0${f.id}`)
    const c = formatted.get(`c\0${f.id}`)
    if (
      typeof k === 'string' &&
      typeof c === 'string' &&
      mechanicalOnly(c, k, f.path, whitespaceFold)
    )
      out.add(f.id)
  }
  return out
}

/** The plan as lines for a person. */
export function planLines(plan, { apply, commit, stateDir }) {
  const by = a => plan.writes.filter(w => w.action === a).length
  const lines = [
    `Tests: ${plan.counts.unchanged} kit test file(s) (tests, helpers, fixtures) the copy left alone, dropped (each lives in its package now, or comes with the fresh tree). ${plan.counts.changed} kit test(s) the copy changed. ${plan.counts.own} own test file(s) (tests, fixtures, mocks). ${plan.counts.deletedByCopy} kit test file(s) the copy had deleted.`,
    `  Files to write: ${plan.writes.length} (${by('write')} to write, ${by('unchanged')} already as written, ${by('conflict')} taken).`,
  ]
  for (const d of plan.dropped) lines.push(`  dropped   ${d.path} (rule ${d.rule}): ${d.why}`)
  for (const i of plan.items.filter(x => x.kind !== 'test-own'))
    lines.push(
      `  ${i.state.padEnd(9)} ${i.id}  ${i.kind}${i.rule ? ` (rule ${i.rule})` : ''}: ${i.reason ?? i.paths.join(', ')}`
    )
  const own = plan.items.filter(x => x.kind === 'test-own')
  if (own.length) lines.push(`  carried   ${own.length} own test file(s), to the same path`)
  if (plan.texts.length)
    lines.push(
      `  The three texts of ${plan.texts.length} test(s) ${apply ? 'are' : 'go'} beside the state: ${stateDir}/tests/<id>/`
    )
  if (apply)
    lines.push(
      commit
        ? `Committed ${commit.slice(0, 12)}.`
        : 'Nothing to commit: every file is already as it would be written.'
    )
  else if (by('write')) lines.push('Nothing was written. --apply writes and commits.')
  return lines
}

export async function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, { values: ['inventory'], flags: ['apply', 'json'] })
  if (parsed.error) {
    io.warn(`replant tests: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant tests: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  const inputs = loadSortInputs(parsed.positional[0], { inventory: parsed.values.inventory })
  if (inputs.problem) {
    io.warn(`replant tests: ${inputs.problem}`)
    return EXIT.refused
  }
  const { wt, state, report, plant, inventoryFile } = inputs
  if (parsed.flags.apply) {
    const dirty = dirtyPaths(wt)
    if (dirty.length) {
      io.warn(
        `replant tests: the worktree has uncommitted changes (${dirty.slice(0, 5).join(', ')}): commit or discard them first`
      )
      return EXIT.refused
    }
  }
  const formatter = createFormatter({
    biome: path.join(WORKBENCH, 'node_modules', '.bin', 'biome'),
    config: normaliserConfig(JSON.parse(readFileSync(path.join(WORKBENCH, 'biome.json'), 'utf8'))),
  })
  const kit = await kitSide(report)
  const stateDir = stateDirOf(wt, state.release.version)
  try {
    const plan = await planTests({ wt, state, report, plant, kit, formatter })
    let commit = null
    if (parsed.flags.apply) {
      for (const t of plan.texts)
        for (const [name, text] of Object.entries(t.files))
          writeBesideState(stateDir, `tests/${t.id}/${name}`, text)
      const doneHere = plan.items.filter(
        i =>
          i.state === 'done' && plan.writes.some(w => w.action === 'write' && w.from.includes(i.id))
      )
      commit = commitWrites(wt, plan.writes, {
        subject: `Replant ${state.release.version}: the copy's tests sorted into the ${state.release.version} tree`,
        body: [
          `${plan.writes.filter(w => w.action === 'write').length} file(s) written; ${plan.dropped.length} changed kit test(s) dropped by rule; ${plan.items.filter(i => i.state !== 'done').length} item(s) left for the agent.`,
        ],
        phase: 'tests',
        done: doneHere.map(i => i.id),
      })
      const doneBefore = new Set(state.items.filter(i => i.state === 'done').map(i => i.id))
      const closedIds = new Set(readClosed(wt, state.release.version).map(r => r.id))
      mergeItems(
        state,
        plan.items.map(({ rule, ...i }) => ({
          ...i,
          ...(i.state === 'done' && commit && doneHere.includes(i) ? { commit } : {}),
        }))
      )
      for (const i of doneHere) {
        const had = state.items.find(x => x.id === i.id)
        if (had && commit) Object.assign(had, { state: 'done', commit })
      }
      // A mechanical copy closes with no commit: a record the loop's next commit carries.
      const recorded = plan.items.filter(
        i => i.auto === 'test-mechanical' && !closedIds.has(i.id) && !doneBefore.has(i.id)
      )
      if (recorded.length) {
        addClosed(
          wt,
          state.release.version,
          recorded.map(i =>
            closedRecord({ id: i.id, note: i.note, rung: i.rung, auto: i.auto, nothing: true })
          )
        )
      }
      writeState(state)
    }
    if (parsed.flags.json) {
      io.log(
        JSON.stringify(
          {
            worktree: wt,
            inventory: inventoryFile,
            counts: plan.counts,
            writes: plan.writes.map(({ content, ...w }) => w),
            dropped: plan.dropped,
            items: plan.items,
            texts: plan.texts.map(t => ({
              id: t.id,
              dir: path.join(stateDir, 'tests', t.id),
              files: Object.keys(t.files),
            })),
            commit,
            state: parsed.flags.apply ? countItems(state.items) : null,
          },
          null,
          2
        )
      )
    } else io.log(...planLines(plan, { apply: parsed.flags.apply, commit, stateDir }))
    return EXIT.ok
  } finally {
    kit.close()
  }
}
