/**
 * `pnpm plugin convert <id>`, the assembly: a tree plugin of the older shape (`scaffold.mounts`)
 * has an engine that imports its scaffold, its server unit naming the scaffold's routers in
 * `mounts` and its UI unit the scaffold's pages. A package's engine may not import the scaffold,
 * so the composition turns around (`@rocketflare/kit-sdk/assembly`): the scaffold gains one file
 * per half, `apps/web/src/plugins/<id>/server.ts` (`withRoutes`) and `…/ui.ts` (`withPages`), each
 * importing the engine's unit and attaching what the engine named, and the barrel lines import
 * those files.
 *
 * The move is mechanical and done only where it is safe, half by half:
 *
 * - the engine's import of its mount (`scaffold.mounts.server` / `.ui`) goes, and with it every
 *   slot of the unit that names what it imported: `mounts`, `publicMounts`, `extensions` (server);
 *   `routes`, `nav`, `settingsTabs`, `homeLinks`, `homeCards`, `header` (UI). An array slot that
 *   mixes engine entries and scaffold ones is split (the engine keeps its own: a protocol router
 *   stays engine); any other slot moves whole, getters and comments included;
 * - the unit is renamed `<id>Engine` / `<id>UiEngine`, and the assembly exports the barrel's name
 *   for it, so every reader of the barrels is unchanged. Engine files that imported the unit read
 *   the new name; scaffold files that imported it import the assembly;
 * - what the moved slots name besides the mount (a gate, a constant) is imported into the
 *   assembly by the package subpath that exports it, or as it was for a library or a kit module;
 * - the mount itself: a file that only re-exports (`api/mount.ts`) is deleted and the assembly
 *   imports the routers from where they live; a file that defines its pages (`ui/routes.ts`) is
 *   folded into the assembly and deleted. Either stays, imported by the assembly, when another
 *   file still imports it.
 *
 * A half is left as it was, with an `assembly` item naming why, when a mount name is used outside
 * those slots, a moved slot names something only the engine declares, or what it imports is not
 * exported by the package. Nothing here touches the disk: `planAssembly` returns the edits and
 * `./plan.mjs` folds them into its writes.
 */

import path from 'node:path'
import { parseSync } from 'oxc-parser'
import {
  applyReplacements,
  relativeSpecifier,
  specifierLiterals,
} from '../../repository/specifiers.mjs'
import { barrelExportName } from '../internal/plugin-lib.mjs'
import { assemblyOf } from '../plugin-sort.mjs'
import { pluginTrees } from './places.mjs'
import { subpathOfPackageFile } from './rules.mjs'

const posix = path.posix
const CODE = /\.(?:[cm]?[jt]sx?)$/
const stem = file => file.replace(/\.[cm]?[jt]sx?$/, '')

/** The unit's slots an assembly fills, by half; those whose value may be split entry by entry. */
export const ASSEMBLY_SLOTS = Object.freeze({
  server: ['mounts', 'publicMounts', 'extensions'],
  ui: ['routes', 'nav', 'settingsTabs', 'homeLinks', 'homeCards', 'header'],
})
const SPLITTABLE = new Set(['mounts', 'publicMounts', 'routes', 'nav', 'homeLinks', 'homeCards'])

/** Each half: where its engine lands in the package, its helper and the package subpath. */
const HALVES = Object.freeze({
  server: {
    engine: 'src/server',
    helper: 'withRoutes',
    from: '@rocketflare/kit-sdk/assembly',
    subpath: 'server',
    title: 'SERVER ASSEMBLY',
    what: 'routes',
  },
  ui: {
    engine: 'src/ui/index',
    helper: 'withPages',
    from: '@rocketflare/kit-sdk/ui-wiring',
    subpath: 'ui',
    title: 'UI ASSEMBLY',
    what: 'pages',
  },
})

/** The name the engine's unit takes once the assembly holds the barrel's name. */
export function engineUnitName(kind, id) {
  const unit = barrelExportName(kind, id)
  return kind === 'server' ? unit.replace(/Server$/, 'Engine') : `${unit}Engine`
}

/** Where the assembly file of a half lives in the app. */
export const assemblyPath = (kind, id) => `${pluginTrees(id).web}${kind}.ts`

class Unsafe extends Error {}

// ---------------------------------------------------------------- reading a module

