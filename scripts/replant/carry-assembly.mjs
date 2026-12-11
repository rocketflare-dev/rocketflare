/**
 * The replant's assembly carry: the files where the app registers its own domains (`app.ts`,
 * `app-ui.ts`, `app-schema.ts`, `packages/shared/src/app.ts`, `apps/cli/src/app.ts`, and the
 * other assembly files the inventory tags). Design rule: taken whole when the kit's side is
 * unchanged from the pin to 1.0; else, when the app's lines are additive entries (an import, an
 * `export * from`, an element of an exported array) and the rest of the file is the kit's, those
 * entries are added to 1.0's file, parsed with `oxc-parser`; otherwise a proposal
 * (`git merge-file`, written beside the state, never into the tree) and an item. An entry the
 * app removed that 1.0 still has is an item, never a silent removal. A file whose only change of
 * registrations is the removal of the kit's examples (`examples remove`, which the plant made in
 * 1.0's tree too) is no item: 1.0's file is kept. Kit repository only.
 */
import { leftover, normWs, parseTs, sameText, splice, threeWay, unwrap } from './carry-lib.mjs'

export const ASSEMBLY = Object.freeze([
  'apps/web/src/app.ts',
  'apps/web/src/app-ui.ts',
  'apps/web/src/app-schema.ts',
  'packages/shared/src/app.ts',
  'packages/shared/src/units.ts',
  'apps/cli/src/app.ts',
  'apps/web/src/ui/main.tsx',
  'apps/web/src/units/server.ts',
  'apps/web/src/units/ui.ts',
])

/** The registrations of an assembly file: imports, `export *`, exported arrays, and the rest. */
export function assemblyOf(file, text) {
  const program = parseTs(file, text)
  const imports = []
  const exportAll = []
  const arrays = {}
  const masks = []
  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      imports.push({
        key: normWs(text.slice(stmt.start, stmt.end)),
        node: stmt,
        text: text.slice(stmt.start, stmt.end),
      })
      masks.push([stmt.start, stmt.end, ''])
    } else if (stmt.type === 'ExportAllDeclaration') {
      exportAll.push({
        key: normWs(text.slice(stmt.start, stmt.end)),
        node: stmt,
        text: text.slice(stmt.start, stmt.end),
      })
      masks.push([stmt.start, stmt.end, ''])
    } else {
      const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
      if (decl?.type !== 'VariableDeclaration') continue
      for (const d of decl.declarations) {
        const arr = unwrap(d.init)
        if (arr?.type !== 'ArrayExpression' || !d.id?.name) continue
        const elements = arr.elements.filter(Boolean).map(el => ({
          key: normWs(text.slice(el.start, el.end)),
          text: text.slice(el.start, el.end),
          node: el,
        }))
        arrays[d.id.name] = { node: arr, elements }
        masks.push([arr.start + 1, arr.end - 1, '‹›'])
      }
    }
  }
  return { imports, exportAll, arrays, skeleton: normWs(splice(text, masks)) }
}

/** The spellings an example id takes in code: `example-hr`, `exampleHr`, `example_hr`. */
export function exampleForms(id) {
  const camel = id.replace(/[-_]([a-z0-9])/g, (_, c) => c.toUpperCase())
  return [...new Set([id, camel, id.replaceAll('-', '_')])]
}

/**
 * One assembly file carried, pure: `{ text?, how, added, leftovers, proposal? }`. `how` is
 * `unchanged` (the app did not edit it), `whole` (the kit's side is unchanged: the app's file),
 * `examples` (the app only removed the kit's examples, as the plant did: 1.0's file),
 * `merged` (the app's entries added to 1.0's), or `proposal`. `examples` are the ids of the
 * pin's example surfaces.
 */
