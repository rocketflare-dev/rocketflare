/**
 * The kit SDK's reference: one Markdown file per public subpath of `@rocketflare/kit-sdk`
 * (`docs/kit-sdk/<subpath>.md`), giving each export its signature and the first sentence of its
 * docblock, and each interface or object type its members, so a builder looks a name up without
 * reading the source.
 *
 *     node packages/kit-tools/bin/plugin-api-doc.mjs    writes these files with `docs/plugin-api.md`
 *
 * **Which names.** The subpaths are the package's `exports`; the names under each are what
 * `module-exports.mjs` lists for the subpath's file (the same names the ledger rows hold), each
 * followed through its re-exports to the file that declares it. Signatures are the declaration's
 * own source text, read with `oxc-parser`: no type checker, so an inferred type is not spelled out.
 *
 * **Inherited members.** An interface that extends another, or a type alias that names one
 * (`PluginAgent = AgentDefinition<…>`), lists the other's members too, unless the other is itself
 * an SDK export: then it links to that entry. So every member a builder can reach is on a page.
 *
 * Deterministic: the order is the package's `exports`, then each subpath's names by name, each
 * interface's members in source order. Pure apart from reading files.
 */

import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { createExportReader } from '../../repository/module-exports.mjs'
import { resolveSpecifier } from '../internal/surface.mjs'
import { firstSentence } from '../plugin-surface.mjs'

export const SDK_PACKAGE_DIR = 'packages/kit-sdk'
export const SDK_REFERENCE_DIR = 'docs/kit-sdk'

/** Past this many characters a type or a value is cut, ending in `…`. */
const TYPE_MAX = 400
/** A generated file stays under this many bytes: a longer subpath continues in `<slug>-2.md`. */
const PAGE_MAX = 24_000
const PROBES = ['', '.ts', '.tsx', '.d.ts', '.mts', '/index.ts', '/index.tsx', '/index.d.ts']

/**
 * `[[file, text]]`, each file relative to `root`: one page per public subpath of the package at
 * `packageDir`. Writes nothing.
 */
export function sdkReferenceOutputs(
  root,
  { packageDir = SDK_PACKAGE_DIR, outDir = SDK_REFERENCE_DIR, resolve = resolveSpecifier } = {}
) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, packageDir, 'package.json'), 'utf8'))
  const reader = createExportReader({ repoRoot: root, resolve })
  const files = createFileReader(root, resolve, reader)

  const subpaths = Object.entries(pkg.exports ?? {})
    .filter(([key, target]) => key.startsWith('./') && typeof target === 'string')
    .map(([key, target]) => ({
      key,
      slug: key.slice(2),
      import: `${pkg.name}/${key.slice(2)}`,
      file: path.posix.join(packageDir, target.replace(/^\.\//, '')),
    }))

  // Every SDK name and the subpath that renders it first, so a page links rather than repeats.
  const index = new Map()
  const exportsBySubpath = new Map()
  for (const sub of subpaths) {
    const list = reader.exportsOf(sub.file)
    exportsBySubpath.set(sub.key, list)
    for (const e of list) {
      const key = `${e.file}#${e.name}`
      if (!index.has(key)) index.set(key, sub.slug)
    }
  }

  const rendered = subpaths.map(sub => {
    const { head, chunks } = renderSubpath({
      sub,
      list: exportsBySubpath.get(sub.key),
      files,
      index,
    })
    return { sub, head, parts: packParts(sub.slug, outDir, head, chunks) }
  })
  const where = new Map()
  for (const r of rendered) assignAnchors(r.parts, where)
  const pages = rendered.flatMap(r => renderParts(r.sub, r.head, r.parts, where))
  const entries = locateEntries(rendered, pages)
  const outputs = [...pages, [`${outDir}/llms.txt`, renderIndex(pkg.name, outDir, entries)]]
  const kitMd = path.join(root, KIT_MD)
  if (fs.existsSync(kitMd)) {
    const chosen = chosenNames(root, pkg.name, entries)
    const block = withIndexBlock(fs.readFileSync(kitMd, 'utf8'), pkg.name, outDir, entries, chosen)
    if (block !== null) outputs.push([KIT_MD, block])
  }
  return outputs
}

// ---- the index -----------------------------------------------------------------------------------

/** The always-loaded guidance file that carries the short index between these markers. */
export const KIT_MD = 'KIT.md'
export const INDEX_BEGIN = '<!-- BEGIN:kit-sdk-index -->'
export const INDEX_END = '<!-- END:kit-sdk-index -->'

/**
 * Every export with where its section is: `{ name, kind, summary, page, from, to }`, `page` the
 * file's stem (`ai`, `ai-2`), `from`/`to` its heading's line and the line before the next one.
 */
function locateEntries(rendered, pages) {
  const text = new Map(pages)
  const out = []
  for (const r of rendered) {
    for (const part of r.parts) {
      const lines = text.get(part.file).split('\n')
      const page = path.posix.basename(part.file, '.md')
      let at = 0
      const found = []
      for (const chunk of part.chunks) {
        while (at < lines.length && lines[at] !== `## ${chunk.name}`) at++
        found.push({ chunk, from: at + 1 })
        at++
      }
      found.forEach(({ chunk, from }, i) => {
        const next = found[i + 1]?.from ?? lines.length
        const to = next - 1
        out.push({ name: chunk.name, kind: chunk.kind, summary: chunk.summary, page, from, to })
      })
    }
  }
  return out
}

/** Where the units a builder copies live: their imports of the SDK pick the block's names. */
const UNIT_SOURCE_DIRS = ['apps/web/src', 'apps/cli/src']
const UNIT_PACKAGE_DIR = 'packages'
/** The guidance a builder reads: a name it tells them to use is in the block too. */
const GUIDANCE = [
  '.claude/rules/kit',
  '.claude/skills/rf-how-do-i',
  'apps/web/src/plugins/KIT.md',
  KIT_MD,
]

function filesUnder(root, rel, test) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) return []
  if (fs.statSync(abs).isFile()) return test(rel) ? [rel] : []
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter(d => d.name !== 'node_modules' && !d.name.startsWith('.'))
    .flatMap(d => filesUnder(root, path.posix.join(rel, d.name), test))
}

