/**
 * The `tool-egress` manual decision `kit:upgrade` asks a copy to make: every app-owned tool with no
 * `egress` answer, an answer PROPOSED for each from what its handler does, one plain question per
 * tool, and one confirmation that writes every accepted answer into its tool definition.
 *
 * `egress` is required (`.claude/rules/kit/tools.md`): the gate, `pnpm plugin check` and the runtime
 * refuse a tool without it. A copy that jumped releases never saw the warning that came first, so
 * the upgrade turns the contract into a decision rather than a wall of gate errors. Published
 * plugins answer in their own releases; this reads only what the app owns — its domains, the kit
 * core it may have appended a tool to, and any plugin not owned by a repository of its own.
 *
 * The read is static (the TypeScript parser, `typescript6`, as `plugin check` uses): a tool is an
 * object literal with `name`, `description` and `schema` — inside `defineTool(…)`, cast `as Tool`,
 * in an `as Tool[]` list, or typed `: Tool`. Its handler is followed into the functions it calls,
 * in the same file and through relative (and `@/`) imports, a few levels deep:
 *
 *   - `true` when anything on the way calls `fetch`, sends email, names a webhook or an outside
 *     URL, publishes, or calls a remote MCP tool;
 *   - `false` when it only reads or writes the organisation's own records (the database);
 *   - `null` — ask, with no proposal — when it hands work to a queue, calls into a package this
 *     read cannot see into, or shows neither.
 *
 * A tool with no handler is TERMINAL (its input is the answer, nothing runs): it may leave `egress`
 * out, and is never asked about. Every proposal carries the line it rests on. It is a proposal:
 * the person answers, and the porting note says never to default it to `false`.
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

/** The id a porting note names it by: `app_steps: [decision:tool-egress]`. */
export const EGRESS_DECISION_ID = 'tool-egress'

/** The one question asked per tool, in plain words. */
export const EGRESS_DECISION_QUESTION =
  'Can this tool send your data outside your organisation (to another service, email, webhook, or the internet)?'

/** Where a non-interactive run keeps the proposals for the person to confirm. */
export const EGRESS_DECISION_FILE = '.upgrade/decisions/tool-egress.json'

const SOURCE_ROOT = 'apps/web/src'

/**
 * The parser, from the copy's own install first (`typescript6`, the JavaScript API the plugin
 * tooling uses), then from beside this file. Throws a sentence when neither has it.
 */
export function loadTypescript(root) {
  const attempts = [path.join(root, 'package.json'), import.meta.url]
  for (const from of attempts) {
    try {
      return createRequire(from)('typescript6')
    } catch {
      // next
    }
  }
  throw new Error(
    'the tool read needs the TypeScript parser (typescript6) — run `pnpm install`, then again'
  )
}

