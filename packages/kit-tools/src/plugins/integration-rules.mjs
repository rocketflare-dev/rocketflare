/**
 * What `pnpm plugin check` holds a plugin that connects an outside service to. The rules themselves are in
 * `.claude/rules/kit/integrations.md`; each function here states what it can tell, and a case it cannot
 * tell is left alone, never guessed.
 *
 * - `vendor-credential` (fails): the plugin seals an API key or a token itself
 * - `unasked-change` (fails): a tool that changes something starts on Always allow, with no reason stated
 * - `tool-permission` (fails): the tools read the plugin's own records and nothing asks for the
 *   permission its pages ask for
 * - `integration-logo`, `integration-permissions`, `connect-tab` (the kit's opinion: `checkSeverity`)
 *
 * The first two and `connect-tab` take a recorded exception (`shapeExceptions`, `./plugin-shape.mjs`). The values (tools,
 * logo, sentences) come from `../dev/integration-facts.ts`; the rest is read from the sources.
 */
import path from 'node:path'
import { isTestFile, shapeExceptionsOf } from './plugin-shape.mjs'
import { parse, visit } from './thin-rules.mjs'

/** A name that says the value is a key or a token some service gave out. A client secret is not one. */
const CREDENTIAL =
  /(?:^|_|[a-z])(?:api[_-]?(?:key|token|secret)|(?:access|refresh|bearer|bot)[_-]?token)$/i
const SEALED_SUFFIX = /[_-]?(?:enc|encrypted|sealed|ciphertext|cipher)$/i
/** What counts as asking who may: seen anywhere in the integration's code, no finding is raised. */
const ASKS = new Set([
  'can',
  'cannot',
  'guard',
  'ability',
  'scope',
  'visibility',
  'asPerson',
  'definePublic',
  'definePublicSql',
  'memberCan',
  'requester',
  'sharedWithMyGroups',
])
const ASKS_LIKE = /^(?:assert|require|ensure|check|may)[A-Z]/

const at = (text, offset) => text.slice(0, offset).split('\n').length

const unwrap = node => {
  let n = node
  while (
    n &&
    [
      'TSAsExpression',
      'TSNonNullExpression',
      'TSSatisfiesExpression',
      'ParenthesizedExpression',
      'ChainExpression',
      'AwaitExpression',
    ].includes(n.type)
  )
    n = n.type === 'AwaitExpression' ? n.argument : n.expression
  return n
}
/** The last name an expression goes by: `tokens.accessToken` is `accessToken`. */
const nameOf = node => {
  const n = unwrap(node)
  if (n?.type === 'Identifier') return n.name
  if (n?.type === 'MemberExpression' && !n.computed) return n.property?.name ?? null
  if (n?.type === 'Literal' && typeof n.value === 'string') return n.value
  return null
}
const isCredential = name => name !== null && CREDENTIAL.test(name.replace(SEALED_SUFFIX, ''))

/**
 * The plugin's sources, parsed, with a way from an import to the file it means: a relative path, or one of
 * the package's own `exports`. `sources` are repo-relative; tests are left out.
 */
export function pluginModules(sources, { packageDir = '', packageJson = {} } = {}) {
  const files = new Map()
  for (const { file, text } of sources) {
    if (isTestFile(file) || !/\.[cm]?[jt]sx?$/.test(file)) continue
    try {
      files.set(file, { file, text, program: parse(file, text) })
    } catch {
      // Not parsed is not judged: the typecheck says what is wrong with it.
    }
  }
  const onDisk = base =>
    [base, ...['.ts', '.tsx', '/index.ts', '/index.tsx'].map(end => base + end)].find(f =>
      files.has(f)
    ) ?? null
  const resolve = (from, spec) => {
    if (spec.startsWith('.')) return onDisk(path.posix.join(path.posix.dirname(from), spec))
    const { name, exports } = packageJson
    if (!name || (spec !== name && !spec.startsWith(`${name}/`))) return null
    const target = exports?.[`.${spec.slice(name.length)}`]
    return typeof target === 'string' ? onDisk(path.posix.join(packageDir, target)) : null
  }
  return { files, resolve }
}