/**
 * The names the `KIT.md` block shows, as `<page stem>\0<name>`: every SDK name a unit in this tree
 * imports (the example domains, the reference plugins, the scaffold), and every one the guidance
 * names in backticks. Nothing ranked, nothing counted: a name nobody uses or recommends is still
 * one grep away in `llms.txt`. The block itself is left out of the scan, so it never feeds itself.
 */
function chosenNames(root, pkgName, entries) {
  const pagesOf = new Map()
  for (const e of entries) {
    const stem = e.page.replace(/-\d+$/, '')
    pagesOf.set(e.name, new Set([...(pagesOf.get(e.name) ?? []), stem]))
  }
  const chosen = new Set()
  const code = f => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)
  const plugins = fs.existsSync(path.join(root, UNIT_PACKAGE_DIR))
    ? fs
        .readdirSync(path.join(root, UNIT_PACKAGE_DIR))
        .filter(d => d.startsWith('plugin-'))
        .map(d => `${UNIT_PACKAGE_DIR}/${d}/src`)
    : []
  const imports = new RegExp(
    `import\\s+(?:type\\s+)?\\{([^}]*)\\}\\s+from\\s+'${pkgName}/([\\w-]+)'`,
    'g'
  )
  for (const file of [...UNIT_SOURCE_DIRS, ...plugins].flatMap(d => filesUnder(root, d, code))) {
    for (const [, names, sub] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(imports)) {
      for (const raw of names.split(',')) {
        const name = raw
          .replace(/^\s*type\s+/, '')
          .split(/\s+as\s+/)[0]
          .trim()
        if (name && pagesOf.get(name)?.has(sub)) chosen.add(`${sub}\0${name}`)
      }
    }
  }
  const md = f => f.endsWith('.md')
  for (const file of GUIDANCE.flatMap(d => filesUnder(root, d, md))) {
    let text = fs.readFileSync(path.join(root, file), 'utf8')
    const begin = text.indexOf(INDEX_BEGIN)
    const end = text.indexOf(INDEX_END)
    if (begin !== -1 && end > begin) text = text.slice(0, begin) + text.slice(end)
    for (const [, name] of text.matchAll(/`([A-Za-z_$][\w$]*)/g)) {
      for (const stem of pagesOf.get(name) ?? []) chosen.add(`${stem}\0${name}`)
    }
  }
  return chosen
}

/**
 * `llms.txt`: one line per export, `<name> <page>:<from>-<to> <kind> — <first sentence>`. The root
 * and the `.md` are said once, so a line is short and a grep for a name is the whole answer.
 */
function renderIndex(pkgName, outDir, entries) {
  return `${[
    `# ${pkgName}: every export`,
    '',
    `Generated. Do not edit. A location is \`<page>:<from>-<to>\`: lines of \`${outDir}/<page>.md\`.`,
    `Find a name, then read its lines: \`grep -w <Name> ${outDir}/llms.txt\`, then \`sed -n '<from>,<to>p' ${outDir}/<page>.md\`.`,
    '',
    ...entries.map(
      e => `${e.name} ${e.page}:${e.from}-${e.to} ${e.kind}${e.summary ? ` — ${e.summary}` : ''}`
    ),
  ].join('\n')}\n`
}

/**
 * `kitMd` with its index block rewritten, or null when it has no markers (an app may drop them).
 * One line per page, the root said once: `|ai:{PluginAgent,agentCtx,AgentCtx}`. `chosen` holds
 * `<page stem>\0<name>` (`chosenNames`).
 */
export function withIndexBlock(kitMd, pkgName, outDir, entries, chosen) {
  const begin = kitMd.indexOf(INDEX_BEGIN)
  const end = kitMd.indexOf(INDEX_END)
  if (begin === -1 || end < begin) return null
  const byPage = new Map()
  for (const e of entries) {
    const stem = e.page.replace(/-\d+$/, '')
    if (!chosen.has(`${stem}\0${e.name}`)) continue
    const list = byPage.get(stem) ?? []
    if (!list.includes(e.name)) list.push(e.name)
    byPage.set(stem, list)
  }
  const lines = [...byPage].map(([page, names]) => `|${page}:{${names.join(',')}}`)
  const block = [
    INDEX_BEGIN,
    `\`${pkgName}\`: the names units import and the guides name, by subpath (generated). Every export, with its lines: \`grep -w <Name> ${outDir}/llms.txt\``,
    '',
    '```',
    `|root: ${outDir}`,
    ...lines,
    '```',
  ].join('\n')
  return `${kitMd.slice(0, begin)}${block}\n${kitMd.slice(end)}`
}

// ---- reading declarations ----------------------------------------------------------------------

function createFileReader(root, resolve, reader) {
  const cache = new Map()

  function load(file) {
    const cached = cache.get(file)
    if (cached) return cached
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    const result = parseSync(file, source, { sourceType: 'module' })
    if (result.errors.length > 0)
      throw new Error(`${file}: ${result.errors.map(e => e.message).join('; ')}`)
    const comments = result.comments.filter(c => c.type === 'Block' && c.value.startsWith('*'))
    const decls = new Map()
    const imports = new Map()
    const add = (name, entry) => {
      if (!name) return
      if (!decls.has(name)) decls.set(name, [])
      decls.get(name).push(entry)
    }
    for (const statement of result.program.body) {
      if (statement.type === 'ImportDeclaration') {
        for (const s of statement.specifiers ?? []) {
          if (s.type === 'ImportSpecifier')
            imports.set(s.local.name, {
              from: statement.source.value,
              imported: nameOf(s.imported),
            })
        }
        continue
      }
      let node = statement
      if (statement.type === 'ExportNamedDeclaration') node = statement.declaration
      if (statement.type === 'ExportDefaultDeclaration') node = statement.declaration
      if (!node) continue
      const docAt = statement.start
      if (node.type === 'VariableDeclaration') {
        for (const d of node.declarations)
          if (d.id.type === 'Identifier') add(d.id.name, { node: d, docAt, variable: node })
        continue
      }
      const name = node.id?.type === 'Identifier' ? node.id.name : null
      add(name, { node, docAt })
      if (statement.type === 'ExportDefaultDeclaration') add('default', { node, docAt })
    }
    const parsed = { file, source, comments, decls, imports }
    cache.set(file, parsed)
    return parsed
  }

  /** The `/** … *\/` that ends just before `pos`, with only whitespace between, or null. */
  function docBefore(parsed, pos) {
    let found = null
    for (const c of parsed.comments) {
      if (c.end > pos) break
      if (/^\s*$/.test(parsed.source.slice(c.end, pos))) found = c
    }
    return found ? summarise(found.value) : ''
  }

  /** Where `name`, as `file` sees it, is declared: `{ parsed, entries }` or null. */
  function lookup(file, name) {
    const parsed = load(file)
    const entries = parsed.decls.get(name)
    if (entries) return { parsed, entries, name }
    const imported = parsed.imports.get(name)
    if (!imported) return null
    const modulePath = resolve(file, imported.from)
    if (!modulePath) return null
    const target = PROBES.map(p => `${modulePath}${p}`).find(c => {
      const abs = path.join(root, c)
      return fs.existsSync(abs) && fs.statSync(abs).isFile()
    })
    if (!target) return null
    const found = reader.resolveExport(target, imported.imported)
    if (!found || found.kind === 'external') return null
    return lookup(found.file, imported.imported)
  }

  return { load, docBefore, lookup }
}

/** The first sentence of a docblock's prose, one line; `**Deprecated.**` leads when tagged so. */
function summarise(value) {
  const lines = value
    .slice(1)
    .split('\n')
    .map(l => l.replace(/^\s*\*\s?/, ''))
  const tag = lines.findIndex(l => /^\s*@/.test(l))
  const prose = (tag < 0 ? lines : lines.slice(0, tag)).join('\n')
  const deprecated = lines.find(l => /^\s*@deprecated\b/.test(l))
  let text = sentence(prose)
  if (deprecated) {
    const why = deprecated.replace(/^\s*@deprecated\s*/, '').trim()
    text = `**Deprecated.** ${why || text}`.trim()
  }
  return text.replace(/\{@link\s+([^}|\s]+)(?:\s*\|\s*([^}]+))?\}/g, (_, a, b) => b ?? a)
}

