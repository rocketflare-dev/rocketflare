/**
 * The member-query scanner (`staff-queries`, a kit check). In an app with an external role
 * (`external: true`), an outside person holds a row in `tenant_users` like a colleague does, so a
 * query that means "our people" and was written before the role names partners and customers too.
 *
 * What {@link memberQueries} finds: each query in the app's own server code that reads `tenant_users`
 * (a drizzle `from`, join, `$count` or `query.tenantUsers`, however the file names the table, or SQL
 * that does) and says nothing of who counts: no call of `staffOnly` or `isExternalRole`
 * (`@rocketflare/kit-sdk/auth`). Each query is judged by itself: by its own expression, by what that
 * is built from in the file (a const, a list of conditions, a local function, an argument its callers
 * give) and by what is then done with its result. {@link memberLists} finds the browser's half: a
 * page's list of members asked without `kind: 'staff'`.
 * A query that does mean everybody is the app's to say, in `kit-checks.ts`.
 *
 * Its limits: it reads one file at a time, so a filter in a helper, or an alias of the table, that
 * another file exports is not seen, and a query on `users` alone, which names people already chosen,
 * is not reported.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'

/** A query that reads the organisation's members without saying which. */
export interface MemberQuery {
  readonly file: string
  readonly line: number
}

const TABLE = 'tenantUsers'
const READS = /^(?:from|\$count|(?:inner|left|right|full|cross)Join(?:Lateral)?)$/
/** `tenant_users` after `from`, `join` or a comma of a `from` list, its schema named or not. */
const SQL_READS =
  /(?<!\bdelete\s+)\b(?:from|join)\s+(?:only\s+)?(?:[^;()]*?,\s*)?(?:"?\w+"?\.)?"?tenant_users\b(?!"?\.)/i

/** Pages of the kit's scaffold that list everybody on purpose: the roster shows who is external. */
const LISTS_EVERYBODY = ['src/ui/pages/settings/People.tsx']

/** The app's own server sources among `files`: its domains, plugins and routes, less UI and tests. */
const isAppServer = (file: string) =>
  file.startsWith('src/') && !file.startsWith('src/ui/') && !/(?:^|\/)(?:tests|ui)\//.test(file)

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)

/** The nodes of `sf` that `wanted` picks, one a line. */
function linesOf(file: string, sf: ts.SourceFile, wanted: (node: ts.Node) => boolean) {
  const lines = new Set<number>()
  const visit = (node: ts.Node): void => {
    if (wanted(node)) lines.add(sf.getLineAndCharacterOfPosition(placeOf(node).getStart(sf)).line)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return [...lines].sort((a, b) => a - b).map((line): MemberQuery => ({ file, line: line + 1 }))
}

/** Where a person looks for the node: at the `from(…)` of a chain, not at the chain's first line. */
const placeOf = (node: ts.Node): ts.Node =>
  ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
    ? node.expression.name
    : node

/** Every such query in `files` (as the test kit lists the sources under `root`, `apps/web`). */
export function memberQueries(files: readonly string[], root: string): MemberQuery[] {
  return files.filter(isAppServer).flatMap(file => {
    const text = readFileSync(path.join(root, file), 'utf8')
    if (!/tenantUsers|tenant_users/.test(text)) return []
    const sf = parse(file, text)
    return linesOf(file, sf, node => readsMembers(node) && !saysWho(node, sf))
  })
}

// ------------------------------------------------------------------ names

/** A name a scope declares: the identifier, and the declaration it stands in. */
interface Declared {
  readonly id: ts.Identifier
  readonly node:
    | ts.VariableDeclaration
    | ts.ParameterDeclaration
    | ts.BindingElement
    | ts.FunctionDeclaration
    | ts.ImportSpecifier
}

const scopes = new WeakMap<ts.Node, ReadonlyMap<string, Declared>>()

function declaredIn(scope: ts.Node): ReadonlyMap<string, Declared> {
  const known = scopes.get(scope)
  if (known) return known
  const names = new Map<string, Declared>()
  const bind = (node: ts.VariableDeclaration | ts.ParameterDeclaration | ts.BindingElement) => {
    if (ts.isIdentifier(node.name)) names.set(node.name.text, { id: node.name, node })
    else for (const e of node.name.elements) if (ts.isBindingElement(e)) bind(e)
  }
  const list = (init: ts.Node | undefined) => {
    if (init && ts.isVariableDeclarationList(init)) init.declarations.forEach(bind)
  }
  if (ts.isFunctionLike(scope)) for (const p of scope.parameters) if (ts.isParameter(p)) bind(p)
  if (ts.isForStatement(scope) || ts.isForOfStatement(scope)) list(scope.initializer)
  if (ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isCaseOrDefaultClause(scope)) {
    for (const s of scope.statements) {
      if (ts.isVariableStatement(s)) list(s.declarationList)
      else if (ts.isFunctionDeclaration(s) && s.name)
        names.set(s.name.text, { id: s.name, node: s })
      else if (ts.isImportDeclaration(s)) {
        const named = s.importClause?.namedBindings
        if (named && ts.isNamedImports(named))
          for (const e of named.elements) names.set(e.name.text, { id: e.name, node: e })
      }
    }
  }
  scopes.set(scope, names)
  return names
}

/** What an identifier names, by the nearest scope around it that declares it. */
function resolve(id: ts.Identifier): Declared | undefined {
  for (let n: ts.Node | undefined = id.parent; n; n = n.parent) {
    const found = declaredIn(n).get(id.text)
    if (found) return found
  }
  return undefined
}

/** Whether an identifier is read as a value here, not the name of a property or a declaration. */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent
  if (ts.isPropertyAccessExpression(p)) return p.expression === id
  if (ts.isPropertyAssignment(p)) return p.initializer === id
  if (ts.isBindingElement(p) || ts.isVariableDeclaration(p) || ts.isParameter(p))
    return p.initializer === id
  return (
    !(ts.isImportSpecifier(p) || ts.isFunctionLike(p) || ts.isMethodDeclaration(p)) ||
    (ts.isArrowFunction(p) && p.body === id)
  )
}