/** The plugin's modules a file imports at run time: `{ target, names: [{ local, imported }] }`. */
function importsOf({ files, resolve }, file) {
  const out = []
  const add = (spec, rest) => {
    const target = resolve(file, spec)
    if (target) out.push({ target, ...rest })
  }
  visit(files.get(file).program, node => {
    if (node.type === 'ImportDeclaration' && node.importKind !== 'type') {
      const named = node.specifiers.filter(s => s.importKind !== 'type')
      if (node.specifiers.length > 0 && named.length === 0) return
      add(node.source.value, {
        names: named.map(s => ({ local: s.local.name, imported: s.imported?.name ?? null })),
      })
    }
    if (
      (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') &&
      node.source &&
      node.exportKind !== 'type'
    )
      add(node.source.value, { names: [] })
    if (node.type === 'ImportExpression' && typeof node.source?.value === 'string')
      add(node.source.value, { names: [] })
  })
  return out
}

/** Every file reached from `roots` through run-time imports, them included. */
function reachable(modules, roots) {
  const seen = new Set()
  const queue = [...roots]
  while (queue.length > 0) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    queue.push(...importsOf(modules, file).map(i => i.target))
  }
  return seen
}

const isCall = (node, name) => node?.type === 'CallExpression' && nameOf(node.callee) === name

/** The calls an expression may come out as: through `await`, `a ? b : c` and `a ?? b`. */
function results(expression) {
  const n = unwrap(expression)
  if (n?.type === 'ConditionalExpression')
    return [...results(n.consequent), ...results(n.alternate)]
  if (n?.type === 'LogicalExpression') return [...results(n.left), ...results(n.right)]
  return n ? [n] : []
}

/** `sealSecret(config, tokens.accessToken)`, or its result put in something named for a key or token. */
export function sealedCredentials({ files }) {
  const out = []
  for (const { file, text, program } of files.values()) {
    const into = new Map()
    visit(program, node => {
      const [target, value] =
        node.type === 'VariableDeclarator'
          ? [node.id, node.init]
          : node.type === 'Property'
            ? [node.key, node.value]
            : []
      for (const result of results(value)) into.set(result, nameOf(target))
    })
    visit(program, node => {
      if (!isCall(node, 'sealSecret')) return
      const name = [nameOf(node.arguments[1]), into.get(node) ?? null].find(isCredential)
      if (name) out.push({ file, line: at(text, node.start), name })
    })
  }
  return out
}

/** The plugin's own subjects a page or route asks for, by the constant's name: `guard: { subject: X }`. */
function guardedSubjects({ files }) {
  const own = new Set()
  const constants = new Map()
  for (const { program } of files.values()) {
    visit(program, node => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
        const value = unwrap(node.init)
        if (value?.type === 'Literal' && typeof value.value === 'string')
          constants.set(node.id.name, value.value)
      }
      if (node.type === 'Property' && nameOf(node.key) === 'subjects') {
        for (const e of unwrap(node.value)?.elements ?? []) if (nameOf(e)) own.add(nameOf(e))
      }
    })
  }
  const guarded = new Set()
  for (const { file, program } of files.values()) {
    if (!/(^|\/)ui(\/|\.tsx?$)/.test(file)) continue
    visit(program, node => {
      if (node.type !== 'ObjectExpression') return
      const prop = key => node.properties.find(p => p.type === 'Property' && nameOf(p.key) === key)
      const subject = prop('action') && nameOf(prop('subject')?.value)
      if (subject && own.has(subject)) guarded.add(constants.get(subject) ?? subject)
    })
  }
  return [...guarded]
}

/**
 * Tools of an integration that read the plugin's own tables while its pages ask for a permission of the
 * plugin's and nothing in the integration's code asks for any. Only that: code that asks somewhere is taken
 * at its word, so one tool of several that forgets is not seen, nor is a tool that reads the vendor.
 */
