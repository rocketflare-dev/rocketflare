/**
 * The replant's toml carry: `apps/web/wrangler.toml` and `wrangler.staging.toml`. The app's
 * tomls are the truth for VALUES (its worker and resource names, ids, routes, vars, crons and the
 * bindings it added); 1.0's are the truth for SHAPE (their comments, the keys 1.0 added with their
 * defaults, such as `NO_INDEX` and `EMAIL_SENDER`). Each file is a three-way merge by key
 * (`mergeKeyed`): base the kit's toml at the pin in the app's names, ours the app's, theirs the
 * planted 1.0 toml. A clash (the app and 1.0 changed the same key differently) keeps the app's
 * value and becomes an item; so does a value the app set that 1.0 no longer declares. The two
 * results are checked to parse as TOML. Kit repository only.
 *
 * Two rules beyond the three-way merge, both from a real 0.x upgrade:
 *
 * - **`[vars]` are the app's, every one.** A var the app left at the pin's value (the kit's
 *   tagline, its login art) keeps the app's value where 1.0 changed the default, and a var the app
 *   removed stays removed (`mergeKeyed`'s `appValues`): the app's branding never turns into 1.0's.
 * - **The crons 1.0's toml declares stay.** The app's crons are carried (its own and its plugins'),
 *   but an expression 1.0's toml declares that the app's lacks (the app moved the kit's hourly
 *   sweep from :16) is put back, with an item: the kit's units run on 1.0's expressions
 *   (`units.test.ts` holds every unit cron to the tomls), and moving one is an edit of that unit.
 */
import { leftover, mergeKeyed, TOML } from './carry-lib.mjs'

/** A toml block whose every value is the app's: `[vars]`, and an environment's. */
export const appValueBlock = key => /(?:^|\.)vars$/.test(key ?? '')

/** The `[triggers] crons` of a toml text, or [] when it has none or does not parse. */
export function cronsOf(text) {
  try {
    return TOML.parse(text ?? '').triggers?.crons ?? []
  } catch {
    return []
  }
}

/**
 * Put back into `text` each cron of `theirs` (1.0's toml) that `text` lacks: the line 1.0 writes
 * for it (its comment kept), before the close of `text`'s `crons = [ … ]`. `{ text, restored }`.
 */