/** Every place in the file that reads what `declared` names. */
function referencesTo(declared: Declared): ts.Identifier[] {
  const found: ts.Identifier[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isIdentifier(node) &&
      node.text === declared.id.text &&
      isReference(node) &&
      resolve(node)?.id === declared.id
    )
      found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(declared.id.getSourceFile())
  return found
}

/** The name a file imports `id` under, or its own. */
function originalName(id: ts.Identifier): string {
  const node = resolve(id)?.node
  return node && ts.isImportSpecifier(node) ? (node.propertyName ?? node.name).text : id.text
}

/** The last name of what a call calls: `staffOnly` of `staffOnly(…)` and of `auth.staffOnly(…)`. */
function calledName(call: ts.CallExpression): string {
  const callee = call.expression
  if (ts.isIdentifier(callee)) return originalName(callee)
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : ''
}

function bare(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
    ? bare(node.expression)
    : node
}

const contains = (outer: ts.Node, inner: ts.Node) =>
  outer.pos <= inner.pos && inner.end <= outer.end

const some = (node: ts.Node, test: (n: ts.Node) => boolean): boolean =>
  test(node) || ts.forEachChild(node, n => some(n, test) || undefined) === true

// ------------------------------------------------------------------ what reads the table

/** Whether an expression is the drizzle table: by name, off a schema, or by a const or an alias. */
function isTable(expression: ts.Expression): boolean {
  const node = bare(expression)
  if (ts.isPropertyAccessExpression(node)) return node.name.text === TABLE
  if (ts.isElementAccessExpression(node))
    return ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === TABLE
  if (ts.isCallExpression(node)) {
    const [table] = node.arguments
    return /^(?:alias|aliasedTable)$/.test(calledName(node)) && !!table && isTable(table)
  }
  if (!ts.isIdentifier(node)) return false
  const declared = resolve(node)?.node
  if (!declared) return node.text === TABLE
  if (ts.isImportSpecifier(declared)) return originalName(node) === TABLE
  if (ts.isBindingElement(declared)) return keyOf(declared) === TABLE
  if (ts.isVariableDeclaration(declared))
    return !!declared.initializer && isTable(declared.initializer)
  return node.text === TABLE
}

