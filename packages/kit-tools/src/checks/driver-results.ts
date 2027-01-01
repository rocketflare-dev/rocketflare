/**
 * The driver seam scanner (`driver-results`, a kit check). `apps/web/src` runs on two drivers, and the one place they differ is the shape of a raw
 * result. postgres.js returns the rows array itself (with `.count`); Neon returns `{ rows,
 * rowCount }`. `Database` is the base both share, so `db.execute()` is typed `unknown` and most
 * wrong reads are type errors already. What still compiles is a CAST — `(await db.execute(…)) as
 * unknown as Row[]`, `(result as unknown as { count })` — and that passes every test on one driver
 * and breaks on the other. The gate runs `postgres`, so without this scan a postgres.js-only read
 * would first fail on a fresh copy's `neon` deployment.
 *
 * The rules, over every `.ts`/`.tsx` under `src/` (installed plugins included) except
 * `db/client.ts`, which is where the two shapes are read:
 * 1. an `execute(…)` result is never cast, indexed or read for `.rows` / `.rowCount` / `.count` /
 *    `.length` — pass it to `rows()` or `affected()` from `@/db/client` instead;
 * 2. no cast to a type literal that gives a `count`, `rowCount` or `rows` member a CONCRETE type
 *    (`as { count?: number }` — a result read by hand, trusting one driver's shape) — `affected()`.
 *    A member typed `unknown` is allowed: the code then has to check it at runtime, which is what
 *    a reader of BOTH shapes looks like (the analytics plugin's own `rowsOf` / `affectedRows`,
 *    which it keeps because it supports kits from before `rows()` existed);
 * 3. no driver import (`postgres`, `@neondatabase/serverless`, `drizzle-orm/postgres-js`,
 *    `drizzle-orm/neon-*`) — `openDatabase` picks the driver;
 * 4. no SQLSTATE read by hand (`err.code === '23505'`, `case '40001':` on a `.code`) — drizzle
 *    wraps each driver's error differently, so `pgErrorCode()` / `isUniqueViolation()` from
 *    `@/db/client` walk the chain; nor postgres.js's `constraint_name` (Neon says `constraint`) —
 *    `isUniqueViolation(err, constraint)`;
 * 5. no session state outside a transaction. neon-http runs every query on a FRESH connection, so
 *    a statement-level `SET`, `set_config(…, false)`, a session advisory lock
 *    (`pg_advisory_lock`, not `pg_advisory_xact_lock`) or a `CREATE TEMP TABLE` works under
 *    postgres.js and is silently gone by the next query under `neon`. Inside a callback passed to
 *    `.transaction(…)`, `transaction(…)` or `withTenantScope(…)` both drivers hold one connection,
 *    so it is allowed there. `LISTEN` / `UNLISTEN` are refused everywhere: neon-http has no
 *    notifications at all.
 *
 * This scanner is half of the driver seam; the driver kit check
 * (`packages/kit-testkit/checks/driver/`) is the other half. The check that runs it over a checkout
 * is `packages/kit-testkit/checks/config/driver-results.test.ts`; its rules, over samples and
 * fixture trees, are `packages/kit-tools/tests/config/driver-results.test.ts`.
 * A new divergence gets a rule here or a normalisation in `db/client.ts` — never a skipped test.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { kitFile } from '../repository/kit-files.mjs'
import { hidesWords } from './escapes'
import type { CheckFinding } from './node-apis'

/**
 * The one file the drivers may differ in (kit-core's `db/client`, wherever kit-core is), relative
 * to `root` (`apps/web`) as `sourceFiles` lists it.
 */