function parse(file, text) {
  const r = parseSync(file, text, { sourceType: 'module' })
  if (r.errors.length > 0) throw new Unsafe(`${file} does not parse: ${r.errors[0].message}`)
  return r
}

/**
 * Every identifier REFERENCE under `node` (not a property key, a member's property name or an
 * import's binding), as `{ name, start, end }`.
 */
function references(node) {
  const out = []
  const visit = (n, parent, key) => {
    if (!n || typeof n.type !== 'string') return
    if (n.type === 'Identifier' || n.type === 'JSXIdentifier') {
      const isKey =
        (parent?.type === 'Property' && key === 'key' && !parent.computed && !parent.shorthand) ||
        ((parent?.type === 'MemberExpression' || parent?.type === 'JSXMemberExpression') &&
          key === 'property' &&
          !parent.computed) ||
        (parent?.type === 'MethodDefinition' && key === 'key') ||
        (parent?.type === 'JSXAttribute' && key === 'name') ||
        (parent?.type === 'TSPropertySignature' && key === 'key') ||
        parent?.type === 'ImportSpecifier' ||
        parent?.type === 'ImportDefaultSpecifier' ||
        parent?.type === 'ImportNamespaceSpecifier' ||
        (parent?.type === 'ExportSpecifier' && key === 'exported')
      // A JSX tag in lower case is an element, not a reference.
      const element = n.type === 'JSXIdentifier' && /^[a-z]/.test(n.name)
      if (!isKey && !element) out.push({ name: n.name, start: n.start, end: n.end })
    }
    for (const k of Object.keys(n)) {
      if (k === 'parent') continue
      const v = n[k]
      if (Array.isArray(v)) for (const c of v) visit(c, n, k)
      else if (v && typeof v === 'object') visit(v, n, k)
    }
  }
  visit(node, null, null)
  return out
}

/** The names a module declares at its top level (not its imports). */
function topLevelNames(program) {
  const names = new Set()
  const add = id => {
    if (id?.type === 'Identifier') names.add(id.name)
    else if (id?.type === 'ObjectPattern')
      for (const p of id.properties) add(p.type === 'RestElement' ? p.argument : p.value)
    else if (id?.type === 'ArrayPattern') for (const e of id.elements) add(e)
  }
  for (const s of program.body) {
    const d =
      s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration'
        ? s.declaration
        : s
    if (!d) continue
    if (d.type === 'VariableDeclaration') for (const v of d.declarations) add(v.id)
    else if (d.id?.type === 'Identifier') names.add(d.id.name)
  }
  return names
}

/** The position just past the comma after `pos` (whitespace and comments skipped), else `pos`. */
function pastComma(text, pos, comments) {
  let i = pos
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i += 1
    const c = comments.find(c => c.start === i)
    if (!c) break
    i = c.end
  }
  return text[i] === ',' ? i + 1 : pos
}

/** Each item of a list (an object's properties, an array's elements) with the span it owns. */
function spans(items, open, text, comments) {
  return items.map((item, i) => ({
    item,
    start: i === 0 ? open + 1 : pastComma(text, items[i - 1].end, comments),
    end: pastComma(text, item.end, comments),
  }))
}

const unwrap = n =>
  n &&
  (n.type === 'TSSatisfiesExpression' ||
    n.type === 'TSAsExpression' ||
    n.type === 'ParenthesizedExpression')
    ? unwrap(n.expression)
    : n

const within = (pos, ranges) => ranges.some(r => pos >= r.start && pos < r.end)

/** `import { a, type B as C } from 'x'` for the entries given. */
function importLine(source, entries, wholeIsType = false) {
  const names = entries.map(e => {
    const n = e.imported === e.local ? e.local : `${e.imported} as ${e.local}`
    return e.type && !wholeIsType ? `type ${n}` : n
  })
  return `import${wholeIsType ? ' type' : ''} { ${names.join(', ')} } from '${source}'`
}

/** The span of an import declaration with the `//` lines straight above it and its newline. */
function declarationSpan(text, decl) {
  let start = decl.start
  for (;;) {
    const lineStart = text.lastIndexOf('\n', start - 2) + 1
    const line = text.slice(lineStart, start).trim()
    if (start === 0 || !line.startsWith('//')) break
    start = lineStart
  }
  let end = decl.end
  if (text[end] === '\n') end += 1
  return { start, end }
}

