/**
 * The replant's provenance carry: `.rocketflare.json` in 1.0's format (the plant wrote it from
 * 1.0's own, with the app's names and `replanted`), with what the app's 0.x file records:
 *
 * - `app` (the names) and `replanted`: written by the plant; VERIFIED here, never written again;
 * - `defaultPlugins`, `history`, `guard`, `secrets` (the app's declared Worker secrets): the app's
 *   values;
 * - `localEdits` → `ownership` by kit-tools' own `convertLocalEdits` (what `kit:own` runs), each
 *   path placed by where the kit moved it from the pin to 1.0. An entry inside a sealed package
 *   becomes a `patch` record with no patch file yet: the edit itself is re-made by the agent loop
 *   (`kit:own <id> patch`, edit, `--save`), so each is an item. When the inventory found the file
 *   edited (it diffs every kit file against the pin, recorded or not), that edit is already an
 *   item: no second one is made, and the loop shows the recorded reason on it (`next-lib.mjs`
 *   `intake`). An entry on a scaffold file needs no record (the file is the app's) and is listed;
 * - `surfaces` the app removed: the app's FILE decides, then its manifest. A surface whose anchor
 *   the app still has is not removed, whatever its manifest says (a 0.x upgrader never added a
 *   surface introduced after the copy was cut, so a missing entry alone proves nothing). An
 *   example the plant already left out is checked; an optional
 *   feature the app removed (chat, agents, knowledge) is an item, since `kit.ts` and the schema
 *   barrel must leave it out before `db:generate`;
 * - `neverPort`, `manual`, `core`, `kitOnly`, `localEdits`: the 0.x upgrader's, not carried;
 *   installed plugins are the plugin step's.
 *
 * Kit repository only.
 */

import { testTiers, writtenFormEdits } from '../../packages/kit-tools/src/gate/test-tiers.mjs'
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { convertLocalEdits } from '../../packages/kit-tools/src/upgrade/ownership.mjs'
import {
  readReplanted,
  sealedPackageOf,
} from '../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { leftover } from './carry-lib.mjs'

export const PROVENANCE = '.rocketflare.json'
/** The 0.x keys a 1.0 provenance file does not take from the app. */
export const NOT_CARRIED = Object.freeze([
  'neverPort',
  'manual',
  'core',
  'kitOnly',
  'kitOnlyScripts',
  'localEdits',
  'retiredSurfaces',
  'surfaces',
  'kit',
  'app',
  'replanted',
  'format',
  'ownership',
  'overrides',
  'guidance',
])
const CARRIED = Object.freeze(['defaultPlugins', 'history', 'guard', 'secrets'])

/**
 * The provenance carried, pure: `ours` the app's 0.x file (parsed), `theirs` the planted 1.0 file
 * (parsed), `pinManifest` the kit's at the pin, `expected` `{ app, replanted }` as the plant wrote
 * them, `version` the release, `movedTo(oldPath)` the path the kit moved a pin file to (null:
 * gone), `editedId(oldPath)` the inventory's id for a file it classed `edited` (null otherwise),
 * `appHas(path)` whether the app's 0.x tree has that file.
 * `{ data, leftovers, notes }`.
 */