/**
 * The first sentence of `prose`, on one line: up to a `.` or `:` followed by a space or the end,
 * outside inline code and parentheses and not in `e.g.` or `i.e.`. A colon ends it with a full stop.
 */
function sentence(prose) {
  const text = prose.replace(/\s+/g, ' ').trim()
  const end = respectParens => {
    let inCode = false
    let depth = 0
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      if (ch === '`') inCode = !inCode
      if (inCode) continue
      if (ch === '(') depth++
      if (ch === ')') depth = Math.max(0, depth - 1)
      if (ch !== '.' && ch !== ':') continue
      if (respectParens && depth > 0) continue
      if (i + 1 < text.length && text[i + 1] !== ' ') continue
      if (/(^|\W)(e\.g|i\.e)$/.test(text.slice(0, i))) continue
      return i
    }
    return -1
  }
  // An unclosed `(` would swallow the rest: then a stop inside parentheses counts too.
  const at = [end(true), end(false)].find(i => i >= 0)
  return at === undefined ? text : `${text.slice(0, at)}.`
}

// ---- signatures --------------------------------------------------------------------------------

const oneLine = text => text.replace(/\s+/g, ' ').trim()
const cut = text => (text.length > TYPE_MAX ? `${text.slice(0, TYPE_MAX).trimEnd()} …` : text)