const keyOf = (e: ts.BindingElement) => (e.propertyName ?? e.name).getText()

function readsMembers(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const [table] = node.arguments
    return READS.test(node.expression.name.text) && table !== undefined && isTable(table)
  }
  if (ts.isPropertyAccessExpression(node) && node.name.text === TABLE) {
    const parent = node.expression
    return ts.isPropertyAccessExpression(parent) && parent.name.text === 'query'
  }
  if (ts.isTaggedTemplateExpression(node)) return sqlReadsMembers(node.template)
  return (
    (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) &&
    ts.isCallExpression(node.parent) &&
    /^(?:raw|execute|unsafe)$/.test(calledName(node.parent)) &&
    sqlReadsMembers(node)
  )
}

/** SQL that reads the table by its name, or by the drizzle table put in; its comments left out. */
function sqlReadsMembers(sql: ts.TemplateLiteral | ts.StringLiteral): boolean {
  const text = ts.isTemplateExpression(sql)
    ? sql.head.text +
      sql.templateSpans
        .map(s => (isTable(s.expression) ? 'tenant_users' : '$1') + s.literal.text)
        .join('')
    : sql.text
  return SQL_READS.test(text.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, ' '))
}

// ------------------------------------------------------------------ whether it says who counts

const SAYS_WHO = new Set(['staffOnly', 'isExternalRole'])

/** Whether the query that `read` is part of says which members it means. */
function saysWho(read: ts.Node, sf: ts.SourceFile): boolean {
  const answers = new Map<ts.Node, boolean>()
  /** Each name and expression is asked once; one asked about while it is being answered adds nothing. */
  const once = (node: ts.Node, ask: () => boolean): boolean => {
    const known = answers.get(node)
    if (known !== undefined) return known
    answers.set(node, false)
    const answer = ask()
    answers.set(node, answer)
    return answer
  }

  /** Whether an expression, or what it is built from, says so. `left`: subtrees that do not count. */
  const says = (node: ts.Node, left: readonly ts.Node[], from: ts.Node): boolean => {
    if (left.includes(node)) return false
    // Another query's answer is not this one's filter.
    if (ts.isAwaitExpression(node) && !contains(node, from)) return false
    if (ts.isCallExpression(node) && SAYS_WHO.has(calledName(node))) return true
    if (ts.isIdentifier(node) && isReference(node)) {
      if (SAYS_WHO.has(originalName(node)) && ts.isCallExpression(node.parent)) return true
      const declared = resolve(node)
      return !!declared && once(declared.node, () => builtSaying(declared))
    }
    return ts.forEachChild(node, n => says(n, left, from) || undefined) === true
  }

  /** Whether what a name was given says so: its value, a condition added to it, its callers' argument. */
  const builtSaying = (declared: Declared): boolean => {
    const { node } = declared
    if (ts.isImportSpecifier(node)) return false
    if (ts.isFunctionDeclaration(node)) return !!node.body && says(node.body, [], node.body)
    if (ts.isParameter(node)) {
      const at = node.parent.parameters.indexOf(node)
      const calls = callsOf(node.parent)
      return (
        calls.length > 0 &&
        calls.every(c => {
          const given = c.arguments[at]
          return !!given && says(given, [], given)
        })
      )
    }
    const init = initializerOf(node)
    if (init && says(init, [], read)) return true
    return referencesTo(declared).some(ref => {
      const p = ref.parent
      if (ts.isBinaryExpression(p) && isAssignment(p) && p.left === ref)
        return says(p.right, [], read)
      return (
        ts.isPropertyAccessExpression(p) &&
        /^(?:push|unshift)$/.test(p.name.text) &&
        ts.isCallExpression(p.parent) &&
        p.parent.arguments.some(a => says(a, [], read))
      )
    })
  }

  /** Whether the expression `node` is part of says so, or what is done with its value. */
  const flows = (node: ts.Node, inner: readonly ts.Node[] = []): boolean =>
    once(node, () => flowsOn(node, inner))

  const flowsOn = (node: ts.Node, inner: readonly ts.Node[]): boolean => {
    const { top, left } = wholeOf(node)
    if (says(top, [...left, ...inner], node)) return true
    const p = top.parent
    if (ts.isVariableDeclaration(p)) return namesOf(p.name, node).some(used)
    if (ts.isForOfStatement(p) && p.expression === top) {
      return (
        ts.isVariableDeclarationList(p.initializer) &&
        p.initializer.declarations.some(d => namesOf(d.name, node).some(used))
      )
    }
    if (ts.isBinaryExpression(p) && isAssignment(p) && ts.isIdentifier(p.left)) {
      const declared = resolve(p.left)
      return !!declared && used(declared.id)
    }
    if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === top)) return returned(p)
    return false
  }

  const used = (id: ts.Identifier): boolean =>
    referencesTo({ id, node: id.parent as Declared['node'] }).some(ref => flows(ref))

  /** The value a function returns: judged where it is called, when every call is in this file. */
  const returned = (at: ts.Node): boolean => {
    let fn: ts.Node = at
    while (!ts.isFunctionLike(fn)) {
      if (ts.isSourceFile(fn)) return false
      fn = fn.parent
    }
    if (ts.isCallExpression(fn.parent) && fn.parent.expression !== fn) return flows(fn.parent, [fn])
    // The function's name leads back into it, where another query's filter may be.
    answers.set(ts.isVariableDeclaration(fn.parent) ? fn.parent : fn, false)
    const calls = callsOf(fn)
    return calls.length > 0 && calls.every(c => flows(c))
  }

  return flows(read) || asksForCheckedRole(read, sf)
}

