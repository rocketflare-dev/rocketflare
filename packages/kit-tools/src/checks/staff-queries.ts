/**
 * The member-query scanner (`staff-queries`, a kit check). In an app with an external role
 * (`external: true`), an outside person holds a row in `tenant_users` like a colleague does, so a
 * query that means "our people" and was written before the role names partners and customers too.
 *
 * What {@link memberQueries} finds: each function of the app's own server code that reads `tenant_users` (a drizzle
 * `from`, join, `$count` or `query.tenantUsers`, under an alias too, or SQL that names the table) and
 * says nothing of who counts: no `staffOnly`, no `isExternalRole` (`@rocketflare/kit-sdk/auth`).
 * {@link memberLists} finds the browser's half: a page's list of members asked without `kind=staff`.
 * A query that does mean everybody is the app's to say, in `kit-checks.ts`.
 *
 * Its limits: the unit is the enclosing function, so a filter in a helper it calls is not seen,
 * and a query on `users` alone, which names people already chosen, is not reported.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'

/** A function that reads the organisation's members without saying which. */
export interface MemberQuery {
  readonly file: string
  readonly line: number
}

const SAYS_WHO = /\b(?:staffOnly|isExternalRole)\b/
const READS = /^(?:from|\$count|(?:inner|left|right|full)Join)$/
const SQL_READS = /\b(?:from|join)\s+"?tenant_users\b/i

/** Pages of the kit's scaffold that list everybody on purpose: the roster shows who is external. */
const LISTS_EVERYBODY = ['src/ui/pages/settings/People.tsx']

/** The app's own server sources among `files`: its domains, plugins and routes, less UI and tests. */
const isAppServer = (file: string) =>
  file.startsWith('src/') && !file.startsWith('src/ui/') && !/(?:^|\/)(?:tests|ui)\//.test(file)

/** Every such function in `files` (as the test kit lists the sources under `root`, `apps/web`). */
export function memberQueries(files: readonly string[], root: string): MemberQuery[] {
  const found: MemberQuery[] = []
  for (const file of files.filter(isAppServer)) {
    const text = readFileSync(path.join(root, file), 'utf8')
    if (!/tenantUsers|tenant_users/.test(text)) continue
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const names = tableNames(sf)
    const seen = new Set<ts.Node>()
    const visit = (node: ts.Node): void => {
      if (readsMembers(node, names, sf)) {
        const scope = functionOf(node)
        if (!seen.has(scope) && !SAYS_WHO.test(scope.getText(sf))) {
          found.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 })
        }
        seen.add(scope)
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return found
}

/** What the file calls the table: its own name, the name it imports it as, and its aliases. */
function tableNames(sf: ts.SourceFile): Set<string> {
  const names = new Set(['tenantUsers'])
  const visit = (node: ts.Node): void => {
    if (ts.isImportSpecifier(node) && node.propertyName?.text === 'tenantUsers') {
      names.add(node.name.text)
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      node.initializer.arguments.some(a => ts.isIdentifier(a) && names.has(a.text)) &&
      /^(?:alias|aliasedTable)$/.test(node.initializer.expression.getText(sf))
    ) {
      names.add(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return names
}

function readsMembers(node: ts.Node, names: ReadonlySet<string>, sf: ts.SourceFile): boolean {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const table = node.arguments[0]
    return (
      READS.test(node.expression.name.text) &&
      table !== undefined &&
      ts.isIdentifier(table) &&
      names.has(table.text)
    )
  }
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'tenantUsers') {
    const parent = node.expression
    return ts.isPropertyAccessExpression(parent) && parent.name.text === 'query'
  }
  return ts.isTaggedTemplateExpression(node) && sqlReadsMembers(node.template, names, sf)
}

/** SQL that reads the table by its name, or by the drizzle table put in after `from` or `join`. */
function sqlReadsMembers(
  sql: ts.TemplateLiteral,
  names: ReadonlySet<string>,
  sf: ts.SourceFile
): boolean {
  if (SQL_READS.test(sql.getText(sf))) return true
  if (!ts.isTemplateExpression(sql)) return false
  let before = sql.head.text
  return sql.templateSpans.some(span => {
    const read =
      /\b(?:from|join)\s+$/i.test(before) &&
      ts.isIdentifier(span.expression) &&
      names.has(span.expression.text)
    before = span.literal.text
    return read
  })
}

/**
 * Every list of members the app's pages ask for without `kind=staff`: `useMembers({ … })`, or a
 * request for `/api/members` written out. What a person picks a colleague from.
 */
export function memberLists(files: readonly string[], root: string): MemberQuery[] {
  const found: MemberQuery[] = []
  const isPage = (file: string) =>
    /^src\/(?:.+\/)?ui\//.test(file) &&
    !/(?:^|\/)tests\//.test(file) &&
    !LISTS_EVERYBODY.includes(file)
  for (const file of files.filter(isPage)) {
    const text = readFileSync(path.join(root, file), 'utf8')
    if (!/useMembers|\/api\/members|listMembersRoute/.test(text)) continue
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node): void => {
      if (listsMembers(node, sf) && !/\bkind\b/.test(node.getText(sf))) {
        found.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 })
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return found
}

function listsMembers(node: ts.Node, sf: ts.SourceFile): boolean {
  if (ts.isCallExpression(node)) {
    const called = node.expression.getText(sf)
    const [first] = node.arguments
    return (
      called === 'useMembers' ||
      (called === 'callRoute' && first !== undefined && first.getText(sf) === 'listMembersRoute')
    )
  }
  if (ts.isStringLiteralLike(node)) return /\/api\/members(?:\?|$)/.test(node.text)
  return (
    ts.isTemplateExpression(node) &&
    /\/api\/members(?:\?|$)|\$\{listMembersRoute\.path\}/.test(node.getText(sf).slice(1, -1))
  )
}

/** The outermost function around a node, whose text is where a filter may be written. */
function functionOf(node: ts.Node): ts.Node {
  let scope: ts.Node = node
  for (let n = node.parent; n && !ts.isSourceFile(n); n = n.parent) {
    if (ts.isFunctionLike(n)) scope = n
  }
  return scope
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