export function unguardedTools(modules) {
  const { files } = modules
  const subjects = guardedSubjects(modules)
  if (subjects.length === 0) return []
  const tables = new Set()
  for (const { file, program } of files.values()) {
    visit(program, node => {
      if (node.type === 'VariableDeclarator' && isCall(unwrap(node.init), 'pgTable'))
        tables.add(`${file}\0${nameOf(node.id)}`)
    })
  }
  const tableFiles = new Set([...tables].map(t => t.split('\0')[0]))
  const names = new Set([...tables].map(t => t.split('\0')[1]))
  const holds = (file, name) => {
    let found = false
    visit(files.get(file).program, n => {
      if (isCall(n, name)) found = true
    })
    return found
  }
  const integrations = [...files.keys()].filter(f => holds(f, 'defineIntegration'))
  const out = []
  for (const root of integrations) {
    const graph = reachable(modules, [root])
    let asks = false
    for (const file of graph) {
      if (tableFiles.has(file)) continue
      visit(files.get(file).program, node => {
        const name =
          node.type === 'Identifier'
            ? node.name
            : node.type === 'CallExpression'
              ? nameOf(node.callee)
              : null
        if (name && (ASKS.has(name) || (node.type === 'CallExpression' && ASKS_LIKE.test(name))))
          asks = true
      })
    }
    if (asks) continue
    for (const file of graph) {
      if (!holds(file, 'defineTool')) continue
      // The table reaches the tool through what its module imports, by the table's own name.
      const table = [...reachable(modules, [file])]
        .filter(f => !tableFiles.has(f))
        .flatMap(f => importsOf(modules, f))
        .flatMap(i => i.names ?? [])
        .map(n => n.imported)
        .find(name => names.has(name))
      if (table) out.push({ file, table, subjects })
    }
  }
  return out
}

/** The files behind each settings tab that shows something: the lazy or imported components of `content`. */
function tabContents(modules) {
  const { files, resolve } = modules
  const out = []
  for (const { file, text, program } of files.values()) {
    if (!text.includes('settingsTabs')) continue
    const lazily = new Map()
    const values = new Map()
    visit(program, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier') return
      values.set(node.id.name, node.init)
      visit(node.init, n => {
        if (n.type === 'ImportExpression' && typeof n.source?.value === 'string') {
          const target = resolve(file, n.source.value)
          if (target) lazily.set(node.id.name, target)
        }
      })
    })
    for (const i of importsOf(modules, file))
      for (const n of i.names ?? []) lazily.set(n.local, i.target)
    visit(program, node => {
      if (node.type !== 'Property' || nameOf(node.key) !== 'settingsTabs') return
      const value = unwrap(node.value)
      visit(value?.type === 'Identifier' ? values.get(value.name) : value, n => {
        if (n.type !== 'Property' || nameOf(n.key) !== 'content') return
        const shows = unwrap(n.value)
        const roots = new Set()
        visit(shows, c => {
          const name = c.type === 'Identifier' || c.type === 'JSXIdentifier' ? c.name : null
          if (name && lazily.has(name)) roots.add(lazily.get(name))
        })
        if (roots.size > 0) out.push({ file, line: at(text, n.start), roots: [...roots] })
      })
    })
  }
  return out
}

/**
 * Settings tabs of the plugin's own that connect a service: behind one is a hidden field with an API key or
 * a token in the same file, or a request to a `…/connect` route. Another secret (a sign-in provider's client secret, a
 * signing secret) is not a sign of it.
 */
export function connectTabs(modules) {
  const { files } = modules
  return tabContents(modules).flatMap(({ file, line, roots }) => {
    for (const reached of reachable(modules, roots)) {
      const { program } = files.get(reached)
      let hidden = false
      let key = false
      let connects = false
      visit(program, node => {
        if (node.type === 'JSXAttribute' && node.name?.name === 'type')
          hidden ||= node.value?.value === 'password'
        if (node.type === 'Identifier') key ||= isCredential(node.name)
        if (isCall(node, 'post')) {
          const to = unwrap(node.arguments[0])
          const last =
            to?.type === 'TemplateLiteral' ? to.quasis.at(-1)?.value?.cooked : (to?.value ?? null)
          connects ||= typeof last === 'string' && /\/connect$/.test(last)
        }
      })
      if ((hidden && key) || connects) return [{ file, line, by: reached }]
    }
    return []
  })
}

/**
 * Every finding of these rules for one plugin, as `plugin check` reports them, and the `notes` it prints.
 * `facts` are the plugin's integrations from the value report, null where it could not run; `opinion` is
 * `checkSeverity('kit-choice', …)`.
 */
