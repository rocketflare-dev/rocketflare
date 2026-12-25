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

  it.each([
    ['off a schema', 'const f = (db) => db.select().from(schema.tenantUsers)\n'],
    ['by a const', 'const m = tenantUsers\nconst f = (db) => db.select().from(m)\n'],
    ['by an alias off a schema', "const m = alias(schema.tenantUsers, 'm')\nq.from(m)\n"],
    ['taken from a schema', 'const { tenantUsers: m } = schema\nq.leftJoin(m, x)\n'],
    ['by a const in SQL', 'const m = schema.tenantUsers\nsql`select 1 from \x24{m}`\n'],
    ['off a schema in SQL', 'sql`select 1 from \x24{schema.tenantUsers} tu`\n'],
    ['with its schema', 'sql`select 1 from public.tenant_users`\n'],
    ['with its schema, quoted', 'sql`select 1 from "public"."tenant_users" tu`\n'],
    ['second in a from list', 'sql`select 1 from users u, tenant_users tu`\n'],
    ['in raw SQL', "db.execute(sql.raw('select 1 from tenant_users'))\n"],
  ])('is reported however the table is named: %s', (_, text) => {
    expect(scan(text)).toHaveLength(1)
  })

  it.each([
    [
      'one query of a factory',
      'export const make = (db, ctx) => ({\n  staff: () => db.select().from(tenantUsers).where(staffOnly(ctx)),\n  all: () => db.select().from(tenantUsers),\n})\n',
      [3],
    ],
    [
      'one of two in a function',
      'export const f = async (db) => {\n  const a = await db.select().from(tenantUsers).where(staffOnly(ctx))\n  const b = await db.select().from(tenantUsers)\n  return [a, b]\n}\n',
      [3],
    ],
    [
      'one of two asked together',
      'const [a, b] = await Promise.all([\n  db.select().from(tenantUsers).where(staffOnly(ctx)),\n  db.select().from(tenantUsers),\n])\n',
      [3],
    ],
    [
      'the one whose result is not checked',
      'const [a, b] = await Promise.all([\n  db.select().from(tenantUsers),\n  db.select().from(tenantUsers),\n])\nconst c = a.filter(r => !isExternalRole(ctx, r.role))\n',
      [3],
    ],
    [
      'a helper one caller gives no filter',
      'const page = where => db.select().from(tenantUsers).where(where)\nexport const f = () => page(staffOnly(ctx))\nexport const g = () => page(x)\n',
      [1],
    ],
    [
      'one of two in an object',
      'export const f = () => ({\n  a: db.select().from(tenantUsers).where(staffOnly(ctx)),\n  b: db.select().from(tenantUsers),\n})\n',
      [3],
    ],
    [
      'the one a callback returns, beside one it filters',
      'const rows = await run(async tx => {\n  const s = tx.select().from(tenantUsers).where(staffOnly(ctx))\n  return tx.select().from(tenantUsers)\n})\n',
      [3],
    ],
    [
      'a helper it also gives away',
      'const load = () => db.select().from(tenantUsers)\nexport const f = async () => (await load()).filter(r => !isExternalRole(ctx, r.role))\nexport const all = { load }\n',
      [1],
    ],
    [
      'the one a helper returns, beside one it filters',
      'const load = async () => {\n  const s = db.select().from(tenantUsers).where(staffOnly(ctx))\n  return db.select().from(tenantUsers)\n}\nexport const f = () => load()\n',
      [3],
    ],
    [
      'a helper another file may call',
      'export const page = where => db.select().from(tenantUsers).where(where)\nexport const f = () => page(staffOnly(ctx))\n',
      [1],
    ],
    [
      'a filter that is another query’s',
      'const staff = await db.select().from(tenantUsers).where(staffOnly(ctx))\nconst all = await db.select().from(tenantUsers).where(eq(x, staff[0].id))\n',
      [2],
    ],
  ])('is judged by itself: %s', (_, text, lines) => {
    expect(scan(text)).toEqual(lines)
  })

  it.each([
    [
      'a line comment',
      '// staffOnly(ctx) is not needed\nq.from(tenantUsers) // isExternalRole(ctx, r)\n',
    ],
    ['a comment inside it', 'q.from(tenantUsers).where(/* staffOnly(ctx) */ x)\n'],
    ['a string', "q.from(tenantUsers).where(eq(x, 'staffOnly(ctx)'))\n"],
    ['an option of that name', 'q.from(tenantUsers).where(x, { staffOnly: true })\n'],
  ])('is reported when only %s names staffOnly', (_, text) => {
    expect(scan(text)).toHaveLength(1)
  })

  it.each([
    [
      'conditions in a list',
      'const conds = [eq(a, b)]\nconds.push(staffOnly(ctx))\nq.from(tenantUsers).where(and(...conds))\n',
    ],
    [
      'conditions in a list as written',
      'const c = [x, staffOnly(ctx)]\nq.from(tenantUsers).where(and(...c))\n',
    ],
    [
      'a const of a const',
      'const a = staffOnly(ctx)\nconst b = and(a, x)\nq.from(tenantUsers).where(b)\n',
    ],
    [
      'a condition set later',
      'let w = x\nif (y) w = and(w, staffOnly(ctx))\nq.from(tenantUsers).where(w)\n',
    ],
    [
      'a local function',
      'function mine(ctx) {\n  return and(x, staffOnly(ctx))\n}\nq.from(tenantUsers).where(mine(ctx))\n',
    ],
    [
      'a helper every caller gives one filter',
      'const w = staffOnly(ctx)\nconst page = where => db.select().from(tenantUsers).where(where)\nexport const f = () => [page(w), page(w)]\n',
    ],
    ['the join’s condition', 'q.from(users).innerJoin(tenantUsers, and(x, staffOnly(ctx)))\n'],
    [
      'a query built in steps',
      'const s = db.select().from(tenantUsers).$dynamic()\nexport const r = s.where(staffOnly(ctx))\n',
    ],
    ['SQL', 'sql`select 1 from tenant_users where \x24{staffOnly(ctx)}`\n'],
    [
      'SQL in pieces',
      'const m = sql`from tenant_users tu`\nsql`select 1 \x24{m} where \x24{staffOnly(ctx)}`\n',
    ],
    [
      'a query around it',
      'q.from(tenantUsers).where(and(staffOnly(ctx), inArray(id, db.select().from(tenantUsers))))\n',
    ],
    ['off a module', 'q.from(tenantUsers).where(auth.staffOnly(ctx))\n'],
    [
      'a renamed import',
      "import { staffOnly as ours } from 'x'\nq.from(tenantUsers).where(ours(ctx))\n",
    ],
    [
      'a loop over the result',
      'const rows = await db.select().from(tenantUsers)\nfor (const r of rows) {\n  if (isExternalRole(ctx, r.role)) continue\n  out.push(r)\n}\n',
    ],
    [
      'the result, a step on',
      'const rows = await db.select().from(tenantUsers)\nconst role = rows[0]?.role\nif (isExternalRole(ctx, role)) stop()\n',
    ],
    [
      'a chain on the result',
      '(await db.select().from(tenantUsers)).filter(r => !isExternalRole(ctx, r.role))\n',
    ],
    [
      'the result of a callback',
      'const rows = await run(async tx => {\n  return tx.select().from(tenantUsers)\n})\nconst s = rows.filter(r => !isExternalRole(ctx, r.role))\n',
    ],
    [
      'the result of a local function',
      'const load = () => db.select().from(tenantUsers)\nexport const f = async () => (await load()).filter(r => !isExternalRole(ctx, r.role))\n',
    ],
    [
      'the role asked for',
      'const f = role => {\n  if (isExternalRole(ctx, role)) stop()\n  return db.$count(tenantUsers, eq(tenantUsers.role, role))\n}\n',
    ],
  ])('is not when it says who counts by %s', (_, text) => {
    expect(scan(text)).toEqual([])
  })

  it('is not a comment in SQL, a delete, a column, or another table under a name used elsewhere', () => {
    expect(scan('sql`select 1 from users -- from tenant_users\n`\n')).toEqual([])
    expect(scan('sql`select 1 from users /* join tenant_users */`\n')).toEqual([])
    expect(scan('sql`delete from tenant_users where x`\n')).toEqual([])
    expect(scan('sql`select 1 from users order by a, tenant_users.id`\n')).toEqual([])
    expect(
      scan(
        'const f = () => { const m = tenantUsers }\nconst g = () => { const m = tasks; q.from(m) }\n'
      )
    ).toEqual([])
  })

  it('is once a line, and nothing in UI, tests, kit packages or a write', () => {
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

  it.each([
    ['another kind', "useMembers({ kind: 'external' })\n"],
    ['a kind that may be left out', "useMembers({ kind: all ? undefined : 'staff' })\n"],
    ['a kind it does not know', 'useMembers({ kind })\n'],
    ['a kind in a comment', "useMembers({ page /* kind: 'staff' */ })\n"],
    ['another kind in the path', "api.get('/api/members?kind=external')\n"],
    ['a kind that starts the same', "api.get('/api/members?kind=staff-and-partners')\n"],
    ['filters that sometimes ask', "useMembers(mine ? { kind: 'staff' } : {})\n"],
  ])('is reported with %s', (_, text) => {
    expect(lists(text)).toEqual([1])
  })

  it.each([
    ['filters in a const', "const f = { kind: 'staff', page } as const\nuseMembers(f)\n"],
    ['filters spread in', "const f = { kind: 'staff' }\nuseMembers({ ...f, page })\n"],
    [
      'filters it memoises',
      "const f = useMemo(() => ({ kind: 'staff', page }), [page])\nuseMembers(f)\n",
    ],
    ['a kind in a const', "const kind = 'staff'\nuseMembers({ kind })\n"],
    ['the request’s query', "api.get('/api/members', { query: { kind: 'staff' } })\n"],
    [
      'search parameters',
      "const p = new URLSearchParams({ kind: 'staff' })\napi.get(`/api/members?\x24{p}`)\n",
    ],
    [
      'search parameters set',
      "const p = new URLSearchParams()\np.set('kind', 'staff')\napi.get('/api/members?' + p.toString())\n",
    ],
  ])('is not with %s', (_, text) => {
    expect(lists(text)).toEqual([])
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
