/**
 * The member-query scanner's rules (`src/checks/staff-queries.ts`) over a fixture tree. The scan
 * over an app is a kit check, `packages/kit-testkit/checks/config/staff-queries.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { memberLists, memberQueries, staffQueryProblems } from '../../src/checks/staff-queries'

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
      'SQL over the drizzle table',
      'export const f = (db) => sql`select 1 from \x24{tenantUsers} where x`\n',
      [1],
    ],
    [
      'a count',
      'export const f = (db) => db.$count(tenantUsers, eq(tenantUsers.tenantId, t))\n',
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

describe('a page’s list of members', () => {
  const lists = (text: string, file = 'src/tasks/ui/OwnerPicker.tsx') => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
    return memberLists([file], root).map(f => f.line)
  }

  it.each([
    ['the hook', 'const q = useMembers({ pageSize: 100 })\n'],
    ['the hook with nothing', 'const q = useMembers()\n'],
    ['the route', 'const q = () => callRoute(listMembersRoute, { query: { page: 1 } })\n'],
    ['the path', "const q = () => api.get('/api/members?pageSize=100')\n"],
    ['the path built', 'const q = () => api.get(`\x24{listMembersRoute.path}?pageSize=9`)\n'],
  ])('is reported without kind=staff, and not with it: %s', (_, text) => {
    expect(lists(text)).toEqual([1])
    const staff = text
      .replace('pageSize: 100', "kind: 'staff'")
      .replace('page: 1', "kind: 'staff'")
      .replace('useMembers()', "useMembers({ kind: 'staff' })")
      .replace('?', '?kind=staff&')
    expect(lists(staff)).toEqual([])
  })

  it('is not one member’s route, the server’s mount, nor the kit’s own People page', () => {
    expect(lists('const q = () => api.put(`/api/members/\x24{id}/groups`, body)\n')).toEqual([])
    expect(lists("const mounts = [['/api/members', router]]\n", 'src/api/index.ts')).toEqual([])
    const roster = 'const q = useMembers({ page })\n'
    expect(lists(roster, 'src/ui/pages/settings/People.tsx')).toEqual([])
    expect(lists(roster, 'src/ui/pages/settings/Rota.tsx')).toEqual([1])
  })
})

describe('what an app’s gate fails on', () => {
  const at = (file: string) => () => [{ file, line: 3 }]
  const input = {
    external: ['partner'],
    queries: at('src/tasks/service.ts'),
    lists: at('src/tasks/ui/OwnerPicker.tsx'),
    everybody: {},
  }

  it('names the file, who is counted and the fix', () => {
    const [query, list, ...rest] = staffQueryProblems(input)
    expect(rest).toEqual([])
    expect(query).toContain('src/tasks/service.ts:3')
    expect(query).toContain('(partner)')
    expect(query).toContain('staffOnly(ctx)')
    expect(query).toContain('staffOnly(contracts)')
    expect(list).toContain("kind: 'staff'")
    for (const line of [query, list]) expect(line).toContain('everyMemberQueries')
  })

  it('is nothing in an app with no external role, whose sources are not even read', () => {
    const unread = () => {
      throw new Error('read')
    }
    expect(
      staffQueryProblems({
        external: [],
        queries: unread,
        lists: unread,
        everybody: { 'a.ts': 'x' },
      })
    ).toEqual([])
  })

  it('leaves out a file the app excused, and fails an excuse nothing needs', () => {
    const everybody = {
      'src/tasks/service.ts': 'names its roles',
      'src/tasks/ui/OwnerPicker.tsx': 'a roster',
    }
    expect(staffQueryProblems({ ...input, everybody })).toEqual([])
    const stale = staffQueryProblems({ ...input, everybody: { ...everybody, 'src/old.ts': 'x' } })
    expect(stale).toEqual([
      'kit-checks.ts everyMemberQueries: src/old.ts has no such query now, drop it',
    ])
  })
})