/** A declaration's signature lines, `null` members for a shape with none to list. */
function describeDeclaration(parsed, entries) {
  const { source } = parsed
  const text = (a, b) => source.slice(a, b)
  const first = entries[0].node
  switch (first.type) {
    case 'FunctionDeclaration':
    case 'TSDeclareFunction': {
      const overloads = entries.filter(e => e.node.type === 'TSDeclareFunction')
      const shown = overloads.length > 0 ? overloads : entries.slice(0, 1)
      return {
        kind: 'function',
        signature: shown.map(e =>
          oneLine(text(e.node.start, e.node.body ? e.node.body.start : e.node.end)).replace(
            /;$/,
            ''
          )
        ),
      }
    }
    case 'TSInterfaceDeclaration':
      return {
        kind: 'interface',
        signature: [oneLine(text(first.start, first.body.start))],
        interfaces: entries.map(e => e.node),
      }
    case 'TSTypeAliasDeclaration': {
      const body = first.typeAnnotation
      if (body.type === 'TSTypeLiteral') {
        return {
          kind: 'type',
          signature: [`${oneLine(text(first.start, body.start))} { … }`],
          literal: body,
        }
      }
      return {
        kind: 'type',
        signature: [cut(oneLine(text(first.start, first.end)).replace(/;$/, ''))],
        alias: body,
      }
    }
    case 'ClassDeclaration':
      return {
        kind: 'class',
        signature: [oneLine(text(first.start, first.body.start))],
        klass: first,
      }
    case 'TSEnumDeclaration':
      return { kind: 'enum', signature: [cut(oneLine(text(first.start, first.end)))] }
    case 'VariableDeclarator':
      return { kind: 'const', signature: [constSignature(parsed, entries[0])] }
    default:
      return { kind: 'value', signature: [] }
  }
}

