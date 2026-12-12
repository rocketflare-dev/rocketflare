/**
 * `definePublicSql`: a pure SQL builder on a unit's public door is tagged for its unit, as
 * `definePublic` tags its wrapper, and stays sync with its signature, so a caller still puts it in
 * its own `where`. The app's publish check (`units.test.ts`) asks `publicUnitOf(fn) === id` of
 * every function a `public.ts` exports.
 */
import { publicUnitOf } from '@rocketflare/kit-core/org/internal/domain-switch'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import { PgDialect, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { definePublicSql } from '../../src/auth'

const things = pgTable('things', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  ownerId: text('owner_id'),
})

const ownedBy = (tenantId: string, ownerId: string): SQL =>
  sql`${things.tenantId} = ${tenantId} and ${things.ownerId} = ${ownerId}`

describe('definePublicSql', () => {
  it('tags a builder for its own unit, keeping its name', () => {
    const published = definePublicSql('orders', ownedBy)
    expect(publicUnitOf(published)).toBe('orders')
    expect(published.name).toBe('ownedBy')
  })

  it('leaves an untagged sync function unclaimed, and a builder tagged for another unit as that unit', () => {
    expect(publicUnitOf(ownedBy)).toBeUndefined()
    expect(publicUnitOf(definePublicSql('invoices', ownedBy))).not.toBe('orders')
  })

  it('stays sync and composes inside a caller’s where', () => {
    const published = definePublicSql('orders', ownedBy)
    const fragment = published('t-1', 'u-1')
    expect(fragment).not.toBeInstanceOf(Promise)
    const query = new PgDialect().sqlToQuery(and(eq(things.id, 'x'), fragment) as SQL)
    expect(query.sql).toContain('"things"."tenant_id" = $')
    expect(query.params).toEqual(['x', 't-1', 'u-1'])
  })
})
