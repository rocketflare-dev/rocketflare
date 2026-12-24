/**
 * The member-query scanner's rules (`src/checks/staff-queries.ts`) over a fixture tree. The scan
 * over an app is a kit check, `packages/kit-testkit/checks/config/staff-queries.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { memberQueries } from '../../src/checks/staff-queries'

const root = mkdtempSync(path.join(tmpdir(), 'staff-queries-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** The lines reported for one file holding `text`. */
const scan = (text: string, file = 'src/tasks/service.ts') => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
  return memberQueries([file], root).map(f => f.line)
}

describe('a query on the members that says nothing of who counts', () => {
  it.each([
    ['from', 'export const f = (db) =>\n  db.select().from(tenantUsers).where(x)\n', [2]],
    ['a join', 'export const f = (db) => db.select().from(users).innerJoin(tenantUsers, x)\n', [1]],
    ['the relational form', 'export const f = (db) => db.query.tenantUsers.findMany(x)\n', [1]],
    [
      'an alias',
      "const m = alias(tenantUsers, 'm')\nexport const f = (db) => db.select().from(m)\n",
      [2],
    ],
    [
      'a renamed import',
      "import { tenantUsers as tu } from 'x'\nexport const f = (db) => db.select().from(tu)\n",
      [2],
    ],
    [
      'SQL',
      'export const f = (db) => db.execute(sql`select 1 from users u join tenant_users tu on x`)\n',
      [1],
    ],
    [
      'one of two functions',
      'const a = (db) => db.select().from(tenantUsers).where(staffOnly(ctx))\nconst b = (db) => db.select().from(tenantUsers)\n',
      [2],
    ],
  ])('is reported: %s', (_, text, lines) => {
    expect(scan(text)).toEqual(lines)
  })

  it('is not when its function names staffOnly or isExternalRole', () => {
    expect(
      scan(
        'const f = (db) => {\n  const w = staffOnly(ctx)\n  return db.select().from(tenantUsers).where(w)\n}\n'
      )
    ).toEqual([])
    expect(
      scan(
        'const f = async (db) => {\n  const [r] = await db.select().from(tenantUsers)\n  return !isExternalRole(ctx, r.role)\n}\n'
      )
    ).toEqual([])
  })

  it('is once a function, and nothing in UI, tests, kit packages or a write', () => {
    expect(
      scan('const f = (db) => [db.select().from(tenantUsers), db.select().from(tenantUsers)]\n')
    ).toEqual([1])
    const bare = 'export const f = (db) => db.select().from(tenantUsers)\n'
    for (const file of ['src/ui/a.ts', 'src/tasks/tests/a.test.ts', '../kit/a.ts']) {
      expect(scan(bare, file), file).toEqual([])
    }
    expect(scan('export const f = (db) => db.insert(tenantUsers).values(x)\n')).toEqual([])
  })
})