function constSignature(parsed, entry) {
  const { node, variable } = entry
  const { source } = parsed
  const word = variable.kind
  const id = source.slice(node.id.start, node.id.end)
  if (node.id.typeAnnotation) return cut(oneLine(`${word} ${id}`))
  const init = node.init
  if (!init) return `${word} ${id}`
  let value = init
  let suffix = ''
  if (init.type === 'TSAsExpression' || init.type === 'TSSatisfiesExpression') {
    value = init.expression
    const op = init.type === 'TSAsExpression' ? 'as' : 'satisfies'
    suffix = ` ${op} ${oneLine(source.slice(init.typeAnnotation.start, init.typeAnnotation.end))}`
  }
  let shown
  if (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression') {
    shown = `${oneLine(source.slice(value.start, value.body.start))} …`
  } else if (value.type === 'CallExpression') {
    shown = `${oneLine(source.slice(value.callee.start, value.callee.end))}(…)`
  } else if (value.type === 'ObjectExpression') {
    shown = '{ … }'
  } else if (value.type === 'ArrayExpression') {
    shown = '[ … ]'
  } else {
    const raw = oneLine(source.slice(value.start, value.end))
    shown = raw.length <= 80 ? raw : '…'
  }
  return cut(`${word} ${id} = ${shown}${suffix}`)
}

/** `[{ text, doc }]` for an interface body's or a type literal's members, in source order. */
function membersOf(parsed, nodes, docBefore) {
  const { source } = parsed
  const out = []
  for (const m of nodes) {
    if (m.type === 'TSConstructSignatureDeclaration') continue
    let text
    let ref = null
    if (m.type === 'TSPropertySignature') {
      const t = m.typeAnnotation?.typeAnnotation
      if (t?.type === 'TSTypeReference' && t.typeName.type === 'Identifier') ref = t.typeName.name
      const key = source.slice(m.key.start, m.key.end)
      const name = m.computed ? `[${key}]` : key
      const type = m.typeAnnotation
        ? source.slice(m.typeAnnotation.typeAnnotation.start, m.typeAnnotation.typeAnnotation.end)
        : 'unknown'
      text = `${m.readonly ? 'readonly ' : ''}${name}${m.optional ? '?' : ''}: ${type}`
    } else if (m.type === 'TSMethodSignature') {
      const key = source.slice(m.key.start, m.key.end)
      const name = m.computed ? `[${key}]` : key
      const rest = source.slice(m.computed ? source.indexOf(']', m.key.end) + 1 : m.key.end, m.end)
      text = `${name}${rest}`
    } else {
      text = source.slice(m.start, m.end)
    }
    out.push({
      name: m.key ? source.slice(m.key.start, m.key.end) : null,
      text: cut(oneLine(text).replace(/[;,]$/, '')),
      doc: docBefore(parsed, m.start),
      ref: ref && { file: parsed.file, name: ref },
    })
  }
  return out
}