// ---------------------------------------------------------------- one half

/**
 * The plan for one half: `{ kind, file, text, engineFrom, engineText, unit, engine, mount,
 * mountRemoved, mountInlined, removedSpecifiers }`, or null when the engine imports no mount.
 * Throws `Unsafe` with the reason when the half cannot be assembled safely.
 */
function planHalf(kind, ctx) {
  const { id, manifest, placed, texts, packageName, subpaths, probeFrom } = ctx
  const half = HALVES[kind]
  const mount = manifest?.scaffold?.mounts?.[kind]
  if (typeof mount !== 'string') return null
  const pkgDir = `packages/plugin-${id}`
  const engine = placed.find(
    p => p.role === 'engine' && p.to && stem(p.to) === `${pkgDir}/${half.engine}`
  )
  if (!engine) return null
  const text = texts.get(engine.from)
  if (typeof text !== 'string') return null
  const { program, comments } = parse(engine.from, text)
  const imports = program.body.filter(s => s.type === 'ImportDeclaration')
  const mountDecls = imports.filter(d => probeFrom(engine.from, d.source.value) === mount)
  if (mountDecls.length === 0) return null

  // What the engine imports from its mount, by local name.
  const fromMount = new Map()
  for (const d of mountDecls) {
    for (const s of d.specifiers) {
      if (s.type !== 'ImportSpecifier')
        throw new Unsafe(`${engine.from} imports ${mount} whole (a default or namespace import)`)
      fromMount.set(s.local.name, {
        imported: s.imported.name ?? s.imported.value,
        local: s.local.name,
        type: d.importKind === 'type' || s.importKind === 'type',
      })
    }
  }

  // The unit: `export const <barrel name> = { … }`.
  const unit = barrelExportName(kind, id)
  let declarator = null
  for (const s of program.body) {
    if (s.type !== 'ExportNamedDeclaration' || s.declaration?.type !== 'VariableDeclaration')
      continue
    for (const v of s.declaration.declarations) if (v.id?.name === unit) declarator = v
  }
  const object = unwrap(declarator?.init)
  if (object?.type !== 'ObjectExpression')
    throw new Unsafe(`${engine.from} does not export \`${unit}\` as an object literal`)

  const slots = ASSEMBLY_SLOTS[kind]
  const removals = []
  const moved = []
  const movedNodes = []
  const slotsGone = new Set()
  const usesMount = node => references(node).some(r => fromMount.has(r.name))
  for (const span of spans(object.properties, object.start, text, comments)) {
    const prop = span.item
    if (prop.type !== 'Property') {
      if (usesMount(prop)) throw new Unsafe(`\`${unit}\` spreads what its mount exports`)
      continue
    }
    if (!usesMount(prop.value)) continue
    const key = prop.computed ? null : (prop.key.name ?? prop.key.value)
    if (!slots.includes(key))
      throw new Unsafe(
        `\`${unit}\`'s \`${key ?? '[computed]'}\` names the mount, and is not a slot \`${half.helper}\` fills`
      )
    const array = prop.value.type === 'ArrayExpression' ? prop.value : null
    const kept =
      array && SPLITTABLE.has(key) && prop.kind === 'init' && !prop.method
        ? array.elements.filter(e => e && !usesMount(e))
        : []
    if (array && kept.length > 0) {
      const els = spans(array.elements, array.start, text, comments)
      const taken = els.filter(e => e.item && usesMount(e.item))
      for (const e of taken) removals.push({ start: e.start, end: e.end })
      moved.push(`${key}: [${taken.map(e => text.slice(e.item.start, e.item.end)).join(', ')}]`)
      movedNodes.push(...taken.map(e => e.item))
      continue
    }
    removals.push({ start: span.start, end: span.end })
    moved.push(text.slice(span.start, prop.end).trim())
    movedNodes.push(prop)
    slotsGone.add(key)
  }
  if (moved.length === 0)
    throw new Unsafe(
      `\`${unit}\` names nothing its mount exports in a slot \`${half.helper}\` fills`
    )

  // The engine passing a mount name on (`export { GUARD }`, or `export { GUARD } from './routes'`):
  // the assembly exports it instead, so the statement goes — unless another file of the plugin
  // imports that name from the engine.
  const reexported = []
  const reexportDecls = []
  for (const s of program.body) {
    if (s.type !== 'ExportNamedDeclaration' || s.declaration) continue
    if (s.source) {
      if (probeFrom(engine.from, s.source.value) !== mount) continue
      reexportDecls.push(s)
      for (const e of s.specifiers) {
        const local = e.local.name ?? e.local.value
        const exported = e.exported.name ?? e.exported.value
        if (exported !== local)
          throw new Unsafe(`${engine.from} re-exports \`${local}\` under another name`)
        if (!fromMount.has(local))
          fromMount.set(local, {
            imported: local,
            local,
            type: s.exportKind === 'type' || e.exportKind === 'type',
          })
        reexported.push(local)
      }
      removals.push({ ...declarationSpan(text, s), text: '' })
      continue
    }
    const names = s.specifiers.map(e => e.local.name ?? e.local.value)
    if (!names.some(n => fromMount.has(n))) continue
    if (!names.every(n => fromMount.has(n)))
      throw new Unsafe(`${engine.from} re-exports its mount's names with its own in one statement`)
    for (const e of s.specifiers) {
      const local = e.local.name ?? e.local.value
      const exported = e.exported.name ?? e.exported.value
      if (exported !== fromMount.get(local).imported)
        throw new Unsafe(`${engine.from} re-exports \`${local}\` under another name`)
      reexported.push(local)
    }
    removals.push({ ...declarationSpan(text, s), text: '' })
  }
  if (reexported.length > 0) {
    const readers = engineReaders(reexported, engine, ctx, `${ctx.packageName}/${half.subpath}`)
    if (readers.length > 0)
      throw new Unsafe(
        `${readers.join(', ')} import${readers.length === 1 ? 's' : ''} what ${engine.from} re-exports from its mount`
      )
  }

  // Every other use of a mount name stays in the engine: the half cannot turn around.
  const all = references(program).filter(
    r => !mountDecls.some(d => r.start >= d.start && r.end <= d.end)
  )
  const stray = all.filter(r => fromMount.has(r.name) && !within(r.start, removals))
  if (stray.length > 0)
    throw new Unsafe(
      `${engine.from} uses ${[...new Set(stray.map(r => `\`${r.name}\``))].join(', ')} outside the slots \`${half.helper}\` fills`
    )

  // What the moved slots name besides the mount: imported into the assembly, or unsafe.
  const own = topLevelNames(program)
  const engineImports = new Map()
  for (const d of imports) {
    if (mountDecls.includes(d)) continue
    for (const s of d.specifiers) engineImports.set(s.local.name, { decl: d, spec: s })
  }
  const carried = new Map()
  for (const r of movedNodes.flatMap(references)) {
    if (fromMount.has(r.name) || carried.has(r.name)) continue
    const hit = engineImports.get(r.name)
    if (hit) {
      carried.set(r.name, hit)
      continue
    }
    if (own.has(r.name))
      throw new Unsafe(`a moved slot names \`${r.name}\`, which only the engine declares`)
  }
  const carriedBySource = new Map()
  for (const [name, { decl, spec }] of carried) {
    if (spec.type !== 'ImportSpecifier')
      throw new Unsafe(`a moved slot names \`${name}\`, a default or namespace import`)
    const source = engineSourceForScaffold(decl.source.value, engine, ctx)
    if (!source)
      throw new Unsafe(
        `a moved slot names \`${name}\`, from ${decl.source.value}, which the package does not export`
      )
    if (!carriedBySource.has(source)) carriedBySource.set(source, [])
    carriedBySource.get(source).push({
      imported: spec.imported.name ?? spec.imported.value,
      local: name,
      type: decl.importKind === 'type' || spec.importKind === 'type',
    })
  }

  // The engine's edits: the slots out, the mount import out, carried imports it no longer uses
  // out, the unit renamed, and a UI unit with no `routes` typed without them.
  const engineName = engineUnitName(kind, id)
  const edits = [...removals.map(r => ({ ...r, text: '' }))]
  const removedSpecifiers = mountDecls.map(d => d.source.value)
  for (const d of mountDecls) edits.push({ ...declarationSpan(text, d), text: '' })
  const stillUsed = name => all.some(r => r.name === name && !within(r.start, removals))
  for (const d of imports) {
    if (mountDecls.includes(d)) continue
    const drop = d.specifiers.filter(s => carried.has(s.local.name) && !stillUsed(s.local.name))
    if (drop.length === 0) continue
    const keep = d.specifiers.filter(s => !drop.includes(s))
    if (keep.length === 0) {
      edits.push({ ...declarationSpan(text, d), text: '' })
      continue
    }
    if (keep.some(s => s.type !== 'ImportSpecifier')) continue
    edits.push({
      start: d.start,
      end: d.end,
      text: importLine(
        d.source.value,
        keep.map(s => ({
          imported: s.imported.name ?? s.imported.value,
          local: s.local.name,
          type: s.importKind === 'type',
        })),
        d.importKind === 'type'
      ),
    })
  }
  for (const r of all) {
    if (r.name === unit && !within(r.start, removals))
      edits.push({ start: r.start, end: r.end, text: engineName })
  }
  edits.push({ start: declarator.id.start, end: declarator.id.end, text: engineName })
  const init = declarator.init
  if (kind === 'ui' && slotsGone.has('routes') && init.type === 'TSSatisfiesExpression') {
    const t = init.typeAnnotation
    edits.push({
      start: t.start,
      end: t.end,
      text: `Omit<${text.slice(t.start, t.end)}, 'routes'>`,
    })
  }
  const engineText = applyReplacements(text, dedupe(edits))

  // The mount: inlined, read through, or imported as it is.
  const file = assemblyPath(kind, id)
  const others = mountImporters(mount, ctx, {
    engine,
    mountDecls: [...mountDecls, ...reexportDecls],
  })
  const mountText = texts.get(mount)
  const mountParsed = typeof mountText === 'string' ? parse(mount, mountText) : null
  const reexports = mountParsed ? pureReexports(mountParsed.program) : null
  const lines = []
  let body = ''
  let mountComment = null
  let mountRemoved = false
  let mountInlined = false
  const aliased = [...fromMount.values()].some(m => m.imported !== m.local)
  if (others.length === 0 && reexports) {
    // A file of re-exports: import each name from where it lives.
    const bySource = new Map()
    for (const m of fromMount.values()) {
      const r = reexports.get(m.imported)
      if (!r) throw new Unsafe(`${mount} does not re-export \`${m.imported}\``)
      const target = posix.join(posix.dirname(mount), r.source)
      const spec = rebase(file, target)
      if (!bySource.has(spec)) bySource.set(spec, [])
      bySource.get(spec).push({ imported: r.local, local: m.local, type: m.type || r.type })
    }
    for (const [spec, entries] of bySource) lines.push(importLine(spec, entries))
    mountRemoved = true
  } else if (others.length === 0 && mountParsed && !aliased) {
    // A file that defines what it exports: folded in, its relative imports rebased.
    const declared = topLevelNames(mountParsed.program)
    const clash = [unit, engineName, half.helper, ...carried.keys()].find(n => declared.has(n))
    const missing = [...fromMount.keys()].find(n => !declared.has(n))
    if (!clash && !missing) {
      const lead = mountParsed.comments.find(
        c => c.type === 'Block' && mountText.slice(0, c.start).trim() === ''
      )
      if (lead?.value.startsWith('*')) mountComment = lead.value
      const reps = []
      if (lead) reps.push({ start: 0, end: lead.end, text: '' })
      for (const lit of specifierLiterals(mount, mountText)) {
        if (!lit.value.startsWith('.')) continue
        const literal = mountText.slice(lit.start, lit.end)
        const target = posix.join(posix.dirname(mount), lit.value)
        reps.push({
          start: lit.start,
          end: lit.end,
          text: `${literal[0]}${rebase(file, target)}${literal[literal.length - 1]}`,
        })
      }
      body = applyReplacements(mountText, reps).trim()
      const inlinedImports = new Set(
        mountParsed.program.body
          .filter(s => s.type === 'ImportDeclaration')
          .flatMap(d => d.specifiers.map(s => s.local.name))
      )
      for (const [source, entries] of carriedBySource) {
        const left = entries.filter(e => !inlinedImports.has(e.local))
        if (left.length > 0) carriedBySource.set(source, left)
        else carriedBySource.delete(source)
      }
      mountRemoved = true
      mountInlined = true
    }
  }
  if (!mountRemoved) {
    lines.push(importLine(relativeSpecifier(file, mount, './x'), [...fromMount.values()]))
  }
  // What the engine passed on, the assembly exports (a folded-in mount already does).
  if (reexported.length > 0 && !mountInlined) lines.push(`export { ${reexported.join(', ')} }`)
  const head = [
    `import { ${half.helper} } from '${half.from}'`,
    `import { ${engineName} } from '${packageName}/${half.subpath}'`,
    ...[...carriedBySource].map(([source, entries]) => importLine(source, entries)),
    ...lines,
  ]
  const text2 = [
    header(kind, { id, mount, mountComment, mountRemoved, mountInlined }),
    head.join('\n'),
    ...(body ? ['', body] : []),
    '',
    `export const ${unit} = ${half.helper}(${engineName}, {`,
    ...moved.map(m => `  ${m},`),
    '})',
    '',
  ].join('\n')

  // Files that imported the unit: the engine's read the new name, the scaffold's the assembly.
  const renamed = renameUnitImports({ kind, unit, engineName, file, engine, ctx })
  return {
    kind,
    file,
    text: text2,
    engineFrom: engine.from,
    engineText,
    unit,
    engine: engineName,
    mount,
    mountRemoved,
    mountInlined,
    removedSpecifiers,
    renamed,
    subpaths,
  }
}

