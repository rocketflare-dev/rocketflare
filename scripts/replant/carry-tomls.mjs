/**
 * The replant's toml carry: `apps/web/wrangler.toml` and `wrangler.staging.toml`. The app's
 * tomls are the truth for VALUES (its worker and resource names, ids, routes, vars, crons and the
 * bindings it added); 1.0's are the truth for SHAPE (their comments, the keys 1.0 added with their
 * defaults, such as `NO_INDEX` and `EMAIL_SENDER`). Each file is a three-way merge by key
 * (`mergeKeyed`): base the kit's toml at the pin in the app's names, ours the app's, theirs the
 * planted 1.0 toml. A clash (the app and 1.0 changed the same key differently) keeps the app's
 * value and becomes an item; so does a value the app set that 1.0 no longer declares. The two
 * results are checked to parse as TOML. Kit repository only.
 */
import { leftover, mergeKeyed, TOML } from './carry-lib.mjs'

export const TOMLS = Object.freeze(['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'])
/** The Env type wrangler generates from the toml. */
export const TYPES = 'apps/web/worker-configuration.d.ts'

/** One toml: `{ text, report, problem? }` (`problem`: the result does not parse). */
export function carryToml({ base, ours, theirs }) {
  const r = mergeKeyed({ base, ours, theirs }, 'toml')
  let problem = null
  try {
    TOML.parse(r.text)
  } catch (err) {
    problem = err.message.split('\n')[0]
  }
  return { text: r.text, report: r, problem }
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
  title: 'the two wrangler tomls, merged onto 1.0’s shape',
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
            `the app has no ${file}: 1.0's is kept as planted; set its names and ids by hand`
          )
        )
        continue
      }
      if (theirs === null) {
        writes.push({ path: file, text: ours, format: false })
        continue
      }
      const { text, report, problem } = carryToml({ base: ctx.pin(file), ours, theirs })
      if (problem) {
        leftovers.push(
          leftover(
            `parse:${file}`,
            file,
            `the merged ${file} is not valid TOML (${problem}): kept 1.0's as planted; merge it by hand`,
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
      if (report.fresh.length) said.push(`new in 1.0, with its default: ${report.fresh.join(', ')}`)
      notes.push(`${file}: ${said.join('; ') || 'nothing of the app’s to apply'}`)
      for (const c of report.conflicts) {
        leftovers.push(
          leftover(
            `conflict:${file}:${c.name}`,
            file,
            `${file} ${c.name}: the app and 1.0 both changed it; kept ${c.kept === 'ours' ? 'the app’s' : '1.0’s'} — check it`,
            `the kit at the pin: ${c.base ?? '(absent)'}\nthe app: ${c.ours ?? '(removed)'}\n1.0: ${c.theirs ?? '(absent)'}`
          )
        )
      }
      for (const k of report.kept) {
        leftovers.push(
          leftover(
            `dropped:${file}:${k}`,
            file,
            `${file} ${k}: the app set it and 1.0 no longer declares it; kept — remove it if 1.0's config no longer reads it`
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