/** A class's public members: its constructor, methods and properties, `#private` and `private` aside. */
function classMembers(parsed, klass, docBefore) {
  const { source } = parsed
  const out = []
  for (const m of klass.body.body) {
    if (m.accessibility === 'private' || m.accessibility === 'protected') continue
    if (m.key?.type === 'PrivateIdentifier') continue
    if (m.type !== 'MethodDefinition' && m.type !== 'PropertyDefinition') continue
    const end =
      m.type === 'MethodDefinition' && m.value?.body ? m.value.body.start : (m.value?.end ?? m.end)
    let text = source.slice(m.start, m.type === 'PropertyDefinition' ? m.end : end)
    if (m.type === 'PropertyDefinition' && m.value)
      text = source.slice(m.start, m.typeAnnotation?.end ?? m.key.end)
    out.push({ text: cut(oneLine(text).replace(/[;,]$/, '')), doc: docBefore(parsed, m.start) })
  }
  return out
}

// ---- rendering ---------------------------------------------------------------------------------

/** Inline code that survives a backtick inside it. */
function code(text) {
  return text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``
}

/** GitHub's anchor for a `## name` heading. */
const anchorOf = name => name.toLowerCase().replace(/[^a-z0-9_-]/g, '')

/** A link written before the pages are split, resolved once they are (`resolveLinks`). */
const placeholder = (file, name) => `⟦${file}#${name}⟧`

/**
 * One subpath as `{ head, chunks }`: `head` its title and lead, `chunks` one section per export,
 * `{ name, kind, key, text }`, with every link to another export still a placeholder.
 */
function renderSubpath({ sub, list, files, index }) {
  const parsedEntry = files.load(sub.file)
  const moduleDoc = firstSentence(parsedEntry.source)
  const head = [
    `**Generated. Do not edit.** Written with \`docs/plugin-api.md\` by \`node packages/kit-tools/bin/plugin-api-doc.mjs\` from ${code(sub.file)} and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.`,
    ...(moduleDoc ? ['', moduleDoc] : []),
  ]
  const linkTo = (file, name) => (index.has(`${file}#${name}`) ? placeholder(file, name) : null)

  const chunks = list.map(e => {
    const lines = [`## ${e.name}`, '']
    let kind = e.kind
    let chunkSummary = ''
    const expanded = new Set([`${e.file}#${e.name}`])
    const memberBlock = (title, members) => {
      if (title) lines.push(title, '')
      if (members.length === 0) return
      for (const m of members) {
        lines.push(`- ${code(m.text)}${m.doc ? ` — ${m.doc}` : ''}`)
        // A member typed by an interface the SDK does not export: its members, one level down.
        const inner = m.ref && nestedMembers(m.ref, files, index, expanded)
        if (inner)
          for (const n of inner) lines.push(`  - ${code(n.text)}${n.doc ? ` — ${n.doc}` : ''}`)
      }
      lines.push('')
    }
    const found =
      e.kind === 'external'
        ? null
        : (files.lookup(e.file, e.name) ?? files.lookup(e.file, 'default'))
    if (e.kind === 'external') {
      lines.push(`Re-exported from ${code(e.file)} (${code(e.imported ?? e.name)}).`)
    } else if (!found) {
      lines.push(`${e.kind}, declared in ${code(e.file)}.`)
    } else {
      const { parsed, entries } = found
      const doc = files.docBefore(parsed, entries[0].docAt)
      const d = describeDeclaration(parsed, entries)
      kind = d.kind
      const where = e.file === sub.file ? '' : ` Declared in ${code(e.file)}.`
      lines.push(`${d.kind}.${where}`, '')
      if (doc) lines.push(doc, '')
      chunkSummary = doc
      if (d.signature.length > 0) lines.push('```ts', ...d.signature, '```', '')
      const seen = new Set([`${e.file}#${e.name}`])
      if (d.interfaces) {
        memberBlock(
          '',
          d.interfaces.flatMap(n => membersOf(parsed, n.body.body, files.docBefore))
        )
        const heritage = d.interfaces.flatMap(n => n.extends ?? [])
        renderInherited(heritage, parsed, files, linkTo, memberBlock, seen)
      } else if (d.literal) {
        memberBlock('', membersOf(parsed, d.literal.members, files.docBefore))
      } else if (d.klass) {
        memberBlock('', classMembers(parsed, d.klass, files.docBefore))
      } else if (d.alias) {
        renderAlias(d.alias, parsed, files, linkTo, memberBlock, seen)
      }
    }
    return {
      name: e.name,
      kind,
      summary: chunkSummary,
      key: `${e.file}#${e.name}`,
      text: `${lines.join('\n').trimEnd()}\n`,
    }
  })
  return { head, chunks }
}