/** Signals that the handler sends data out. Checked line by line, comments dropped. */
const EGRESS_SIGNALS = [
  [/\bfetch\s*\(/, 'calls fetch'],
  [
    /\b(?:send|deliver)\w*(?:e-?mail|mail)\w*\s*\(|\b(?:resend|nodemailer|sendgrid|postmark|mailgun)\b|\bEMAIL\w*\.send\s*\(/i,
    'sends email',
  ],
  [/webhook/i, 'calls a webhook'],
  [/['"`]https?:\/\//, 'names an outside URL'],
  [/\b(?:axios|got|ky|undici|XMLHttpRequest|WebSocket)\b/, 'makes a web request'],
  [/\bpublish\w*\s*\(/i, 'publishes'],
  [/\bcallTool\s*\(|\bmcp\w*client\b/i, 'calls a remote MCP tool'],
]
/** Signals this read cannot judge: the work happens somewhere it does not follow. */
const UNKNOWN_SIGNALS = [
  [
    /\b\w*QUEUE\w*\s*\.\s*send(?:Batch)?\s*\(|\benqueue\w*\s*\(/,
    'puts a job on a queue — what the job does is not read here',
  ],
]
/** Signals the handler works on this organisation's own records. */
const DB_SIGNALS = [
  /\b(?:db|tx|sdb|database)\s*\.\s*(?:select|insert|update|delete|execute|query|transaction)\b/,
  /\b(?:rows|affected)\s*\(/,
  /\bctx\s*\.\s*db\b/,
  /\bsearchChunks\s*\(/,
]
/** Packages whose calls never leave the app: contracts, validation, the ORM. */
const SAFE_PACKAGE = /^(?:zod|drizzle-orm(?:\/.*)?|@[a-z0-9-]+\/shared(?:\/.*)?|node:.*)$/
/** Globals a handler calls that do nothing outside the process. */
const GLOBALS = new Set([
  'String',
  'Number',
  'Boolean',
  'Array',
  'Object',
  'Date',
  'Math',
  'JSON',
  'Promise',
  'Error',
  'Map',
  'Set',
  'parseInt',
  'parseFloat',
  'encodeURIComponent',
  'decodeURIComponent',
  'structuredClone',
  'setTimeout',
  'isNaN',
  'BigInt',
  'Symbol',
  'RegExp',
])
const MAX_DEPTH = 3

/** The app's domains: `apps/web/src/<id>/index.ts` that calls `defineDomain`. */
function domainIds(root) {
  const src = path.join(root, SOURCE_ROOT)
  if (!fs.existsSync(src)) return new Set()
  const out = new Set()
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const index = path.join(src, entry.name, 'index.ts')
    if (fs.existsSync(index) && /\bdefineDomain\s*\(/.test(fs.readFileSync(index, 'utf8'))) {
      out.add(entry.name)
    }
  }
  return out
}

/** Which unit a source file belongs to. */
export function unitOfFile(relPath, domains = new Set()) {
  const rest = relPath.startsWith(`${SOURCE_ROOT}/`) ? relPath.slice(SOURCE_ROOT.length + 1) : null
  if (rest === null) return { kind: 'core', id: 'core' }
  const [first, second] = rest.split('/')
  if (first === 'plugins' && second && rest.split('/').length > 2) {
    return { kind: 'plugin', id: second }
  }
  if (domains.has(first)) return { kind: 'domain', id: first }
  return { kind: 'core', id: 'core' }
}

/** Every source file the read looks at, repo-relative: tests, declarations and `skipDirs` left out. */
function sourceFiles(root, skipDirs) {
  const out = []
  const skip = skipDirs.map(d => d.replace(/\/+$/, ''))
  const visit = rel => {
    const abs = path.join(root, rel)
    if (!fs.existsSync(abs)) return
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || /^(?:tests?|__tests__)$/.test(entry.name)) continue
        if (skip.includes(child)) continue
        visit(child)
      } else if (/\.tsx?$/.test(entry.name) && !/\.(?:test|d)\.tsx?$/.test(entry.name)) {
        out.push(child)
      }
    }
  }
  visit(SOURCE_ROOT)
  return out.sort()
}

/** A parse cache over one read: each file parsed once, however many handlers reach it. */
function makeParser(ts, root) {
  const cache = new Map()
  return rel => {
    if (cache.has(rel)) return cache.get(rel)
    const abs = path.join(root, rel)
    const parsed = fs.existsSync(abs)
      ? ts.createSourceFile(
          rel,
          fs.readFileSync(abs, 'utf8'),
          ts.ScriptTarget.Latest,
          true,
          rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
        )
      : null
    cache.set(rel, parsed)
    return parsed
  }
}

/** A property's key as text, or null for a computed or spread one. */
function propName(ts, prop) {
  const name = prop.name
  if (!name) return null
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text
  return null
}

/** The object literals that look like a tool: `name`, `description` and `schema` keys. */
function toolLiterals(ts, sf) {
  const out = []
  const visit = node => {
    if (ts.isObjectLiteralExpression(node)) {
      const keys = new Set(node.properties.map(p => propName(ts, p)).filter(Boolean))
      if (keys.has('name') && keys.has('description') && keys.has('schema')) out.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** The tool's name as written: a string's value, else the expression's text. */
function toolNameOf(ts, literal, sf) {
  const prop = literal.properties.find(p => propName(ts, p) === 'name')
  if (!prop) return '?'
  if (ts.isShorthandPropertyAssignment(prop)) return prop.name.text
  const init = prop.initializer
  if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) return init.text
  return init.getText(sf)
}

/** `{ line, text }` (1-based) of a position. */
function lineAt(sf, pos) {
  const { line } = sf.getLineAndCharacterOfPosition(pos)
  const text = sf.text.split('\n')[line] ?? ''
  return { line: line + 1, text: text.trim() }
}

/** The top-level functions of a file by name: declarations and `const f = (…) => …`. */
function functionsOf(ts, sf) {
  const out = new Map()
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) out.set(stmt.name.text, stmt)
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue
        const init = d.initializer
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) out.set(d.name.text, init)
      }
    }
  }
  return out
}

/** The file's imports: local name → `{ spec, imported }` (`imported` is `*` for a namespace). */
function importsOf(ts, sf) {
  const out = new Map()
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const spec = stmt.moduleSpecifier.text
    const clause = stmt.importClause
    if (!clause || clause.isTypeOnly) continue
    if (clause.name) out.set(clause.name.text, { spec, imported: 'default' })
    const bindings = clause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) {
      out.set(bindings.name.text, { spec, imported: '*' })
    } else if (bindings) {
      for (const el of bindings.elements) {
        if (el.isTypeOnly) continue
        out.set(el.name.text, { spec, imported: (el.propertyName ?? el.name).text })
      }
    }
  }
  return out
}

/** A relative or `@/` import as a repo-relative file, or null when it is not one we can read. */
function resolveImport(root, fromFile, spec) {
  let base = null
  if (spec.startsWith('./') || spec.startsWith('../')) {
    base = path.posix.join(path.posix.dirname(fromFile), spec)
  } else if (spec.startsWith('@/')) {
    base = `${SOURCE_ROOT}/${spec.slice(2)}`
  }
  if (base === null) return null
  const stem = base.replace(/\.(?:m?js|tsx?)$/, '')
  for (const candidate of [`${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`, `${stem}/index.tsx`]) {
    if (fs.existsSync(path.join(root, candidate))) return candidate
  }
  return null
}

/**
 * The function `name` exported by `file`: declared there, or re-exported (`export { name } from`,
 * `export * from`) from a file it names — the barrels (`@/plugins/api`) are mostly re-exports.
 * `{ file, fn }`, or null.
 */
function exportedFunction(ts, ctx, file, name, hops = 0) {
  const sf = ctx.parse(file)
  if (!sf || hops > 4) return null
  const fn = functionsOf(ts, sf).get(name)
  if (fn) return { file, fn }
  for (const stmt of sf.statements) {
    if (!ts.isExportDeclaration(stmt) || !stmt.moduleSpecifier) continue
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue
    let wanted = null
    if (!stmt.exportClause) wanted = name
    else if (ts.isNamedExports(stmt.exportClause)) {
      const el = stmt.exportClause.elements.find(e => e.name.text === name)
      if (el) wanted = (el.propertyName ?? el.name).text
    }
    if (!wanted) continue
    const target = resolveImport(ctx.root, file, stmt.moduleSpecifier.text)
    const found = target ? exportedFunction(ts, ctx, target, wanted, hops + 1) : null
    if (found) return found
  }
  return null
}

/**
 * Follow `node` (a handler, or a function it calls) and record what it shows: the first egress,
 * unknown and database signal, each with its file and line.
 */
function follow(ts, ctx, file, node, depth, seen, found) {
  const sf = ctx.parse(file)
  if (!sf) return
  const key = `${file}:${node.pos}`
  if (seen.has(key)) return
  seen.add(key)
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line
  const lines = node.getText(sf).split('\n')
  lines.forEach((raw, i) => {
    const code = raw.replace(/\/\/.*$/, '')
    if (/^\s*(?:\*|\/\*)/.test(code)) return
    const at = { file, line: start + i + 1, text: raw.trim() }
    if (!found.egress) {
      for (const [re, why] of EGRESS_SIGNALS) {
        if (re.test(code)) {
          found.egress = { ...at, why }
          break
        }
      }
    }
    if (!found.unknown) {
      for (const [re, why] of UNKNOWN_SIGNALS) {
        if (re.test(code)) {
          found.unknown = { ...at, why }
          break
        }
      }
    }
    if (!found.db && DB_SIGNALS.some(re => re.test(code))) {
      found.db = { ...at, why: "reads or writes this organisation's own records" }
    }
  })
  if (depth >= MAX_DEPTH) return
  const locals = functionsOf(ts, sf)
  const imports = importsOf(ts, sf)
  const visit = child => {
    if (ts.isCallExpression(child)) {
      const callee = child.expression
      let name = null
      let member = null
      if (ts.isIdentifier(callee)) name = callee.text
      else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
        name = callee.expression.text
        member = callee.name.text
      }
      if (name && !GLOBALS.has(name)) {
        const local = member === null ? locals.get(name) : null
        const imported = imports.get(name)
        if (local) follow(ts, ctx, file, local, depth + 1, seen, found)
        else if (imported && (member === null || imported.imported === '*')) {
          const wanted = imported.imported === '*' ? member : imported.imported
          const target = resolveImport(ctx.root, file, imported.spec)
          const hit = target ? exportedFunction(ts, ctx, target, wanted) : null
          if (hit) follow(ts, ctx, hit.file, hit.fn, depth + 1, seen, found)
          else if (!SAFE_PACKAGE.test(imported.spec) && !found.unknown) {
            found.unknown = {
              ...lineAt(sf, child.getStart(sf)),
              file,
              why: `calls ${member ? `${name}.${member}` : name} from '${imported.spec}', which this read cannot see into`,
            }
          }
        }
      }
    }
    ts.forEachChild(child, visit)
  }
  ts.forEachChild(node, visit)
}

/** The handler of a tool literal: the node to follow. */
function handlerOf(ts, literal, sf) {
  const prop = literal.properties.find(p => propName(ts, p) === 'handler')
  if (!prop) return null
  if (ts.isMethodDeclaration(prop)) return prop
  if (ts.isShorthandPropertyAssignment(prop)) {
    return functionsOf(ts, sf).get(prop.name.text) ?? prop
  }
  const init = prop.initializer
  if (ts.isIdentifier(init)) return functionsOf(ts, sf).get(init.text) ?? init
  return init
}

/**
 * The proposed answer for one handler: `{ proposal: true | false | null, evidence }`, where the
 * evidence is `{ file, line, text, why }` — the line the proposal rests on.
 */
function propose(ts, ctx, file, literal, sf) {
  const handler = handlerOf(ts, literal, sf)
  const found = { egress: null, unknown: null, db: null }
  follow(ts, ctx, file, handler, 0, new Set(), found)
  if (found.egress) return { proposal: true, evidence: found.egress }
  if (found.unknown) return { proposal: null, evidence: found.unknown }
  if (found.db) return { proposal: false, evidence: found.db }
  return {
    proposal: null,
    evidence: {
      file,
      ...lineAt(sf, handler.getStart(sf)),
      why: 'the handler shows neither an outbound call nor a database read — decide from what it does',
    },
  }
}

/**
 * Every tool literal under `apps/web/src`, with whether it answers `egress` and, for one that does
 * not, the proposed answer. `skipDirs` are repo-relative directories left out — the trees of the
 * plugins owned by a repository of their own, which answer in their own releases.
 *
 * @returns {{ unit: { kind: string, id: string }, tool: string, file: string, line: number,
 *   answered: boolean, proposal?: boolean | null,
 *   evidence?: { file: string, line: number, text: string, why: string } }[]}
 */
export function scanAppTools(root, { skipDirs = [], ts = loadTypescript(root) } = {}) {
  const parse = makeParser(ts, root)
  const ctx = { root, parse }
  const domains = domainIds(root)
  const out = []
  for (const file of sourceFiles(root, skipDirs)) {
    const sf = parse(file)
    if (!sf || !/\bschema\b/.test(sf.text)) continue
    for (const literal of toolLiterals(ts, sf)) {
      // A spread may carry the answer; the value check reads that one, not this.
      if (literal.properties.some(p => ts.isSpreadAssignment(p))) continue
      // A terminal tool (no handler) runs nothing, so it may leave `egress` out: never asked.
      const terminal = !literal.properties.some(p => propName(ts, p) === 'handler')
      const answered = terminal || literal.properties.some(p => propName(ts, p) === 'egress')
      const entry = {
        unit: unitOfFile(file, domains),
        tool: toolNameOf(ts, literal, sf),
        file,
        line: lineAt(sf, literal.getStart(sf)).line,
        answered,
        ...(terminal ? { terminal: true } : {}),
      }
      out.push(answered ? entry : { ...entry, ...propose(ts, ctx, file, literal, sf) })
    }
  }
  return out
}

/** The tools that need an answer: {@link scanAppTools} without the answered ones. */
export function unansweredAppTools(root, options) {
  return scanAppTools(root, options).filter(t => !t.answered)
}

/** One tool as a person reads it: where it is, the proposal and the line it rests on. */
export function describeProposal(t) {
  const proposed =
    t.proposal === true
      ? 'proposed: yes (egress: true)'
      : t.proposal === false
        ? 'proposed: no (egress: false)'
        : 'no proposal — please answer'
  const where = t.evidence ? `${t.evidence.file}:${t.evidence.line}` : `${t.file}:${t.line}`
  return [
    `${t.tool} — ${t.unit.kind} ${t.unit.id}, ${t.file}:${t.line}`,
    `  ${proposed}: ${t.evidence?.why ?? ''}`,
    ...(t.evidence?.text ? [`  ${where}: ${t.evidence.text}`] : []),
  ]
}

/**
 * The lines for the plugins with a repository of their own whose tools still have no answer: never
 * asked by default, because their release answers them, but the gate fails on them all the same.
 */
export function pluginEgressLines(plugins, { command = 'pnpm kit:upgrade' } = {}) {
  if (plugins.length === 0) return []
  return [
    '',
    `Also without an \`egress\` answer, in plugins with a repository of their own (the gate fails on`,
    'these too):',
    ...plugins.flatMap(p => [
      `  ${p.id} — ${p.tools.length} tool(s)${p.repo ? `, from ${p.repo}` : ''}: ${p.tools.map(t => t.tool).join(', ')}`,
    ]),
    'For each: `pnpm plugin upgrade <id>` to a release of it that answers them. If the plugin is',
    `yours and no release answers them yet, answer here (\`${command} --decide ${EGRESS_DECISION_ID} --plugin <id>\`)`,
    'and carry the same answers into its repository.',
  ]
}

/**
 * The report lines `kit:upgrade` prints for the decision, or none when nothing needs an answer.
 * `pending` counts the tools a plan left out because they sit in files the patch changes (the
 * read after --apply asks about any still unanswered); `plugins` is {@link pluginEgressLines}'.
 */
export function egressDecisionLines(
  tools,
  { command = 'pnpm kit:upgrade', pending = 0, plugins = [] } = {}
) {
  if (tools.length === 0 && pending === 0 && plugins.length === 0) return []
  const pendingLine =
    pending > 0
      ? [
          `${tools.length > 0 ? 'Also ' : ''}${pending} tool(s) without an answer sit in files this upgrade changes, which may answer`,
          "them (the kit's own tools answer from 0.47): the read after --apply lists any still open.",
        ]
      : []
  if (tools.length === 0) {
    return [
      '',
      `Manual decision — ${EGRESS_DECISION_ID} (this release requires \`egress\` on every tool):`,
      ...pendingLine,
      ...pluginEgressLines(plugins, { command }),
    ]
  }
  return [
    '',
    `Manual decision — ${EGRESS_DECISION_ID}: ${tools.length} app-owned tool(s) have no \`egress\` answer,`,
    'which this release requires (the gate and the runtime refuse a tool without one). For each:',
    `  "${EGRESS_DECISION_QUESTION}"`,
    'Answer from what the handler does — never default it to no.',
    '',
    ...tools.flatMap(t => describeProposal(t).map(l => `  ${l}`)),
    '',
    ...pendingLine,
    ...(pending > 0 ? [''] : []),
    `Decide them: \`${command} --decide ${EGRESS_DECISION_ID}\` asks each question, then writes every`,
    'answer on ONE confirmation (without a terminal it writes the proposals to',
    `${EGRESS_DECISION_FILE}; confirm them with the person, then add --apply).`,
    ...pluginEgressLines(plugins, { command }),
  ]
}

/**
 * Write each answer into its tool definition: `egress: <answer>` after the `description` (else
 * `name`) property of the literal named `tool` in `file`, nearest `line`. Returns the files changed.
 * Formatting is the caller's (Biome over the returned files).
 *
 * @param {{ file: string, tool: string, line?: number, answer: boolean }[]} answers
 */
export function writeEgressAnswers(root, answers, { ts = loadTypescript(root) } = {}) {
  const byFile = new Map()
  for (const a of answers) {
    if (typeof a.answer !== 'boolean') throw new Error(`${a.file}: ${a.tool} has no answer`)
    if (!byFile.has(a.file)) byFile.set(a.file, [])
    byFile.get(a.file).push(a)
  }
  const changed = []
  for (const [file, list] of byFile) {
    const abs = path.join(root, file)
    const text = fs.readFileSync(abs, 'utf8')
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const literals = toolLiterals(ts, sf).filter(
      l => !l.properties.some(p => propName(ts, p) === 'egress')
    )
    const edits = []
    for (const a of list) {
      const candidates = literals.filter(l => toolNameOf(ts, l, sf) === a.tool)
      if (candidates.length === 0) {
        throw new Error(`${file}: no tool "${a.tool}" without an egress answer was found`)
      }
      const literal = candidates.sort(
        (x, y) =>
          Math.abs(lineAt(sf, x.getStart(sf)).line - (a.line ?? 0)) -
          Math.abs(lineAt(sf, y.getStart(sf)).line - (a.line ?? 0))
      )[0]
      const anchor =
        literal.properties.find(p => propName(ts, p) === 'description') ??
        literal.properties.find(p => propName(ts, p) === 'name')
      const end = anchor.getEnd()
      const after = text.slice(end).match(/^\s*,/)
      edits.push(
        after
          ? { at: end + after[0].length, insert: ` egress: ${a.answer},` }
          : { at: end, insert: `, egress: ${a.answer}` }
      )
    }
    let next = text
    for (const e of edits.sort((x, y) => y.at - x.at)) {
      next = next.slice(0, e.at) + e.insert + next.slice(e.at)
    }
    fs.writeFileSync(abs, next)
    changed.push(file)
  }
  return changed
}