export function restoreCrons(text, theirs) {
  const have = cronsOf(text)
  const missing = cronsOf(theirs).filter(c => !have.includes(c))
  if (!missing.length) return { text, restored: [] }
  const lines = text.split('\n')
  const open = lines.findIndex(l => /^\s*crons\s*=\s*\[/.test(l))
  if (open === -1 || /\]/.test(lines[open].replace(/#.*$/, ''))) return { text, restored: [] }
  const close = lines.findIndex((l, i) => i > open && /^\s*\]/.test(l))
  if (close === -1) return { text, restored: [] }
  const theirLines = theirs.split('\n')
  const added = missing.map(
    c => theirLines.find(l => l.includes(JSON.stringify(c))) ?? `  ${JSON.stringify(c)},`
  )
  lines.splice(close, 0, ...added)
  const out = lines.join('\n')
  return cronsOf(out).length === have.length + missing.length
    ? { text: out, restored: missing }
    : { text, restored: [] }
}

export const TOMLS = Object.freeze(['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'])
/** The Env type wrangler generates from the toml. */
export const TYPES = 'apps/web/worker-configuration.d.ts'

/** One toml: `{ text, report, problem? }` (`problem`: the result does not parse). */
export function carryToml({ base, ours, theirs }) {
  const r = mergeKeyed({ base, ours, theirs }, 'toml', { appValues: appValueBlock })
  let problem = null
  try {
    TOML.parse(r.text)
  } catch (err) {
    problem = err.message.split('\n')[0]
  }
  if (problem) return { text: r.text, report: r, problem, restored: [] }
  const crons = restoreCrons(r.text, theirs)
  return { text: crons.text, report: r, problem, restored: crons.restored }
}

/** The vars both tomls declare after the carry that neither the pin's nor 1.0's declares. */
function varsOf(text) {
  try {
    return Object.keys(TOML.parse(text ?? '').vars ?? {})
  } catch {
    return []
  }
}

export const seam = {
  id: 'tomls',
  title: 'the two wrangler tomls, merged onto 1.x’s shape',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    let shapeChanged = false
    for (const file of TOMLS) {
      const ours = ctx.old(file)
      const theirs = ctx.now(file)
      if (ours === null) {
        leftovers.push(
          leftover(
            `missing:${file}`,
            file,
            `the app has no ${file}: 1.x's is kept as planted; set its names and ids by hand`
          )
        )
        continue
      }
      if (theirs === null) {
        writes.push({ path: file, text: ours, format: false })
        continue
      }
      const { text, report, problem, restored } = carryToml({ base: ctx.pin(file), ours, theirs })
      if (problem) {
        leftovers.push(
          leftover(
            `parse:${file}`,
            file,
            `the merged ${file} is not valid TOML (${problem}): kept 1.x's as planted; merge it by hand`,
            text
          )
        )
        continue
      }
      if (text !== theirs) writes.push({ path: file, text, format: false })
      if (report.added.length || report.removed.length) shapeChanged = true
      const said = []
      if (report.added.length) said.push(`added ${report.added.join(', ')}`)
      if (report.changed.length) said.push(`set ${report.changed.join(', ')}`)
      if (report.removed.length) said.push(`removed ${report.removed.join(', ')}`)
      if (report.fresh.length) said.push(`new in 1.x, with its default: ${report.fresh.join(', ')}`)
      if (report.held.length) {
        said.push(`the app's value kept over 1.x's new default: ${report.held.join(', ')}`)
      }
      if (restored.length) {
        const own = cronsOf(ours).filter(c => !cronsOf(theirs).includes(c))
        leftovers.push(
          leftover(
            `crons:${file}`,
            file,
            `${file}: the app's crons lack ${restored.join(', ')}, which 1.x's toml declares; put back, because a kit unit runs on it (units.test.ts holds every unit cron to both tomls). The app's own crons are kept${own.length ? ` (${own.join(', ')})` : ''}. Close with --nothing if that is right; to run the kit's task at the app's minute instead, edit the package file that schedules it directly (kit-agents' \`scheduledTasks\`)`
          )
        )
      }
      notes.push(`${file}: ${said.join('; ') || 'nothing of the app’s to apply'}`)
      for (const c of report.conflicts) {
        leftovers.push(
          leftover(
            `conflict:${file}:${c.name}`,
            file,
            `${file} ${c.name}: the app and 1.x both changed it; kept ${c.kept === 'ours' ? 'the app’s' : '1.x’s'} — check it`,
            `the kit at the pin: ${c.base ?? '(absent)'}\nthe app: ${c.ours ?? '(removed)'}\n1.0: ${c.theirs ?? '(absent)'}`
          )
        )
      }
      for (const k of report.kept) {
        leftovers.push(
          leftover(
            `dropped:${file}:${k}`,
            file,
            `${file} ${k}: the app set it and 1.x no longer declares it; kept — remove it if 1.x's config no longer reads it`
          )
        )
      }
    }
    // Vars the app added: 1.0's config reads none of them, which is right for the app's own code.
    const added = varsOf(ctx.old(TOMLS[0])).filter(
      v => !varsOf(ctx.pin(TOMLS[0])).includes(v) && !varsOf(ctx.now(TOMLS[0])).includes(v)
    )
    if (added.length) notes.push(`the app's own vars, carried: ${added.join(', ')}`)
    // The Env type is generated from the toml by wrangler, which a pure seam does not run.
    if (shapeChanged) {
      leftovers.push(
        leftover(
          'types',
          [TYPES],
          `the app's vars and bindings are in the tomls, not yet in ${TYPES}: run \`pnpm web types\` in the worktree and commit it (the gate's typecheck regenerates it too, leaving it changed)`
        )
      )
    }
    return { writes, leftovers, notes, covers: ctx.carryIds('tomls') }
  },
}