const isAssignment = (node: ts.BinaryExpression) =>
  node.operatorToken.kind === ts.SyntaxKind.EqualsToken

/** The value a variable was declared with; for a destructured name, the value it is taken from. */
function initializerOf(
  node: ts.VariableDeclaration | ts.BindingElement
): ts.Expression | undefined {
  let n: ts.Node = node
  while (ts.isBindingElement(n)) n = n.parent.parent
  return ts.isVariableDeclaration(n) ? n.initializer : undefined
}

/** The calls of a function the file names and only calls; none when it may be called elsewhere. */
function callsOf(fn: ts.Node): ts.CallExpression[] {
  const named = ts.isFunctionDeclaration(fn) ? fn : fn.parent
  if (!ts.isFunctionDeclaration(named) && !ts.isVariableDeclaration(named)) return []
  const statement = ts.isFunctionDeclaration(named) ? named : named.parent.parent
  const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined
  if (modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) return []
  if (!named.name || !ts.isIdentifier(named.name)) return []
  const refs = referencesTo({ id: named.name, node: named })
  const calls = refs.flatMap(ref =>
    ts.isCallExpression(ref.parent) && ref.parent.expression === ref ? [ref.parent] : []
  )
  return calls.length === refs.length ? calls : []
}

/** The names a value is bound to; of `const [a, b] = await Promise.all([…])`, the one at its place. */
function namesOf(name: ts.BindingName, value: ts.Node): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name]
  if (ts.isArrayBindingPattern(name)) {
    const list = name.parent.initializer && allOf(name.parent.initializer)
    const at = list ? list.elements.findIndex(e => contains(e, value)) : -1
    const one = name.elements[at]
    if (at >= 0) return one && ts.isBindingElement(one) ? namesOf(one.name, value) : []
  }
  return name.elements.flatMap(e => (ts.isBindingElement(e) ? namesOf(e.name, value) : []))
}

/** The list given to `await Promise.all([…])`. */
function allOf(node: ts.Expression): ts.ArrayLiteralExpression | undefined {
  const call = ts.isAwaitExpression(node) ? bare(node.expression) : node
  if (!ts.isCallExpression(call) || calledName(call) !== 'all') return undefined
  const [list] = call.arguments
  return list && ts.isArrayLiteralExpression(list) ? list : undefined
}

/**
 * The whole expression a query is part of, and the parts of it that are not about this query: a
 * list's or an object's other members, and an argument or a branch beside it with a query of its own.
 */