const KIND_ORDER = ['function', 'const', 'class', 'interface', 'type', 'enum', 'value', 'external']
const KIND_TITLES = {
  function: 'Functions',
  const: 'Constants',
  class: 'Classes',
  interface: 'Interfaces',
  type: 'Types',
  enum: 'Enums',
  value: 'Namespaces',
  external: 'Re-exported from a library',
}

/**
 * The chunks of one subpath packed, in order, into files of at most `PAGE_MAX` bytes:
 * `<slug>.md`, then `<slug>-2.md`… Returns `[{ file, chunks }]`.
 */
function packParts(slug, outDir, head, chunks) {
  // The first file also carries the contents line: budget for every name linked to a part.
  const contents = chunks.reduce((n, c) => n + c.name.length * 2 + slug.length + 16, 0)
  const parts = [
    { file: `${outDir}/${slug}.md`, chunks: [], size: head.join('\n').length + contents + 400 },
  ]
  for (const chunk of chunks) {
    const size = Buffer.byteLength(chunk.text) + 1
    let part = parts[parts.length - 1]
    if (part.chunks.length > 0 && part.size + size > PAGE_MAX) {
      part = { file: `${outDir}/${slug}-${parts.length + 1}.md`, chunks: [], size: 600 }
      parts.push(part)
    }
    part.chunks.push(chunk)
    part.size += size
  }
  return parts
}

/** Each section's anchor in its file, GitHub's way: a repeated heading gains `-1`, `-2`… */
function assignAnchors(parts, where) {
  for (const part of parts) {
    const used = new Map()
    for (const chunk of part.chunks) {
      const base = anchorOf(chunk.name)
      const n = used.get(base) ?? 0
      used.set(base, n + 1)
      chunk.anchor = n === 0 ? base : `${base}-${n}`
      if (!where.has(chunk.key)) where.set(chunk.key, { file: part.file, anchor: chunk.anchor })
    }
  }
}