/** Edits sorted, the identical ones (a rename met twice) once. */
function dedupe(edits) {
  const seen = new Set()
  return edits.filter(e => {
    const key = `${e.start}:${e.end}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** `target` (an app path, extension or not) as a specifier from `file`. */
function rebase(file, target) {
  const rel = posix.relative(posix.dirname(file), posix.normalize(target))
  return rel.startsWith('.') ? rel : `./${rel}`
}

/** `{ name → { local, source, type } }` when every statement re-exports by name, else null. */
function pureReexports(program) {
  if (program.body.length === 0) return null
  const out = new Map()
  for (const s of program.body) {
    if (s.type !== 'ExportNamedDeclaration' || !s.source || s.declaration) return null
    for (const e of s.specifiers) {
      out.set(e.exported.name ?? e.exported.value, {
        local: e.local.name ?? e.local.value,
        source: s.source.value,
        type: s.exportKind === 'type' || e.exportKind === 'type',
      })
    }
  }
  return out
}

/**
 * The specifier the scaffold's assembly imports an engine import by: the package subpath that
 * exports the file a relative one names (resolved from the engine's place in the package), a
 * bare one as it is; null for a package file no subpath exports.
 */
function engineSourceForScaffold(spec, engine, { placed, packageName, subpaths }) {
  if (!spec.startsWith('.')) return spec
  const target = posix.normalize(posix.join(posix.dirname(engine.to), spec))
  const hit = placed.find(
    p => p.to && (stem(p.to) === stem(target) || stem(p.to) === `${stem(target)}/index`)
  )
  if (hit?.role !== 'engine') return null
  const sub = subpathOfPackageFile(
    hit.to.slice(hit.to.indexOf('/', 'packages/'.length) + 1),
    subpaths
  )
  return sub ? `${packageName}/${sub}` : null
}

/** The plugin's files that import one of `names` from the engine's file (or its package subpath). */
function engineReaders(names, engine, { placed, texts, probeFrom }, subpathSpec) {
  const out = []
  for (const p of placed) {
    if (p === engine || !CODE.test(p.from)) continue
    const text = texts.get(p.from)
    if (typeof text !== 'string' || !names.some(n => text.includes(n))) continue
    let program
    try {
      program = parse(p.from, text).program
    } catch {
      continue
    }
    const reads = program.body.some(
      s =>
        (s.type === 'ImportDeclaration' || (s.type === 'ExportNamedDeclaration' && s.source)) &&
        (s.source.value === subpathSpec || probeFrom(p.from, s.source.value) === engine.from) &&
        s.specifiers.some(x =>
          names.includes(
            s.type === 'ImportDeclaration'
              ? (x.imported?.name ?? x.imported?.value)
              : (x.local.name ?? x.local.value)
          )
        )
    )
    if (reads) out.push(p.from)
  }
  return out
}

/** The plugin's files (other than the engine's mount imports) that import `mount`. */
function mountImporters(mount, { placed, texts, probeFrom }, { engine, mountDecls }) {
  const out = []
  for (const p of placed) {
    if (p.from === mount || !CODE.test(p.from)) continue
    const text = texts.get(p.from)
    if (typeof text !== 'string') continue
    let lits
    try {
      lits = specifierLiterals(p.from, text)
    } catch {
      continue
    }
    for (const lit of lits) {
      if (p === engine && mountDecls.some(d => lit.start >= d.start && lit.end <= d.end)) continue
      if (probeFrom(p.from, lit.value) === mount) out.push(p.from)
    }
  }
  return [...new Set(out)]
}

/**
 * Files that import the unit by its old name: an engine file (or an engine test) reads the
 * engine's new name, a scaffold file imports the assembly instead (it exports the old name). A
 * scaffold import naming more than the unit from the engine's subpath is left, as an item.
 * `{ texts: Map<from, text>, left: [{ file, line, specifier, detail }] }`.
 */
function renameUnitImports({ kind, unit, engineName, file, engine, ctx }) {
  const { placed, texts, packageName } = ctx
  const subpathSpec = `${packageName}/${HALVES[kind].subpath}`
  const out = new Map()
  const left = []
  for (const p of placed) {
    if (p === engine || !CODE.test(p.from)) continue
    const text = texts.get(p.from)
    if (typeof text !== 'string' || !text.includes(unit)) continue
    let program
    try {
      program = parse(p.from, text).program
    } catch {
      continue
    }
    const decls = program.body.filter(
      s =>
        s.type === 'ImportDeclaration' &&
        s.specifiers.some(x => x.type === 'ImportSpecifier' && x.local.name === unit)
    )
    if (decls.length === 0) continue
    const engineSide = p.role === 'engine' || p.role === 'engine-test'
    const reps = []
    for (const d of decls) {
      const spec = d.source.value
      const isEngine = engineSide
        ? spec.startsWith('.') &&
          stem(posix.normalize(posix.join(posix.dirname(p.to), spec))).replace(/\/index$/, '') ===
            stem(engine.to).replace(/\/index$/, '')
        : spec === subpathSpec
      if (!isEngine) continue
      if (engineSide) {
        const slot = new RegExp(
          `\\b${unit}\\.(${[...ASSEMBLY_SLOTS.server, ...ASSEMBLY_SLOTS.ui].join('|')})\\b`
        ).exec(text)
        if (slot && p.role === 'engine-test')
          left.push({
            file: p.from,
            line: text.slice(0, slot.index).split('\n').length,
            specifier: spec,
            detail: `reads \`${unit}.${slot[1]}\`, which the assembly now attaches: the test belongs to the scaffold (\`scaffold.tests\`), importing \`${unit}\` from ${file}`,
          })
        for (const s of d.specifiers) {
          if (s.type === 'ImportSpecifier' && s.local.name === unit)
            reps.push({
              start: s.start,
              end: s.end,
              text: `${engineName} as ${unit}`,
            })
        }
        continue
      }
      if (d.specifiers.length !== 1) {
        left.push({
          file: p.from,
          line: text.slice(0, d.start).split('\n').length,
          specifier: spec,
          detail: `imports \`${unit}\` with other names from ${spec}: import \`${unit}\` from the assembly (${file})`,
        })
        continue
      }
      const literal = text.slice(d.source.start, d.source.end)
      reps.push({
        start: d.source.start,
        end: d.source.end,
        text: `${literal[0]}${relativeSpecifier(p.from, file, './x')}${literal[literal.length - 1]}`,
      })
    }
    if (reps.length > 0) {
      // An engine file keeps its local name through an alias: every use is unchanged.
      out.set(p.from, applyReplacements(text, dedupe(reps)))
    }
  }
  return { texts: out, left }
}