function wholeOf(node: ts.Node): { top: ts.Node; left: ts.Node[] } {
  const left: ts.Node[] = []
  const beside = (nodes: readonly ts.Node[], at: ts.Node, all = false) => {
    left.push(...nodes.filter(n => n !== at && (all || some(n, readsMembers))))
  }
  let top = node
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isArrayLiteralExpression(p)) beside(p.elements, top, true)
    else if (ts.isObjectLiteralExpression(p)) beside(p.properties, top, true)
    else if (ts.isConditionalExpression(p)) beside([p.whenTrue, p.whenFalse], top)
    else if (ts.isBinaryExpression(p)) {
      if (isAssignment(p)) break
      beside([p.left, p.right], top)
    } else if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      if (p.expression !== top) beside(p.arguments ?? [], top)
    } else if (!(ts.isPropertyAssignment(p) || ts.isTemplateSpan(p) || ts.isExpression(p))) break
    else if (ts.isFunctionLike(p)) break
    top = p
  }
  return { top, left }
}

/** Whether the query asks for a role that `isExternalRole(…, role)` was asked about beside it. */
function asksForCheckedRole(read: ts.Node, sf: ts.SourceFile): boolean {
  let scope: ts.Node = read
  while (!ts.isFunctionLike(scope)) {
    if (ts.isSourceFile(scope)) return false
    scope = scope.parent
  }
  const checked = new Set<string>()
  some(scope, n => {
    const role = ts.isCallExpression(n) && calledName(n) === 'isExternalRole' && n.arguments[1]
    if (role) checked.add(role.getText(sf))
    return false
  })
  return (
    checked.size > 0 &&
    some(wholeOf(read).top, n => ts.isExpression(n) && checked.has(n.getText(sf)))
  )
}

// ------------------------------------------------------------------ the browser's lists

/**
 * Every list of members the app's pages ask for without `kind: 'staff'`: `useMembers({ … })`, or a
 * request for `/api/members` written out. What a person picks a colleague from.
 */
export function memberLists(files: readonly string[], root: string): MemberQuery[] {
  const isPage = (file: string) =>
    /^src\/(?:.+\/)?ui\//.test(file) &&
    !/(?:^|\/)tests\//.test(file) &&
    !LISTS_EVERYBODY.includes(file)
  return files.filter(isPage).flatMap(file => {
    const text = readFileSync(path.join(root, file), 'utf8')
    if (!/useMembers|membersQueryOptions|\/api\/members|listMembersRoute/.test(text)) return []
    return linesOf(file, parse(file, text), node => listsMembers(node) && !listsStaff(node))
  })
}

function listsMembers(node: ts.Node): boolean {
  if (ts.isCallExpression(node)) {
    const [first] = node.arguments
    const called = calledName(node)
    return (
      /^(?:useMembers|membersQueryOptions)$/.test(called) ||
      (called === 'callRoute' && !!first && first.getText() === 'listMembersRoute')
    )
  }
  if (ts.isStringLiteralLike(node)) return /\/api\/members(?:\?|$)/.test(node.text)
  return (
    ts.isTemplateExpression(node) &&
    /\/api\/members(?:\?|$)|\$\{listMembersRoute\.path\}/.test(node.getText().slice(1, -1))
  )
}

/** Whether a list {@link listsMembers} found asks for staff: in its own arguments, or its request's. */
function listsStaff(node: ts.Node): boolean {
  if (ts.isCallExpression(node)) return node.arguments.some(a => asksForStaff(a))
  let url = node as ts.Expression
  while (ts.isBinaryExpression(url.parent) || ts.isParenthesizedExpression(url.parent))
    url = url.parent
  return (
    asksForStaff(url) ||
    (ts.isCallExpression(url.parent) && url.parent.arguments.some(a => asksForStaff(a)))
  )
}