export function carryProvenance({
  ours,
  theirs,
  pinManifest,
  expected,
  version,
  movedTo,
  editedId = () => null,
  appHas = () => false,
}) {
  const data = structuredClone(theirs)
  const leftovers = []
  const notes = []
  for (const k of ['slug', 'display', 'domain']) {
    if (data.app?.[k] !== expected.app[k]) {
      leftovers.push(
        leftover(
          `app.${k}`,
          PROVENANCE,
          `.rocketflare.json app.${k} is ${JSON.stringify(data.app?.[k])}, the app's is ${JSON.stringify(expected.app[k])}`
        )
      )
    }
  }
  const { replanted, problems } = readReplanted(data)
  if (!replanted || problems.length) {
    leftovers.push(
      leftover(
        'replanted',
        PROVENANCE,
        `.rocketflare.json has no well-formed \`replanted\` record (${problems.join('; ') || 'missing'}): the plant writes it; run plant again`
      )
    )
  } else {
    for (const k of ['from', 'legacyRole']) {
      if (replanted[k] !== expected.replanted[k]) {
        leftovers.push(
          leftover(
            `replanted.${k}`,
            PROVENANCE,
            `.rocketflare.json replanted.${k} is ${JSON.stringify(replanted[k])}, expected ${JSON.stringify(expected.replanted[k])}`
          )
        )
      }
    }
  }
  for (const k of CARRIED) {
    if (ours[k] === undefined || JSON.stringify(ours[k]) === JSON.stringify(data[k])) continue
    if (k === 'history' && Array.isArray(ours[k]) && ours[k].length === 0) continue
    data[k] = structuredClone(ours[k])
    notes.push(`${k}: the app's`)
  }
  const placed = p => {
    const to = movedTo(p)
    const sealed = to ? sealedPackageOf(to) : null
    return sealed ? { id: sealed.id } : null
  }
  const converted = convertLocalEdits(ours.localEdits ?? [], {
    since: version,
    packageOf: placed,
    existing: data.ownership ?? {},
  })
  if (converted.converted.length) {
    data.ownership = converted.ownership
    for (const c of converted.converted) {
      const edited = editedId(c.path)
      if (edited) {
        notes.push(
          `localEdits ${c.path}: a patch record on ${c.id}; the edit is item ${edited}, which shows the recorded reason`
        )
        continue
      }
      const reason = (ours.localEdits ?? []).find(e => e?.path === c.path)?.reason
      leftovers.push(
        leftover(
          `patch:${c.path}`,
          [c.path, movedTo(c.path)],
          `the app's recorded edit to ${c.path} is now a patch record on ${c.id} with no patch yet: re-make the edit on ${movedTo(c.path)} (\`pnpm kit:own ${c.id} patch\`, edit, \`pnpm kit:own ${c.id} patch --save\`), or close it if 1.0 made it obsolete`,
          reason ? `recorded reason: ${reason}` : null,
          { package: c.id }
        )
      )
    }
  }
  for (const d of converted.dropped)
    notes.push(
      `localEdits ${d.path} (${d.kind}): a scaffold file in 1.0, the app's own; no record needed (${d.reason || 'no reason recorded'})`
    )
  for (const s of converted.skipped) {
    leftovers.push(
      leftover(
        `localEdit:${s.entry?.path ?? '?'}`,
        PROVENANCE,
        `a localEdits entry was not converted: ${s.why}`,
        JSON.stringify(s.entry)
      )
    )
  }
  const mine = new Set((ours.surfaces ?? []).map(s => s.id))
  const planted = new Set((data.surfaces ?? []).map(s => s.id))
  for (const s of pinManifest.surfaces ?? []) {
    if (mine.has(s.id) || s.kind === 'plugin') continue
    if (s.anchor && appHas(s.anchor)) {
      notes.push(
        `surfaces: ${s.id} is missing from the app's manifest, but the app has ${s.anchor}: kept (not removed)`
      )
      continue
    }
    if (s.kind === 'optional-feature' && planted.has(s.id)) {
      leftovers.push(
        leftover(
          `feature:${s.id}`,
          PROVENANCE,
          `the app removed ${s.id}: leave it out of src/kit.ts and the schema barrel before \`db:generate\` (or the migration recreates its tables), then \`pnpm examples remove\`-style cleanup of its files`
        )
      )
    } else if (planted.has(s.id)) {
      leftovers.push(
        leftover(
          `surface:${s.id}`,
          PROVENANCE,
          `the app removed ${s.id} (${s.kind}) and the 1.0 tree still has it: remove it`
        )
      )
    }
  }
  const plugins = (ours.surfaces ?? [])
    .filter(s => s.kind === 'plugin' && s.id !== 'example-feature')
    .map(s => s.id)
  if (plugins.length)
    notes.push(`installed plugins (${plugins.join(', ')}): the plugin step's, not this carry's`)
  const unknown = Object.keys(ours).filter(
    k => !k.startsWith('$') && !NOT_CARRIED.includes(k) && !CARRIED.includes(k)
  )
  if (unknown.length) {
    leftovers.push(
      leftover(
        'unknown-keys',
        PROVENANCE,
        `the app's .rocketflare.json has keys 1.0 does not read: ${unknown.join(', ')}; carry what still matters by hand`
      )
    )
  }
  return { data, leftovers, notes }
}

/**
 * The tsconfig includes and Biome's skip list the carried ownership needs, as `kit:own` writes them
 * for a record it adds (its `planTiers`): a patch record converted from `localEdits` brings the
 * package's tests into the typecheck and its source into the lint, as `kit:own <pkg> patch` would
 * have. `read` gives a file's current text (the carry's `now`), `root` the worktree, whose
 * `packages/<id>/tests/<kind>` folders decide which includes are written.
 */
export function tierWrites({ root, data, read }) {
  const manifest = structuredClone(data)
  delete manifest.localEdits
  const tiers = testTiers(root, { manifest, env: {} })
  return writtenFormEdits(root, tiers, { read }).map(e => ({
    path: e.file,
    text: e.text,
    why: `package tests and lint: [${e.want.join(', ')}]`,
  }))
}

export const seam = {
  id: 'provenance',
  title: 'the provenance file: names verified, localEdits as ownership',
  run(ctx) {
    const ours = JSON.parse(ctx.old(ctx.provenancePath))
    const theirs = JSON.parse(ctx.now(PROVENANCE))
    const r = carryProvenance({
      ours,
      theirs,
      pinManifest: ctx.pinManifest,
      expected: ctx.expected,
      version: ctx.version,
      movedTo: ctx.movedTo,
      editedId: p => {
        const f = ctx.inventory?.files?.find(x => x.path === p)
        return f?.class === 'edited' ? f.id : null
      },
      appHas: p => ctx.old(p) !== null,
    })
    const text = formatJson(r.data)
    const writes = text === ctx.now(PROVENANCE) ? [] : [{ path: PROVENANCE, text, format: false }]
    const tiers = ctx.root ? tierWrites({ root: ctx.root, data: r.data, read: ctx.now }) : []
    for (const t of tiers) writes.push({ path: t.path, text: t.text, format: false })
    const notes = [
      ...(r.notes.length
        ? r.notes
        : [
            'the names and `replanted` are as the plant wrote them; nothing else of the app’s to carry',
          ]),
      ...tiers.map(t => `${t.path}: ${t.why}, as \`kit:own\` writes for the ownership`),
    ]
    const covers = ctx
      .carryIds('provenance')
      .filter(() => !r.leftovers.some(l => !l.key.startsWith('patch:')))
    return { writes, leftovers: r.leftovers, notes, covers }
  },
}
