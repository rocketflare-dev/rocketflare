/**
 * The member-query scanner (`staff-queries`, a kit check). In an app with an external role
 * (`external: true`), an outside person holds a row in `tenant_users` like a colleague does, so a
 * query that means "our people" and was written before the role names partners and customers too.
 *
 * What it finds: each function of the app's own server code that reads `tenant_users` (a drizzle
 * `from`, join or `query.tenantUsers`, under an alias too, or SQL that names the table) and says
 * nothing of who counts: no `staffOnly`, no `isExternalRole` (`@rocketflare/kit-sdk/auth`). Which
 * people a query should name is the app's to say, so the check warns and never fails an app.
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
const READS = /^(?:from|(?:inner|left|right|full)Join)$/
const SQL_READS = /\b(?:from|join)\s+"?tenant_users\b/i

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
  return ts.isTaggedTemplateExpression(node) && SQL_READS.test(node.template.getText(sf))
}

/** The outermost function around a node, whose text is where a filter may be written. */
function functionOf(node: ts.Node): ts.Node {
  let scope: ts.Node = node
  for (let n = node.parent; n && !ts.isSourceFile(n); n = n.parent) {
    if (ts.isFunctionLike(n)) scope = n
  }
  return scope
}