/** Whether a filter, or a URL, always carries the kind `staff`. */
function asksForStaff(expression: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): boolean {
  const node = bare(expression)
  if (seen.has(node)) return false
  const ask = (e: ts.Expression) => asksForStaff(e, new Set([...seen, node]))
  if (ts.isConditionalExpression(node)) return ask(node.whenTrue) && ask(node.whenFalse)
  if (ts.isBinaryExpression(node)) return ask(node.left) || ask(node.right)
  if (ts.isStringLiteralLike(node)) return /[?&]kind=staff(?![\w-])/.test(node.text)
  if (ts.isTemplateExpression(node)) {
    const text = node.templateSpans.reduce(
      (t, s) => t + (isStaff(s.expression) ? 'staff' : '-') + s.literal.text,
      node.head.text
    )
    return /[?&]kind=staff(?![\w-])/.test(text) || node.templateSpans.some(s => ask(s.expression))
  }
  if (ts.isObjectLiteralExpression(node)) {
    const kind = node.properties.find(p => p.name?.getText() === 'kind')
    if (kind) {
      return ts.isPropertyAssignment(kind)
        ? isStaff(kind.initializer)
        : ts.isShorthandPropertyAssignment(kind) && isStaff(kind.name)
    }
    return node.properties.some(
      p =>
        (ts.isSpreadAssignment(p) && ask(p.expression)) ||
        (ts.isPropertyAssignment(p) && p.name.getText() === 'query' && ask(p.initializer)) ||
        (ts.isShorthandPropertyAssignment(p) && p.name.text === 'query' && ask(p.name))
    )
  }
  if (ts.isNewExpression(node)) return (node.arguments ?? []).some(ask)
  if (ts.isCallExpression(node)) {
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'toString')
      return ask(node.expression.expression)
    const [made] = node.arguments
    return (
      calledName(node) === 'useMemo' &&
      !!made &&
      ts.isArrowFunction(made) &&
      !ts.isBlock(made.body) &&
      ask(made.body)
    )
  }
  const declared = ts.isIdentifier(node) ? resolve(node) : undefined
  if (!declared || !ts.isVariableDeclaration(declared.node)) return false
  return (
    (!!declared.node.initializer && ask(declared.node.initializer)) ||
    referencesTo(declared).some(({ parent }) => {
      if (!ts.isPropertyAccessExpression(parent) || !ts.isCallExpression(parent.parent))
        return false
      const [key, value] = parent.parent.arguments
      return (
        /^(?:set|append)$/.test(parent.name.text) &&
        key?.getText().slice(1, -1) === 'kind' &&
        !!value &&
        isStaff(value)
      )
    })
  )
}

/** Whether an expression is the word `staff`: written, or a const that is. */
function isStaff(expression: ts.Expression): boolean {
  const node = bare(expression)
  if (ts.isStringLiteralLike(node)) return node.text === 'staff'
  const declared = ts.isIdentifier(node) ? resolve(node)?.node : undefined
  return (
    !!declared &&
    ts.isVariableDeclaration(declared) &&
    (declared.parent.flags & ts.NodeFlags.Const) !== 0 &&
    !!declared.initializer &&
    isStaff(declared.initializer)
  )
}

/**
 * What the check fails on, a line each with its fix: every query and list that leaves out who counts
 * and is not in `everybody` (a file → why it means outside people too), and every entry there that
 * excuses nothing. None in an app with no `external` role, whose sources are not read.
 */
export function staffQueryProblems(input: {
  readonly external: readonly string[]
  readonly queries: () => readonly MemberQuery[]
  readonly lists: () => readonly MemberQuery[]
  readonly everybody: object
}): string[] {
  if (input.external.length === 0) return []
  const queries = input.queries()
  const lists = input.lists()
  const outside = input.external.join(', ')
  const named = new Set([...queries, ...lists].map(q => q.file))
  const excused = (q: MemberQuery) => q.file in input.everybody
  const everybody =
    'or, when it means outside people too, list the file in apps/web/src/kit-checks.ts under `everyMemberQueries` with why'
  return [
    ...queries
      .filter(q => !excused(q))
      .map(
        q =>
          `${q.file}:${q.line} reads tenant_users, where outside people (${outside}) are too: add ` +
          "staffOnly(ctx) from '@rocketflare/kit-sdk/auth' to its where (a service without a context: " +
          `staffOnly(contracts), from '@rocketflare/shared/contracts'), ${everybody}`
      ),
    ...lists
      .filter(q => !excused(q))
      .map(
        q =>
          `${q.file}:${q.line} lists the members, outside people (${outside}) included: ask for ` +
          `kind: 'staff' (?kind=staff), ${everybody}`
      ),
    ...Object.keys(input.everybody)
      .filter(file => !named.has(file))
      .map(file => `kit-checks.ts everyMemberQueries: ${file} has no such query now, drop it`),
  ]
}