function exempt(root: string): string {
  const repoRoot = path.resolve(root, '../..')
  return path
    .relative(root, path.join(repoRoot, kitFile('kit-core/db/client', { repoRoot })))
    .split(path.sep)
    .join('/')
}
const DRIVER_MODULES = [
  /^postgres$/,
  /^@neondatabase\/serverless$/,
  /^drizzle-orm\/postgres-js(\/|$)/,
  /^drizzle-orm\/neon-/,
]
const RESULT_MEMBERS = new Set(['rows', 'rowCount', 'count', 'length'])
/** A Postgres SQLSTATE: five characters, a digit class first (`23505`, `40001`, `42P01`). */
const SQLSTATE = /^[0-9][0-9A-Z]{4}$/
/** Session-level state: fine on one held connection, gone by the next neon-http query. */
const SESSION_STATE: Array<[RegExp, string]> = [
  [/^\s*set\s+(?!local\b)/i, 'SET'],
  [/set_config\s*\([^;]*?,\s*false\s*\)/i, 'set_config(…, false)'],
  [/\bpg_(try_)?advisory_lock(_shared)?\s*\(/i, 'a session advisory lock'],
  [/\bcreate\s+(temp|temporary)\s+table\b/i, 'CREATE TEMP TABLE'],
]
const NO_NOTIFICATIONS = /^\s*(listen|unlisten)\b/i
const TRANSACTION_CALLEES = new Set(['transaction', 'withTenantScope'])

/**
 * Every violation in `files` (as the test kit lists the sources under `root`, `apps/web`):
 * `src/**` and every workspace package's `src/**`, so code moved into a kit package is held to
 * the seam too.
 */
export function driverSeamFindings(files: readonly string[], root: string): CheckFinding[] {
  return driverSeamScannedFiles(files, root).flatMap(rel =>
    findDriverViolations(rel, readFileSync(path.join(root, rel), 'utf8'))
  )
}

/**
 * kit-tools, by name: the database tooling (the migrator, the role and grant phases, the migration
 * check, their SQL helpers) runs in Node before any app code, opens the connection the driver
 * names itself and reads each driver's errors as it must. It is the migrator, not the app's seam.
 */
const TOOLING = /(^|\/)packages\/kit-tools\//

/**
 * The files the seam is checked over, as `sourceFiles` lists them: all but the client itself and
 * the tooling (`TOOLING`).
 */
export function driverSeamScannedFiles(files: readonly string[], root: string): string[] {
  const client = exempt(root)
  return files.filter(rel => !rel.endsWith('.d.ts') && rel !== client && !TOOLING.test(rel))
}

/** `rel`, once per `.execute(…)` call it makes. */
export function executeCalls(rel: string, root: string): string[] {
  const text = readFileSync(path.join(root, rel), 'utf8')
  if (!text.includes('.execute(')) return []
  const out: string[] = []
  const visit = (node: ts.Node): void => {
    if (isExecuteCall(node)) out.push(rel)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true))
  return out
}

/** Climb through `await` and parentheses to the expression that consumes the call's value. */
function consumer(node: ts.Node): ts.Node {
  let current = node
  while (ts.isAwaitExpression(current.parent) || ts.isParenthesizedExpression(current.parent)) {
    current = current.parent
  }
  return current.parent
}

function isExecuteCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'execute'
  )
}

/** `x.code` (or `x?.code`), the member a driver error's SQLSTATE sits on. */
function isCodeAccess(node: ts.Node): boolean {
  while (ts.isParenthesizedExpression(node)) node = node.expression
  return ts.isPropertyAccessExpression(node) && node.name.text === 'code'
}

function isSqlstateLiteral(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) && SQLSTATE.test(node.text)
}

/** The static text of a `sql\`…\`` template or a `sql.raw('…')` call, placeholders as `$`. */
function sqlText(node: ts.Node): string | null {
  if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'sql') {
    const t = node.template
    if (ts.isNoSubstitutionTemplateLiteral(t)) return t.text
    return [t.head.text, ...t.templateSpans.map(span => span.literal.text)].join('$')
  }
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'sql' &&
    node.expression.name.text === 'raw' &&
    node.arguments[0] &&
    ts.isStringLiteralLike(node.arguments[0])
  ) {
    return node.arguments[0].text
  }
  return null
}

