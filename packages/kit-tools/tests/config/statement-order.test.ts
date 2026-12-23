/**
 * The foreign key drizzle-kit writes before the unique index it references
 * (`packages/kit-tools/src/database/internal/statement-order.mjs`): found, and moved below the index, with
 * every other statement and its breakpoints kept. The statements are the shape drizzle-kit wrote
 * for an app taking two new tables at once; the run against Postgres is kit-only
 * (`apps/web/tests/kit-only/migration-generated-at-once.test.ts`).
 */
import { describe, expect, it } from 'vitest'
import {
  foreignKeyOrderIssues,
  orderForeignKeys,
} from '../../src/database/internal/statement-order.mjs'

const BP = '--> statement-breakpoint'

/** Two new tables, a composite foreign key between them, then the indexes: drizzle-kit's order. */
const GENERATED = [
  'CREATE TABLE "servers" (\n\t"id" uuid PRIMARY KEY NOT NULL,\n\t"tenant_id" uuid NOT NULL\n);\n',
  'CREATE TABLE "connections" (\n\t"id" uuid PRIMARY KEY NOT NULL,\n\t"tenant_id" uuid NOT NULL,\n\t"server_id" uuid\n);\n',
  'ALTER TABLE "connections" ENABLE ROW LEVEL SECURITY;',
  'ALTER TABLE "connections" ADD CONSTRAINT "connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;',
  'ALTER TABLE "connections" ADD CONSTRAINT "connections_server_fk" FOREIGN KEY ("tenant_id","server_id") REFERENCES "public"."servers"("tenant_id","id") ON DELETE cascade ON UPDATE no action;',
  'ALTER TABLE "connections" ADD CONSTRAINT "connections_membership_fk" FOREIGN KEY ("tenant_id","owner_user_id") REFERENCES "public"."tenant_users"("tenant_id","user_id") ON DELETE cascade ON UPDATE no action;',
  'CREATE INDEX "servers_tenant_idx" ON "servers" USING btree ("tenant_id");',
  'CREATE UNIQUE INDEX "servers_tenant_id_idx" ON "servers" USING btree ("id","tenant_id");',
  'CREATE POLICY "servers_tenant_isolation" ON "servers" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (true);',
].join(`${BP}\n`)

const statementsOf = (sql: string) => sql.split(BP).map(s => s.trim())

describe('foreignKeyOrderIssues', () => {
  it('names a foreign key written before the unique index on the columns it references', () => {
    expect(foreignKeyOrderIssues(GENERATED)).toEqual([
      {
        table: 'connections',
        constraint: 'connections_server_fk',
        references: 'servers',
        columns: ['id', 'tenant_id'],
        at: 5,
        uniqueAt: 8,
      },
    ])
  })

  it('reads a UNIQUE constraint added later as the same fault', () => {
    const sql = [
      'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("tenant_id","b_id") REFERENCES "public"."b"("tenant_id","id");',
      'ALTER TABLE "b" ADD CONSTRAINT "b_tenant_id_key" UNIQUE("tenant_id","id");',
    ].join(`${BP}\n`)
    expect(foreignKeyOrderIssues(sql).map(i => [i.constraint, i.at, i.uniqueAt])).toEqual([
      ['a_b_fk', 1, 2],
    ])
  })

  it('passes a foreign key after its index, onto other columns, or onto a key made earlier', () => {
    expect(foreignKeyOrderIssues(orderForeignKeys(GENERATED).sql)).toEqual([])
    const other = [
      'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("tenant_id","b_id") REFERENCES "public"."b"("tenant_id","id");',
      'CREATE UNIQUE INDEX "b_slug_idx" ON "b" USING btree ("tenant_id","slug");',
    ].join(`${BP}\n`)
    expect(foreignKeyOrderIssues(other)).toEqual([])
  })
})

describe('orderForeignKeys', () => {
  it('moves the foreign key below its index and keeps every other statement where it was', () => {
    const { sql, moved } = orderForeignKeys(GENERATED)
    expect(moved.map(m => m.constraint)).toEqual(['connections_server_fk'])
    const before = statementsOf(GENERATED)
    const after = statementsOf(sql)
    expect(after).toHaveLength(before.length)
    expect(after).toEqual([...before.slice(0, 4), ...before.slice(5, 8), before[4], before[8]])
    // drizzle-kit's breakpoints: one between each two statements, none at the end.
    expect(sql.split(BP)).toHaveLength(before.length)
    expect(sql.trimEnd().endsWith(BP)).toBe(false)
  })

  it('returns a migration with nothing to move as it was', () => {
    const sql = `CREATE TABLE "x" (\n\t"id" uuid\n);\n${BP}\nALTER TABLE "x" ENABLE ROW LEVEL SECURITY;`
    expect(orderForeignKeys(sql)).toEqual({ sql, moved: [] })
  })

  it('moves a foreign key that was last-but-one to the very end', () => {
    const sql = [
      'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("tenant_id","b_id") REFERENCES "public"."b"("tenant_id","id");',
      'CREATE UNIQUE INDEX "b_tenant_id_idx" ON "b" USING btree ("tenant_id","id");',
    ].join(`${BP}\n`)
    const expected = [
      'CREATE UNIQUE INDEX "b_tenant_id_idx" ON "b" USING btree ("tenant_id","id");',
      'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("tenant_id","b_id") REFERENCES "public"."b"("tenant_id","id");',
    ].join(`${BP}\n`)
    expect(orderForeignKeys(`${sql}\n`).sql).toBe(`${expected}\n`)
  })
})