/** The assembly file's opening comment. */
function header(kind, { id, mount, mountComment, mountRemoved, mountInlined }) {
  const half = HALVES[kind]
  const lines = [
    '/**',
    ` * \`${id}\` — the ${half.title} (\`plugin.json\` \`scaffold.assembly.${kind}\`), written by`,
    ` * \`pnpm plugin convert\`: the engine's unit (the package's \`./${half.subpath}\`, which names no`,
    ` * ${half.what}) with the scaffold's ${half.what} attached by \`${half.helper}\`. The ${kind === 'ui' ? 'UI' : 'server'} barrel`,
    ' * imports this file. It is scaffold: an app may change what it attaches here, and the engine',
    ' * never imports it back.',
  ]
  if (kind === 'ui')
    lines.push(
      ' *',
      ' * It ships in the MAIN bundle: wiring only, every page through `lazy(() => import(…))`.'
    )
  if (mountInlined && mountComment) {
    lines.push(' *', ` * From \`${mount}\`, which it replaces:`, ' *')
    for (const l of mountComment
      .replace(/^\*/, '')
      .split('\n')
      .map(l => l.replace(/^\s*\*? ?/, ''))
      .join('\n')
      .trim()
      .split('\n'))
      lines.push(l ? ` * ${l}` : ' *')
  } else if (mountRemoved) {
    lines.push(' *', ' * It replaces the mount the engine imported before:', ` * \`${mount}\`.`)
  }
  lines.push(' */')
  return lines.join('\n')
}

