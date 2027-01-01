/**
 * The driver seam scanner's rules (`src/checks/driver-results.ts`), over samples and fixture trees.
 * The scan over a checkout is a kit check, `packages/kit-testkit/checks/config/driver-results.test.ts`.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sourceFiles } from '@rocketflare/kit-testkit/fixtures/source-files'
import { afterAll, describe, expect, it } from 'vitest'
import { driverSeamFindings, findDriverViolations } from '../../src/checks/driver-results'

/** One sample's violations, `<file>:<line> <message>`. */
const violations = (sample: string) =>
  findDriverViolations('sample.ts', sample).map(f => `${f.file}:${f.line} ${f.message}`)

/** Every violation under `root` (`apps/web` of a fixture tree). */
const seamViolations = (root: string) =>
  driverSeamFindings(sourceFiles(root), root).map(f => `${f.file}:${f.line} ${f.message}`)

describe('driver-specific code (the driver seam)', () => {
  it('catches the shapes it exists for', () => {
    const sample = `
      import postgres from 'postgres'
      async function f(db: any) {
        const a = (await db.execute(sql\`select 1\`)) as unknown as Row[]
        const b = (await db.execute(sql\`select 1\`))[0]
        const c = (await db.execute(sql\`select 1\`)).rows
        const d = (result as unknown as { count?: number }).count
        const ok = rows(await db.execute(sql\`select 1\`))
        // A reader of BOTH shapes narrows to \`unknown\` and checks at runtime — allowed.
        const { count, rowCount } = result as { count?: unknown; rowCount?: unknown }
        const { rows: maybe } = result as { rows: unknown }
      }`
    const found = violations(sample)
    expect(found).toHaveLength(5)
    expect(found.join('\n')).toMatch(/imports the driver 'postgres'/)
    expect(found.join('\n')).toMatch(/result cast/)
    expect(found.join('\n')).toMatch(/result indexed/)
    expect(found.join('\n')).toMatch(/result \.rows/)
    expect(found.join('\n')).toMatch(/cast to \{ count \}/)
  })

  it('catches SET on the second line of a raw string, whose escape hides the word boundary', () => {
    expect(findDriverViolations('a.ts', "sql.raw('\\nSET work_mem = 1')")).toHaveLength(1)
  })

  it('catches a SQLSTATE read by hand', () => {
    const sample = `
      function f(err: any) {
        if (err.code === '23505') return 1
        if ('40001' !== (err as any).code) return 2
        switch (err.cause.code) { case '40P01': return 3 }
        // Not SQLSTATEs, or not on \`.code\`: allowed.
        if (err.code === 'ECONNREFUSED') return 4
        if (err.status === '23505') return 5
        if (pgErrorCode(err) === '40001') return 6
      }`
    const found = violations(sample)
    expect(found).toHaveLength(3)
    expect(found.every(f => /SQLSTATE read by hand/.test(f))).toBe(true)
  })

  it("catches postgres.js's constraint_name read by hand", () => {
    const sample = `
      function f(err: any) {
        if (err.constraint_name === 'tenants_slug_unique') return 1
        if (isUniqueViolation(err, 'tenants_slug_unique')) return 2
      }`
    const found = violations(sample)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(/constraint read by hand/)
  })

  it('catches session state outside a transaction, and allows it inside one', () => {
    const sample = `
      async function f(db: any, id: string) {
        await db.execute(sql\`SET statement_timeout = 1000\`)
        await db.execute(sql\`select set_config('app.x', \${id}, false)\`)
        await db.execute(sql\`select pg_advisory_lock(42)\`)
        await db.execute(sql.raw('create temp table t (x int)'))
        await db.execute(sql\`LISTEN jobs\`)
        await db.transaction(async (tx: any) => {
          await tx.execute(sql\`select set_config('app.x', \${id}, false)\`)
          await tx.execute(sql\`select pg_advisory_lock(42)\`)
          await tx.execute(sql\`listen jobs\`)
        })
        await withTenantScope(db, id, 'enforce', async (s: any) => s.execute(sql\`SET search_path = x\`))
        // Transaction-scoped, or not a SET statement at all: allowed anywhere.
        await db.execute(sql\`SET LOCAL statement_timeout = 1000\`)
        await db.execute(sql\`select set_config('app.x', \${id}, true)\`)
        await db.execute(sql\`select pg_advisory_xact_lock(42)\`)
        await db.execute(sql\`update t set x = 1\`)
      }`
    const found = violations(sample)
    expect(found.map(f => f.replace(/^\S+ /, ''))).toEqual([
      expect.stringMatching(/^SET outside a transaction/),
      expect.stringMatching(/^set_config\(…, false\) outside a transaction/),
      expect.stringMatching(/^a session advisory lock outside a transaction/),
      expect.stringMatching(/^CREATE TEMP TABLE outside a transaction/),
      expect.stringMatching(/^LISTEN \/ UNLISTEN/),
      expect.stringMatching(/^LISTEN \/ UNLISTEN/),
    ])
  })
})

describe('the seam reaches code that moved into a workspace package', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'driver-results-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }

  it('fails a driver import in packages/kit-*/src and passes a driver-agnostic file', () => {
    execFileSync('git', ['init', '-q'], { cwd: root })
    write('packages/kit-core/package.json', '{ "name": "@rocketflare/kit-core" }\n')
    write(
      'packages/kit-core/src/db/client.ts',
      "import postgres from 'postgres'\nexport { postgres }\n"
    )
    write('apps/web/src/ok.ts', 'export const ok = (r: unknown) => rows(r)\n')
    write(
      'packages/kit-core/src/members.ts',
      "import postgres from 'postgres'\nexport { postgres }\n"
    )
    write('packages/kit-core/src/clean.ts', 'export const n = 1\n')
    const found = seamViolations(path.join(root, 'apps/web'))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(/packages\/kit-core\/src\/members\.ts.*imports the driver 'postgres'/)
  })

  it('exempts db/client where kit-core is: in its package once moved, and nowhere else', () => {
    const moved = mkdtempSync(path.join(tmpdir(), 'driver-results-moved-'))
    try {
      const put = (rel: string, text: string) => {
        mkdirSync(path.dirname(path.join(moved, rel)), { recursive: true })
        writeFileSync(path.join(moved, rel), text)
      }
      execFileSync('git', ['init', '-q'], { cwd: moved })
      const driver = "import postgres from 'postgres'\nexport { postgres }\n"
      put('packages/kit-core/package.json', '{ "name": "@rocketflare/kit-core" }\n')
      put('packages/kit-core/src/db/client.ts', driver)
      // The old path is no longer the client: a driver import there is an offence.
      put('apps/web/src/db/client.ts', driver)
      const found = seamViolations(path.join(moved, 'apps/web'))
      expect(found).toHaveLength(1)
      expect(found[0]).toMatch(/^src\/db\/client\.ts.*imports the driver 'postgres'/)
    } finally {
      rmSync(moved, { recursive: true, force: true })
    }
  })
})
