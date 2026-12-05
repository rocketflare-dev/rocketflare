/**
 * The conformance suite stays a conformance suite (tests/driver/CLAUDE.md).
 *
 * `tests/driver/` proves the driver seam: it runs the database conformance suites
 * (`@testkit/conformance/database`) over this app's database, and each of their tests states one
 * equivalence and passes UNCHANGED under `postgres` and `neon`. The easy wrong fix for a test that
 * fails under one driver is to skip it there, or to branch its expectation on the driver — both of
 * which turn a seam bug into a green gate. So, over every file in the directory and the suites:
 *
 * 1. no `.skip`, `.skipIf`, `.runIf`, `.todo` or `.only` on `describe` / `it` / `test` — except the
 *    one skipped test `notComposed` registers in the conformance marker (`conformance/index.ts`) in
 *    place of a case whose unit the app does not compose: it depends on the app's units, never on
 *    the driver, so both passes see the same;
 * 2. no conditional on the driver (`if`, `?:`, `&&`, `||`, `??`, `switch` naming `driver`,
 *    `DATABASE_DRIVER` or `databaseDriver(…)`) INSIDE a test. Setup may still pick what to dial
 *    per driver (`implementation.ts` points the proxy at the dead port), because that is setup,
 *    not an expectation.
 *
 * The implementation the suites run over is the driver the environment selects, so the second
 * pass really is the other driver. And the suites ship to every copy: no `kitOnly` glob in
 * `.rocketflare.json` may reach them.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'
import { databaseImplementation } from '../driver/implementation'

const DRIVER_DIR = path.resolve(__dirname, '../driver')
/** The suites the directory runs, kept in the test kit. */
const SUITES = [
  path.resolve(__dirname, '../../../../packages/kit-testkit/src/conformance/index.ts'),
  path.resolve(__dirname, '../../../../packages/kit-testkit/src/conformance/database.ts'),
]
const REPO = path.resolve(__dirname, '../../../..')
const RUNNERS = new Set(['describe', 'it', 'test'])
const MODIFIERS = new Set(['skip', 'skipIf', 'runIf', 'todo', 'only'])

function namesTheDriver(node: ts.Node): boolean {
  let found = false
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && ['driver', 'databaseDriver', 'DATABASE_DRIVER'].includes(n.text)) {
      found = true
    }
    if (!found) ts.forEachChild(n, visit)
  }
  visit(node)
  return found
}

/** Is this node inside the callback of an `it(…)` / `test(…)` call? */
function insideATest(node: ts.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (!ts.isArrowFunction(current) && !ts.isFunctionExpression(current)) continue
    const call = current.parent
    if (call && ts.isCallExpression(call) && ts.isIdentifier(call.expression)) {
      if (call.expression.text === 'it' || call.expression.text === 'test') return true
    }
  }
  return false
}

function conditionOf(node: ts.Node): ts.Node | null {
  if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
    return ts.isIfStatement(node) ? node.expression : node.condition
  }
  if (ts.isSwitchStatement(node)) return node.expression
  if (
    ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ].includes(node.operatorToken.kind)
  ) {
    return node.left
  }
  return null
}

/** The marker's unit gate: the one place a skip is allowed (point 1 above). */
const UNIT_GATE = { file: 'index.ts', fn: 'notComposed' }

/** Is this node inside the body of `function <name>(…)`? */
function insideFunctionNamed(node: ts.Node, name: string): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionDeclaration(current) && current.name?.text === name) return true
  }
  return false
}

function findConformanceViolations(file: string, text: string): string[] {
  const gate = path.basename(file) === UNIT_GATE.file && file.includes('/conformance/')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const at = (node: ts.Node, message: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    found.push(`${path.basename(file)}:${line + 1} ${message}`)
  }
  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      RUNNERS.has(node.expression.text) &&
      MODIFIERS.has(node.name.text) &&
      !(gate && node.name.text === 'skip' && insideFunctionNamed(node, UNIT_GATE.fn))
    ) {
      at(node, `${node.expression.text}.${node.name.text} — the conformance suite runs every test`)
    }
    const condition = conditionOf(node)
    if (condition && namesTheDriver(condition) && insideATest(node)) {
      at(node, 'a test branches on the driver — an equivalence holds under both, unchanged')
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function driverFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return driverFiles(full)
    return /\.tsx?$/.test(entry.name) ? [full] : []
  })
}

describe('the driver conformance suite (tests/driver/)', () => {
  it('skips nothing and expects the same under both drivers', () => {
    const files = [...driverFiles(DRIVER_DIR), ...SUITES]
    expect(files.length).toBeGreaterThan(SUITES.length)
    const violations = files.flatMap(f => findConformanceViolations(f, readFileSync(f, 'utf8')))
    expect(violations).toEqual([])
  })

  it('catches the shapes it exists for', () => {
    const sample = `
      const driver = databaseDriver(process.env)
      const env = { NEON_LOCAL_PROXY: driver === 'neon' ? 'http://127.0.0.1:1' : undefined }
      describe.skip('x', () => {})
      it.skipIf(driver === 'neon')('y', () => {})
      it.todo('z')
      describe('d', () => {
        it('a', () => {
          if (driver !== 'neon') return
          expect(1).toBe(1)
        })
        it('b', () => {
          expect(x).toEqual(driver === 'neon' ? ['x'] : '{x}')
        })
        it('c', () => {
          expect(process.env.DATABASE_DRIVER || 'postgres').toBe(driver)
        })
      })`
    const found = findConformanceViolations('/x/sample.test.ts', sample)
    expect(found.map(f => f.replace(/^\S+ /, ''))).toEqual([
      expect.stringMatching(/^describe\.skip/),
      expect.stringMatching(/^it\.skipIf/),
      expect.stringMatching(/^it\.todo/),
      expect.stringMatching(/branches on the driver/),
      expect.stringMatching(/branches on the driver/),
      expect.stringMatching(/branches on the driver/),
    ])
  })

  it('allows the unit gate’s skip in the conformance marker, and nowhere else', () => {
    const gate = `function notComposed(unit) { it.skip('not run', () => {}) }
      function other() { it.skip('x', () => {}) }`
    const inMarker = findConformanceViolations('/kit/src/conformance/index.ts', gate)
    expect(inMarker).toEqual([expect.stringMatching(/it\.skip/)])
    expect(findConformanceViolations('/kit/src/conformance/database.ts', gate)).toHaveLength(2)
  })

  it('runs over the driver the environment selects, whichever it is', () => {
    expect(databaseImplementation({ DATABASE_DRIVER: 'postgres' }).driver).toBe('postgres')
    expect(databaseImplementation({ DATABASE_DRIVER: 'neon' }).driver).toBe('neon')
    expect(databaseImplementation({}).driver).toBe('postgres')
    expect(databaseImplementation(process.env).driver).toBe(
      process.env.DATABASE_DRIVER || 'postgres'
    )
  })

  it('ships to every copy: no kitOnly glob reaches it', () => {
    const manifestPath = path.join(REPO, '.rocketflare.json')
    if (!existsSync(manifestPath)) return
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { kitOnly?: string[] }
    const shipped = [
      'apps/web/tests/driver/driver.test.ts',
      'apps/web/tests/driver/implementation.ts',
      ...SUITES.map(f => path.relative(REPO, f)),
    ]
    for (const glob of manifest.kitOnly ?? []) {
      const prefix = glob.replace(/\*.*$/, '')
      for (const file of shipped) expect(file.startsWith(prefix), `${glob}: ${file}`).toBe(false)
    }
  })
})
