/**
 * Adding one of the kit's examples to a checkout — `pnpm examples add` (`../../bin/examples.mjs`).
 *
 * An example the kit ships in `packages/kit-examples` is a surface with `copyFrom` and a `wiring`
 * recipe. Adding it COPIES it into the app's tree as the app's own domain (`./example-copies.mjs`:
 * every file to its mirror root, the package's cross-root specifiers rewritten to the app's), then
 * inserts its wiring — the import and the entry in each of the app's lists — with `insertEdit`,
 * the counterpart of the `applyEdit` that `remove` runs over the same recipe. After that the copy
 * is the app's code: no upgrade touches it, and it keeps its `example-*` ids and tables.
 *
 * The plan refuses whole: an unknown id, a required surface the checkout lacks (a removed optional
 * feature), a destination file the app already holds, a file the copy cannot place, a list that
 * is not on disk. A surface it `requires` that is itself an example not yet added is added first.
 *
 * Pure apart from reading and writing under the root it is handed; the command runs the recipe's
 * `run` commands and the formatter.
 */
import fs from 'node:fs'
import path from 'node:path'
import { containedPath } from '../repository/repo-paths.mjs'
import { exampleCopy } from './example-copies.mjs'
import {
  insertEdit,
  isCopied,
  namesOf,
  recipeProblems,
  requiredBy,
  translateEdit,
} from './internal/examples-lib.mjs'

/** The examples `add` can copy, in manifest order. */
export const addableSurfaces = manifest => (manifest?.surfaces ?? []).filter(isCopied)

const present = (root, surface) =>
  typeof surface?.anchor === 'string' && fs.existsSync(path.join(root, surface.anchor))

/** The app's eval package, where an example's `evals` root lands: absent once `feature-evals` was removed. */
export const EVALS_DIR = 'apps/evals'

/**
 * What adding the requested examples would do, nothing written. `request` is `{ ids, all }`.
 * `ids` is every example added, each after the ones it requires (`pulled` the ones added only
 * because another needs them); `already` the requested ones present; `copies` the files written
 * (`{ from, to, root, text }`); `skippedEvals` the eval files left out, the app having no
 * `apps/evals`; `writes` the lists edited (`before`, `after`, what each edit added);
 * `run` the commands after; `steps` what is left for a person.
 */
export function planAdd(root, manifest, request) {
  const surfaces = manifest?.surfaces ?? []
  const byId = new Map(surfaces.map(s => [s.id, s]))
  const addable = addableSurfaces(manifest)
  const refused = []
  const already = []
  const order = []
  const pulled = []
  const requested = request.all ? addable.map(s => s.id) : [...(request.ids ?? [])]

  /** Add `id` after what it requires; `by` is the example that needs it, when it was not asked for. */
  const visit = (id, by, seen) => {
    const s = byId.get(id)
    if (!s || !isCopied(s)) {
      if (by)
        refused.push(`'${by}' needs '${id}', which this checkout does not know: it cannot be added`)
      else
        refused.push(
          `'${id}' is not an example add can copy (${addable.map(a => a.id).join(', ') || 'none'})`
        )
      return
    }
    if (order.includes(id) || seen.has(id)) return
    if (present(root, s)) {
      if (!by) already.push(id)
      return
    }
    seen.add(id)
    for (const need of requiredBy(s)) {
      const r = byId.get(need)
      if (r && isCopied(r)) visit(need, id, seen)
      else if (!r || !present(root, r))
        refused.push(
          `'${id}' needs ${need}, which this checkout does not have${r?.kind === 'optional-feature' ? ' (an optional feature removed from it: bring it back first)' : ''}`
        )
    }
    order.push(id)
    if (by) pulled.push(id)
  }
  for (const id of requested) visit(id, null, new Set())

  const names = namesOf(manifest)
  const adding = order.map(id => byId.get(id))
  const copies = []
  // An example's eval suites only where the app runs evals: without `apps/evals` they are left out.
  const hasEvals = fs.existsSync(path.join(root, EVALS_DIR))
  const skippedEvals = []
  for (const s of adding) {
    refused.push(...recipeProblems(s))
    const copy = exampleCopy(root, s, names)
    refused.push(...copy.problems)
    for (const file of copy.files) {
      if (file.root === 'evals' && !hasEvals) skippedEvals.push(file.to)
      else copies.push(file)
    }
  }
  const taken = copies.filter(c => fs.existsSync(path.join(root, c.to))).map(c => c.to)
  if (taken.length) {
    refused.push(
      `the app already holds ${taken.length} file${taken.length === 1 ? '' : 's'} the copy would write: ${taken.slice(0, 5).join(', ')}${taken.length > 5 ? ', …' : ''} — remove or rename them first (an app domain of the same id is not replaced)`
    )
  }

  const byFile = new Map()
  for (const s of adding) {
    for (const raw of s.wiring?.edits ?? []) {
      const edit = translateEdit(raw, names)
      if (!byFile.has(edit.file)) byFile.set(edit.file, [])
      byFile.get(edit.file).push({ surface: s.id, edit })
    }
  }
  const writes = []
  for (const [file, edits] of byFile) {
    const abs = path.join(root, file)
    if (!fs.existsSync(abs)) {
      refused.push(`${file} is not on disk: the list ${edits[0].surface} is wired into`)
      continue
    }
    const before = fs.readFileSync(abs, 'utf8')
    let text = before
    const results = []
    try {
      for (const e of edits) {
        const r = insertEdit(file, text, e.edit)
        text = r.text
        results.push({ ...e, added: r.added })
      }
    } catch (error) {
      refused.push(error instanceof Error ? error.message : String(error))
      continue
    }
    writes.push({ file, before, after: text, results })
  }
  return {
    ids: order,
    pulled,
    already,
    refused,
    copies,
    skippedEvals,
    writes,
    run: [...new Set(adding.flatMap(s => s.wiring?.run ?? []))],
    steps: [...new Set(adding.flatMap(s => s.wiring?.steps ?? []))],
  }
}