// ---------------------------------------------------------------- the plan

/**
 * The assembly for tree plugin `id`, given the plan's placed files and rewritten texts.
 * `probeFrom(importerFrom, specifier)` resolves a specifier as written at the importer's place in
 * the app to the app file it names (null when none). Returns
 * `{ halves, assembly, texts, added, removed, resolved, left }`:
 *
 * - `halves`: each half written, `{ kind, file, engine, unit, mount, mountRemoved, mountInlined }`;
 * - `assembly`: the `scaffold.assembly` to declare (the CLI's scaffold entry beside the halves);
 * - `texts`: `Map<from, text>`, the files changed (the engines and the unit's importers);
 * - `added`: the new scaffold files, `{ from, to, role: 'scaffold', text }`;
 * - `removed`: the mounts deleted;
 * - `resolved`: `{ file, specifier }` of the `engine-imports-scaffold` items now settled;
 * - `left`: `assembly` items for what could not be done, with the reason.
 */
export function planAssembly(ctx) {
  const { id, manifest, placed } = ctx
  const result = {
    halves: [],
    assembly: {},
    texts: new Map(),
    added: [],
    removed: [],
    resolved: [],
    left: [],
  }
  if (assemblyOf(manifest).length > 0) return result
  const pkgDir = `packages/plugin-${id}`
  for (const kind of ['server', 'ui']) {
    let h
    try {
      h = planHalf(kind, ctx)
    } catch (error) {
      if (!(error instanceof Unsafe)) throw error
      result.left.push({
        file: manifest?.scaffold?.mounts?.[kind] ?? `${kind} half`,
        to: null,
        kind: 'assembly',
        line: 1,
        specifier: '',
        detail: `the ${kind} half was left as it was: ${error.message}`,
      })
      continue
    }
    if (!h) continue
    if (placed.some(p => p.from === h.file)) {
      result.left.push({
        file: h.file,
        to: null,
        kind: 'assembly',
        line: 1,
        specifier: '',
        detail: `the ${kind} half was left as it was: ${h.file} is already a file of the plugin`,
      })
      continue
    }
    result.halves.push({
      kind,
      file: h.file,
      engine: h.engine,
      unit: h.unit,
      mount: h.mount,
      mountRemoved: h.mountRemoved,
      mountInlined: h.mountInlined,
    })
    result.assembly[kind] = h.file
    result.texts.set(h.engineFrom, h.engineText)
    for (const [from, text] of h.renamed.texts) result.texts.set(from, text)
    for (const l of h.renamed.left) result.left.push({ ...l, to: null, kind: 'assembly' })
    result.added.push({
      from: h.file,
      to: `${pkgDir}/scaffold/${h.file}`,
      role: 'scaffold',
      text: h.text,
    })
    if (h.mountRemoved) result.removed.push(h.mount)
    for (const specifier of h.removedSpecifiers)
      result.resolved.push({ file: h.engineFrom, specifier })
  }
  if (result.halves.length > 0) {
    // The CLI's scaffold entry, when its whole tree is scaffold, is the third assembly file.
    const cliRoot = pluginTrees(id).cli
    const cli = placed.find(
      p =>
        p.role === 'scaffold' &&
        p.from.startsWith(cliRoot) &&
        /^index\.tsx?$/.test(p.from.slice(cliRoot.length))
    )
    if (cli) result.assembly.cli = cli.from
  }
  return result
}