export function carryAssembly({ file, base, ours, theirs, examples = [] }) {
  const none = { how: 'unchanged', added: [], leftovers: [] }
  if (ours === null || ours === undefined || sameText(ours, base)) return none
  if (theirs === null || theirs === undefined) {
    return {
      how: 'proposal',
      added: [],
      leftovers: [leftover(file, file, `${file}: the app edited it and 1.x has no such file`)],
    }
  }
  if (base !== null && sameText(base, theirs))
    return { text: ours, how: 'whole', added: [], leftovers: [] }
  const proposal = () => {
    const p = threeWay({ base, ours, theirs })
    return {
      how: 'proposal',
      added: [],
      leftovers: [
        leftover(
          file,
          file,
          `${file}: the app's edit is not only added registrations, and 1.x changed the file: re-apply it (${p.conflicts ? `the proposal has ${p.conflicts} conflict(s)` : 'the proposal merged cleanly: check it, then take it'})`,
          null,
          {
            proposal: { path: file, text: p.text, conflicts: p.conflicts },
          }
        ),
      ],
    }
  }
  let O
  let P
  let N
  try {
    O = assemblyOf(file, ours)
    P = assemblyOf(file, base ?? '')
    N = assemblyOf(file, theirs)
  } catch {
    return proposal()
  }
  const keys = a => [
    ...a.imports.map(i => i.key),
    ...a.exportAll.map(i => i.key),
    ...Object.entries(a.arrays).flatMap(([name, arr]) =>
      arr.elements.map(e => `${name}: ${e.key}`)
    ),
  ]
  const forms = examples.flatMap(exampleForms)
  const ok = new Set(keys(O))
  const pk = new Set(keys(P))
  const gained = [...ok].filter(k => !pk.has(k))
  const lost = [...pk].filter(k => !ok.has(k))
  if (
    forms.length &&
    gained.length === 0 &&
    lost.length > 0 &&
    lost.every(k => forms.some(f => k.includes(f)))
  ) {
    return { text: theirs, how: 'examples', added: [], leftovers: [] }
  }
  if (O.skeleton !== P.skeleton) return proposal()
  const edits = []
  const added = []
  const leftovers = []
  const has = (list, key) => list.some(x => x.key === key)
  const newImports = O.imports.filter(i => !has(P.imports, i.key) && !has(N.imports, i.key))
  if (newImports.length) {
    const at = N.imports.at(-1)?.node.end ?? N.exportAll[0]?.node.start
    const text = newImports.map(i => i.text).join('\n')
    if (at === undefined) edits.push([0, 0, `${text}\n`])
    else edits.push([at, at, `\n${text}`])
    added.push(...newImports.map(i => i.text))
  }
  const newAll = O.exportAll.filter(i => !has(P.exportAll, i.key) && !has(N.exportAll, i.key))
  if (newAll.length) {
    const at = N.exportAll.at(-1)?.node.end ?? theirs.length
    edits.push([
      at,
      at,
      `${at === theirs.length && !theirs.endsWith('\n') ? '\n' : '\n'}${newAll.map(i => i.text).join('\n')}`,
    ])
    added.push(...newAll.map(i => i.text))
  }
  for (const [name, arr] of Object.entries(O.arrays)) {
    const fresh = arr.elements.filter(
      e =>
        !has(P.arrays[name]?.elements ?? [], e.key) && !has(N.arrays[name]?.elements ?? [], e.key)
    )
    if (!fresh.length) continue
    const target = N.arrays[name]
    if (!target) {
      leftovers.push(
        leftover(
          `array:${name}`,
          file,
          `${file}: 1.x has no \`${name}\` to add the app's ${fresh.map(e => e.text).join(', ')} to`
        )
      )
      continue
    }
    const last = target.elements.at(-1)
    const text = fresh.map(e => e.text).join(', ')
    if (last) edits.push([last.node.end, last.node.end, `, ${text}`])
    else edits.push([target.node.start + 1, target.node.start + 1, text])
    added.push(...fresh.map(e => `${name}: ${e.text}`))
  }
  const removed = [
    ...P.imports.filter(i => !has(O.imports, i.key) && has(N.imports, i.key)),
    ...P.exportAll.filter(i => !has(O.exportAll, i.key) && has(N.exportAll, i.key)),
    ...Object.entries(P.arrays).flatMap(([name, arr]) =>
      arr.elements
        .filter(
          e =>
            !has(O.arrays[name]?.elements ?? [], e.key) &&
            has(N.arrays[name]?.elements ?? [], e.key)
        )
        .map(e => ({ ...e, text: `${name}: ${e.text}` }))
    ),
  ]
  for (const r of removed) {
    leftovers.push(
      leftover(
        `removed:${r.key}`,
        file,
        `${file}: the app removed \`${r.text}\`, which 1.x still has: remove it (with what it registers) if the app means to`
      )
    )
  }
  return { text: edits.length ? splice(theirs, edits) : theirs, how: 'merged', added, leftovers }
}

export const seam = {
  id: 'assembly',
  title: 'the assembly files: the app’s own domain registrations',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    const covers = []
    for (const file of ASSEMBLY) {
      const r = carryAssembly({
        file,
        base: ctx.pin(file),
        ours: ctx.old(file),
        theirs: ctx.now(file),
        examples: (ctx.pinManifest?.surfaces ?? [])
          .filter(s => s.kind === 'example')
          .map(s => s.id),
      })
      if (r.how === 'unchanged') continue
      const id = ctx.inventoryId(file)
      if (r.text !== undefined && r.text !== ctx.now(file))
        writes.push({ path: file, text: r.text })
      if (r.how === 'whole')
        notes.push(`${file}: the app's, taken whole (the kit's side is unchanged since the pin)`)
      if (r.how === 'examples')
        notes.push(`${file}: the app only removed the kit's examples, as the plant did: 1.x's kept`)
      if (r.how === 'merged') notes.push(`${file}: added ${r.added.join('; ') || 'nothing'}`)
      leftovers.push(...r.leftovers.map(l => ({ ...l, ...(id ? { inventory: id } : {}) })))
      if (id && r.leftovers.length === 0) covers.push(id)
    }
    if (notes.length === 0 && leftovers.length === 0)
      notes.push('the app registered nothing in the assembly files')
    return { writes, leftovers, notes, covers }
  },
}