/** The migration name the plan proposes. */
export const addMigrationName = plan => `add-${plan.ids.join('-')}`.slice(0, 60)

/** The plan as the person reads it. `applied` = after `--apply` (the follow-ups only). */
export function renderAddPlan(plan, { applied = false, verbose = false } = {}) {
  const out = []
  if (plan.refused.length) {
    out.push('Refused — nothing written:', ...plan.refused.map(r => `  ✖ ${r}`), '')
    return `${out.join('\n')}\n`
  }
  if (plan.ids.length === 0) {
    out.push('Nothing to add.')
    if (plan.already.length) out.push(`Already added: ${plan.already.join(', ')}`)
    return `${out.join('\n')}\n`
  }
  out.push(`${applied ? 'Added' : 'Add'} ${plan.ids.join(', ')}`, '')
  if (plan.pulled.length) out.push(`(${plan.pulled.join(', ')}: needed by the others)`, '')
  if (plan.already.length) out.push(`Already added: ${plan.already.join(', ')}`, '')
  if (plan.skippedEvals?.length) {
    out.push(
      `Leaves out ${plan.skippedEvals.length} eval file${plan.skippedEvals.length === 1 ? '' : 's'}: this app has no ${EVALS_DIR} (feature-evals removed)`,
      ''
    )
  }
  if (!applied) {
    out.push(`Copies (${plan.copies.length} files, the app’s own code from then on)`)
    const roots = new Map()
    for (const c of plan.copies) {
      // Every mirror root is four segments deep: apps/web/src/<id>, packages/shared/src/<id>, …
      const dir = c.to.split('/').slice(0, 4).join('/')
      roots.set(dir, (roots.get(dir) ?? 0) + 1)
    }
    if (verbose) for (const c of plan.copies) out.push(`  ${c.from} → ${c.to}`)
    else for (const [dir, n] of roots) out.push(`  ${dir}/  (${n} file${n === 1 ? '' : 's'})`)
    out.push('')
    if (plan.writes.length) {
      out.push('Wires them into')
      for (const w of plan.writes) {
        const added = w.results.filter(r => r.added.length)
        const had = w.results.length - added.length
        if (!verbose) {
          out.push(
            `  ${w.file} — ${added.length} line${added.length === 1 ? '' : 's'}${had ? `, ${had} already there` : ''}`
          )
          continue
        }
        out.push(`  ${w.file}`)
        for (const r of w.results)
          out.push(`    ${r.added.length ? r.added.join(', ') : '(already there)'}`)
      }
      out.push('')
    }
    if (plan.run.length) {
      out.push('Then runs')
      for (const c of plan.run) out.push(`  ${c}`)
      out.push('')
    }
  }
  out.push('Then, by hand')
  let n = 1
  out.push(
    `  ${n++}. pnpm db:generate --name ${addMigrationName(plan)}   # read the SQL: the example's tables`,
    `  ${n++}. pnpm db:migrate`
  )
  for (const s of plan.steps) out.push(`  ${n++}. ${s}`)
  out.push(`  ${n++}. pnpm gate`)
  if (!applied) out.push('', 'Nothing written. Re-run with --apply to add them.')
  return `${out.join('\n')}\n`
}

/** Write a plan: the copies, then the lists. Returns every file written. */
export function writeAdd(root, plan) {
  if (plan.refused.length) throw new Error(`the plan was refused: ${plan.refused[0]}`)
  const written = []
  for (const c of plan.copies) {
    const abs = containedPath(root, c.to)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, c.text, { flag: 'wx' })
    written.push(c.to)
  }
  for (const w of plan.writes) {
    if (w.after === w.before) continue
    fs.writeFileSync(containedPath(root, w.file), w.after)
    written.push(w.file)
  }
  return written
}