/** Inside a function passed to `.transaction(…)`, `transaction(…)` or `withTenantScope(…)`. */
function insideTransaction(node: ts.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (!ts.isArrowFunction(current) && !ts.isFunctionExpression(current)) continue
    const call = current.parent
    if (!call || !ts.isCallExpression(call) || !call.arguments.includes(current as ts.Expression)) {
      continue
    }
    const callee = call.expression
    const name = ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : ts.isIdentifier(callee)
        ? callee.text
        : ''
    if (TRANSACTION_CALLEES.has(name)) return true
  }
  return false
}

/**
 * Whether a text holds a word every violation needs: one test a rule, each wider than its rule. A
 * text that passes none is clean and is not parsed.
 */
function mayViolate(text: string): boolean {
  return (
    /\b(?:execute|constraint_name)\b/.test(text) ||
    (/\bas\b/.test(text) && /\b(?:count|rowCount|rows)\b/.test(text)) ||
    /['"](?:postgres|@neondatabase\/|drizzle-orm\/(?:postgres-js|neon-))/.test(text) ||
    (/\bcode\b/.test(text) && /['"`][0-9][0-9A-Z]{4}['"`]/.test(text)) ||
    (/\bsql\b/.test(text) && /(?:set|set_config|listen|temp|temporary)\b|advisory/i.test(text))
  )
}

/** Every violation in one file; `file` is how the findings name it. */
export function findDriverViolations(file: string, text: string): CheckFinding[] {
  if (!mayViolate(text) && !hidesWords(text)) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: CheckFinding[] = []
  const at = (node: ts.Node, message: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    found.push({ file, line: line + 1, message })
  }
  const visit = (node: ts.Node) => {
    if (isExecuteCall(node)) {
      const parent = consumer(node)
      if (ts.isAsExpression(parent)) at(node, 'execute() result cast — use rows() / affected()')
      else if (ts.isElementAccessExpression(parent)) {
        at(node, 'execute() result indexed — use rows()')
      } else if (ts.isPropertyAccessExpression(parent) && RESULT_MEMBERS.has(parent.name.text)) {
        at(node, `execute() result .${parent.name.text} — use rows() / affected()`)
      }
    }
    if (ts.isAsExpression(node) && ts.isTypeLiteralNode(node.type)) {
      const member = node.type.members.find(
        m =>
          ts.isPropertySignature(m) &&
          ts.isIdentifier(m.name) &&
          ['count', 'rowCount', 'rows'].includes(m.name.text) &&
          m.type?.kind !== ts.SyntaxKind.UnknownKeyword
      )
      if (member?.name && ts.isIdentifier(member.name)) {
        at(node, `cast to { ${member.name.text} } — a query result read by hand, use affected()`)
      }
    }
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      DRIVER_MODULES.some(re => re.test((node.moduleSpecifier as ts.StringLiteral).text))
    ) {
      at(node, `imports the driver '${node.moduleSpecifier.text}' — use openDatabase()`)
    }
    if (
      ts.isBinaryExpression(node) &&
      [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(
        node.operatorToken.kind
      ) &&
      ((isCodeAccess(node.left) && isSqlstateLiteral(node.right)) ||
        (isCodeAccess(node.right) && isSqlstateLiteral(node.left)))
    ) {
      at(node, 'SQLSTATE read by hand — use pgErrorCode() / isUniqueViolation()')
    }
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'constraint_name') {
      at(node, 'constraint read by hand — use isUniqueViolation(err, constraint)')
    }
    if (
      ts.isCaseClause(node) &&
      isSqlstateLiteral(node.expression) &&
      isCodeAccess(node.parent.parent.expression)
    ) {
      at(node, 'SQLSTATE read by hand — switch on pgErrorCode(err)')
    }
    const text = sqlText(node)
    if (text !== null) {
      if (NO_NOTIFICATIONS.test(text)) {
        at(
          node,
          'LISTEN / UNLISTEN — neon-http has no notifications; use a queue or the realtime DO'
        )
      }
      const session = SESSION_STATE.find(([re]) => re.test(text))
      if (session && !insideTransaction(node)) {
        at(
          node,
          `${session[1]} outside a transaction — neon-http runs each query on a fresh ` +
            'connection; run it inside db.transaction()'
        )
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}
