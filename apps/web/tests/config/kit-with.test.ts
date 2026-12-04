/**
 * The `with:` rule for kit packages (`packages/kit-tools/src/database/kit-with.mjs`): a package's `db.query` may name,
 * at every depth of `with:`, only a relation a `relations()` call declares in its own package or a
 * lower one. On a package's view any other relation compiles and comes back typed `never`
 * (`kit-database.test.ts` pins that), so the compiler cannot catch it and this does.
 *
 * Proven here on fixtures. The same rule over this checkout's package files needs the kit's package
 * order, so in the kit repository it runs beside the boundary lint; a package moved under
 * `packages/` carries its own order.
 */
import { describe, expect, it } from 'vitest'
import {
  declaredRelations,
  withUses,
  withViolations,
} from '../../../../packages/kit-tools/src/database/kit-with.mjs'

const CORE = 1
const AI = 2
const SHELL = Number.POSITIVE_INFINITY

const coreSchema = {
  file: 'schema/tenant-users.ts',
  rank: CORE,
  text: `
    export const tenantUsersRelations = relations(tenantUsers, ({ one }) => ({
      user: one(users, { fields: [tenantUsers.userId], references: [users.id] }),
      tenant: one(tenants, { fields: [tenantUsers.tenantId], references: [tenants.id] }),
    }))
  `,
}
const aiSchema = {
  file: 'schema/documents.ts',
  rank: AI,
  text: `
    export const documentsRelations = relations(documents, ({ one }) => ({
      file: one(files, { fields: [documents.fileId], references: [files.id] }),
    }))
  `,
}
// The shell's one call per table, spreading the packages' parts.
const shellRelations = {
  file: 'schema/relations.ts',
  rank: SHELL,
  text: `
    export const usersRelations = relations(users, helpers => ({
      ...coreUserRelations(helpers),
      memberships: helpers.many(tenantUsers),
    }))
  `,
}
const declarations = [coreSchema, aiSchema, shellRelations]

const file = (rank: number, body: string) => ({ file: 'pkg/service.ts', rank, text: body })

describe('declaredRelations', () => {
  it('reads each relation with its table and target', () => {
    expect(declaredRelations(coreSchema.file, coreSchema.text)).toEqual([
      { table: 'tenantUsers', name: 'user', target: 'users' },
      { table: 'tenantUsers', name: 'tenant', target: 'tenants' },
    ])
    expect(declaredRelations(shellRelations.file, shellRelations.text)).toEqual([
      { table: 'users', name: 'memberships', target: 'tenantUsers' },
    ])
  })
})

describe('withUses', () => {
  it('reads every level of a with:, and nothing in a call that is not a db.query finder', () => {
    const text = `
      await db.query.tenantUsers.findMany({ where: x, with: { user: { with: { memberships: true } } } })
      await tx.query.documents.findFirst({ columns: { id: true } })
      await somethingElse.findFirst({ with: { user: true } })
    `
    expect(withUses('x.ts', text).map(u => `${u.table}:${u.path.join('.')}`)).toEqual([
      'tenantUsers:user',
      'tenantUsers:user.memberships',
    ])
  })

  it('reports a with: it cannot read', () => {
    const uses = withUses('x.ts', 'db.query.users.findFirst({ with: relationsFor(x) })')
    expect(uses).toEqual([{ table: 'users', path: [], line: 1, unreadable: true }])
  })
})

describe('withViolations', () => {
  it('fails a with: over a shell-only relation in a package', () => {
    const found = withViolations({
      files: [file(CORE, 'db.query.users.findFirst({ with: { memberships: true } })')],
      declarations,
    })
    expect(found).toEqual([
      {
        file: 'pkg/service.ts',
        line: 1,
        table: 'users',
        path: ['memberships'],
        reason: '`users.memberships` is declared only above this package (or by the shell)',
      },
    ])
  })

  it("passes the package's own relations and a lower package's, and fails a higher one's", () => {
    expect(
      withViolations({
        files: [
          file(CORE, 'db.query.tenantUsers.findMany({ with: { user: true, tenant: true } })'),
          file(AI, 'db.query.documents.findFirst({ with: { file: true } })'),
          file(AI, 'db.query.tenantUsers.findFirst({ with: { user: true } })'),
        ],
        declarations,
      })
    ).toEqual([])
    const higher = withViolations({
      files: [file(CORE, 'db.query.documents.findFirst({ with: { file: true } })')],
      declarations,
    })
    expect(higher.map(v => v.path)).toEqual([['file']])
  })

  it('follows a nested with: through the target table', () => {
    const found = withViolations({
      files: [
        file(
          AI,
          'db.query.tenantUsers.findFirst({ with: { user: { with: { memberships: true } } } })'
        ),
      ],
      declarations,
    })
    expect(found.map(v => v.path)).toEqual([['user', 'memberships']])
  })

  it('fails an unknown relation and an unreadable with:', () => {
    const found = withViolations({
      files: [
        file(CORE, 'db.query.tenantUsers.findFirst({ with: { nope: true } })'),
        file(CORE, 'db.query.tenantUsers.findFirst({ with: { ...extra } })'),
      ],
      declarations,
    })
    expect(found.map(v => v.reason)).toEqual([
      '`tenantUsers.nope` is declared by no relations() call this package can see',
      'a `with:` the guard cannot read',
    ])
  })
})