function renderParts(sub, head, parts, where) {
  const link = (from, key, name) => {
    const at = where.get(key)
    if (!at) return code(name)
    const target = at.file === from ? '' : path.posix.relative(path.posix.dirname(from), at.file)
    return `[${code(name)}](${target}#${at.anchor})`
  }
  const resolveLinks = (from, text) =>
    text.replace(/⟦([^⟧#]*)#([^⟧#]*)⟧/g, (_, file, name) => link(from, `${file}#${name}`, name))
  return parts.map((part, i) => {
    const lines = [i === 0 ? `# ${code(sub.import)}` : `# ${code(sub.import)}, part ${i + 1}`, '']
    lines.push(...head, '')
    if (i === 0) {
      const all = parts.flatMap(p => p.chunks)
      for (const kind of KIND_ORDER) {
        const names = all.filter(c => c.kind === kind)
        if (names.length === 0) continue
        const own = c => {
          const target = parts.find(p => p.chunks.includes(c)).file
          const rel =
            target === part.file ? '' : path.posix.relative(path.posix.dirname(part.file), target)
          return `[${code(c.name)}](${rel}#${c.anchor})`
        }
        lines.push(`**${KIND_TITLES[kind]}:** ${names.map(own).join(' · ')}`, '')
      }
    } else {
      lines.push(
        `The contents are in [${code(sub.import)}](${path.posix.basename(parts[0].file)}).`,
        ''
      )
    }
    for (const chunk of part.chunks) lines.push(resolveLinks(part.file, chunk.text))
    return [
      part.file,
      `${lines
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trimEnd()}\n`,
    ]
  })
}

/**
 * The own members of the interface `ref` names, when the SDK does not export it and no member list
 * on this section has shown it yet; null otherwise.
 */
function nestedMembers(ref, files, index, expanded) {
  const found = files.lookup(ref.file, ref.name)
  if (!found) return null
  const key = `${found.parsed.file}#${found.name}`
  if (index.has(key) || expanded.has(key)) return null
  const interfaces = found.entries
    .map(en => en.node)
    .filter(n => n.type === 'TSInterfaceDeclaration')
  if (interfaces.length === 0) return null
  expanded.add(key)
  return interfaces.flatMap(n => membersOf(found.parsed, n.body.body, files.docBefore))
}

/** The name a heritage clause or a type reference names, when it is a plain identifier. */
function referencedName(node) {
  const expr = node.expression ?? node.typeName
  return expr?.type === 'Identifier' ? expr.name : null
}

function renderInherited(heritage, parsed, files, linkTo, memberBlock, seen) {
  for (const h of heritage) {
    const name = referencedName(h)
    if (!name) continue
    renderReferenced(name, parsed, files, linkTo, memberBlock, seen, { verb: 'Inherited from' })
  }
}

/** The string literals of a key union (`'a' | 'b'`), or null when it is anything else. */
function literalKeys(node) {
  const types = node.type === 'TSUnionType' ? node.types : [node]
  const keys = []
  for (const t of types) {
    if (t.type !== 'TSLiteralType' || typeof t.literal.value !== 'string') return null
    keys.push(t.literal.value)
  }
  return keys
}

/**
 * The members a type alias's body adds up to: a referenced type's (`Y<…>`, `Omit<Y, 'a'>`,
 * `Pick<Y, 'a'>`), each part of an intersection, and an object literal's own.
 */
function renderAlias(alias, parsed, files, linkTo, memberBlock, seen) {
  if (alias.type === 'TSIntersectionType') {
    for (const part of alias.types) renderAlias(part, parsed, files, linkTo, memberBlock, seen)
    return
  }
  if (alias.type === 'TSTypeLiteral') {
    memberBlock('Also:', membersOf(parsed, alias.members, files.docBefore))
    return
  }
  if (alias.type !== 'TSTypeReference') return
  const name = referencedName(alias)
  const params = alias.typeArguments?.params ?? []
  if ((name === 'Omit' || name === 'Pick') && params.length === 2) {
    const inner = params[0].type === 'TSTypeReference' ? referencedName(params[0]) : null
    const keys = literalKeys(params[1])
    if (!inner || !keys) return
    const verb = name === 'Omit' ? 'Members of' : 'From'
    const note =
      name === 'Omit'
        ? `, without ${keys.map(code).join(', ')}`
        : `, only ${keys.map(code).join(', ')}`
    const keep = m => (name === 'Omit' ? !keys.includes(m.name) : keys.includes(m.name))
    renderReferenced(inner, parsed, files, linkTo, memberBlock, seen, { verb, note, keep })
    return
  }
  if (name) renderReferenced(name, parsed, files, linkTo, memberBlock, seen, { verb: 'Members of' })
}

function renderReferenced(name, parsed, files, linkTo, memberBlock, seen, how) {
  const { verb, note = '', keep = () => true } = how
  const found = files.lookup(parsed.file, name)
  if (!found) return
  const key = `${found.parsed.file}#${found.name}`
  if (seen.has(key)) return
  seen.add(key)
  const link = linkTo(found.parsed.file, found.name)
  if (link) {
    memberBlock(`${verb} ${link}${note}.`, [])
    return
  }
  const nodes = found.entries.map(en => en.node)
  const interfaces = nodes.filter(n => n.type === 'TSInterfaceDeclaration')
  const alias = nodes.find(n => n.type === 'TSTypeAliasDeclaration')
  const title = `${verb} ${code(found.name)} (${code(found.parsed.file)})${note}:`
  if (interfaces.length > 0) {
    memberBlock(
      title,
      interfaces.flatMap(n => membersOf(found.parsed, n.body.body, files.docBefore)).filter(keep)
    )
    // Inherited members are listed whole: a filter names the type's own keys only.
    renderInherited(
      interfaces.flatMap(n => n.extends ?? []),
      found.parsed,
      files,
      linkTo,
      memberBlock,
      seen
    )
  } else if (alias?.typeAnnotation.type === 'TSTypeLiteral') {
    memberBlock(
      title,
      membersOf(found.parsed, alias.typeAnnotation.members, files.docBefore).filter(keep)
    )
  } else if (alias) {
    renderAlias(alias.typeAnnotation, found.parsed, files, linkTo, memberBlock, seen)
  }
}

function nameOf(node) {
  return node.type === 'Identifier' ? node.name : String(node.value)
}