export function integrationFindings({ id, manifest, modules, facts, opinion, anchor }) {
  const findings = []
  const notes = []
  const exceptions = shapeExceptionsOf(manifest)
  const excused = (rule, key, what) => {
    const e = exceptions.find(x => x.rule === rule && (x.tool ?? x.file) === key)
    if (e) notes.push(`${id}: ${what}: ${e.reason}`)
    return Boolean(e)
  }
  const add = (severity, rule, detail, finding) =>
    findings.push({ severity, key: `${id}:${rule}:${detail}`, ...finding })
  const told = new Set()
  for (const { file, line, name } of sealedCredentials(modules)) {
    if (told.has(file)) continue
    told.add(file)
    if (excused('vendor-credential', file, `${file} seals \`${name}\` itself`)) continue
    add('fail', 'vendor-credential', file, {
      file,
      line,
      problem: `seals \`${name}\` itself; a service's key or token belongs to an integration`,
      fix:
        `declare the service with defineIntegration (/rf-integrate) and call it with ctx.integrations.client: the kit keeps the credential. ` +
        `A key the app itself gives out is recorded in plugin.json "shapeExceptions": { "rule": "vendor-credential", "file": "${file}", "reason": "…" }`,
    })
  }
  for (const u of unguardedTools(modules)) {
    add('fail', 'tool-permission', u.file, {
      file: u.file,
      problem: `has tools that read ${u.table}, and nothing in the integration asks for ${u.subjects.map(s => `\`${s}\``).join(' or ')}, which the plugin's pages ask for`,
      fix: `offer each tool only when the person may: \`toolCtx(ctx).can('read', <subject>)\` in the tools builder, with the action the page or its button asks for`,
    })
  }
  for (const { file, line, by } of connectTabs(modules)) {
    if (excused('connect-tab', by, `${by} connects a service in a settings tab`)) continue
    add(opinion, 'connect-tab', by, {
      file,
      line,
      problem: `adds a settings tab that connects a service (${by})`,
      fix:
        `declare the service with defineIntegration (/rf-integrate): its page in Settings connects it. Options go in \`settingsForm\`; keep the tab with \`content: null\` when links lead to its address. ` +
        `What cannot be an integration (a model on a server the admin names) is recorded in plugin.json "shapeExceptions": { "rule": "connect-tab", "file": "${by}", "reason": "…" }`,
    })
  }
  const file = modules.files.size > 0 ? definitionFile(modules, anchor) : anchor
  for (const i of facts ?? []) {
    const name = `'${i.id}'`
    if (i.error)
      notes.push(
        `${id}: the tools of ${name} could not be listed (${i.error}), so they were not checked. A tools builder only builds: read the vendor or the database in the handler`
      )
    for (const tool of i.unasked) {
      if (excused('unasked-change', tool, `${tool} changes something and starts on Always allow`))
        continue
      add('fail', 'unasked-change', tool, {
        file,
        problem: `starts '${tool}' on Always allow, ${i.mcp ? 'and does not say that it only reads' : 'and it changes something'}`,
        fix:
          `let it ask: ${i.mcp ? "`approval: 'ask'`, or `reads: true` if it only reads" : '`requiresApproval: true`, or no `sideEffects` if it only reads'}; an admin or the person can still choose Always allow. ` +
          `Where asking is wrong, say why in plugin.json "shapeExceptions": { "rule": "unasked-change", "tool": "${tool}", "reason": "…" }`,
      })
    }
    if (!i.icon)
      add(opinion, 'integration-logo', i.id, {
        file,
        problem: `declares ${name} with no logo`,
        fix: "set `icon` to the service's own mark, an SVG as a data URL (`data:image/svg+xml,…`), so the page loads nothing from elsewhere",
      })
    if (i.unexplained.length > 0)
      add(opinion, 'integration-permissions', i.id, {
        file,
        problem: `does not say what ${i.unexplained.map(t => `'${t}'`).join(', ')} may do once connected`,
        fix: "write `permissions` as plain sentences a person reads before connecting ('Read your calendar'), on the integration or on each product",
      })
  }
  return { findings, notes }
}

/** The one file that declares integrations, else the manifest: a finding on a value has no line of its own. */
function definitionFile({ files }, anchor) {
  const found = [...files.values()].filter(({ program }) => {
    let calls = false
    visit(program, n => {
      if (isCall(n, 'defineIntegration')) calls = true
    })
    return calls
  })
  return found.length === 1 ? found[0].file : anchor
}
