/**
 * A search box matches what was typed. Every search that builds a `LIKE`/`ILIKE` pattern from
 * input escapes `%`, `_` and `\` first, so a `%` matches a percent sign and a `_` an underscore,
 * never "anything". Not an injection (the pattern is a bound parameter): without the escape a
 * search for `%` lists every row, and a pattern of wildcards is an unbounded scan.
 */

import {
  listAccessRequests,
  listAdminTenants,
  listAdminUsers,
} from '@rocketflare/kit-core/admin/internal/admin'
import { containsPattern, escapeLike, prefixPattern } from '@rocketflare/kit-core/db/internal/like'
import * as sdkDb from '@rocketflare/kit-sdk/db'
import { describe, expect, it } from 'vitest'
import { accessRequests } from '@/db/schema'
import * as pluginApi from '@/plugins/api'
import { createTestTenant, createTestUser, uniqueId } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'

const db = setupTestDatabase()
const page = { page: 1, pageSize: 50 } as const

describe('the LIKE pattern helpers', () => {
  it('escape the pattern characters and the escape character', () => {
    expect(containsPattern('100%')).toBe('%100\\%%')
    expect(containsPattern('a_b')).toBe('%a\\_b%')
    expect(containsPattern('c:\\dir')).toBe('%c:\\\\dir%')
    expect(prefixPattern('acme_')).toBe('acme\\_%')
    expect(escapeLike('50%_')).toBe('50\\%\\_')
  })

  it('are the same functions an app (kit-sdk/db) and a plugin (@/plugins/api) import', () => {
    for (const api of [sdkDb, pluginApi]) {
      expect(api.containsPattern).toBe(containsPattern)
      expect(api.prefixPattern).toBe(prefixPattern)
      expect(api.escapeLike).toBe(escapeLike)
    }
  })
})

describe('admin search matches % and _ literally', () => {
  it('organisations, by name', async () => {
    const id = uniqueId().toLowerCase()
    const literal = await createTestTenant(db, { name: `Lit ${id} 100% done` })
    await createTestTenant(db, { name: `Lit ${id} 100X done` })
    const { items } = await listAdminTenants(db, { ...page, q: `${id} 100%` })
    expect(items.map(t => t.id)).toEqual([literal.id])
  })

  it('people, by name', async () => {
    const id = uniqueId().toLowerCase()
    const literal = await createTestUser(db, { name: `${id} under_score` })
    await createTestUser(db, { name: `${id} underXscore` })
    const { items } = await listAdminUsers(db, { ...page, q: `${id} under_score` })
    expect(items.map(u => u.id)).toEqual([literal.id])
  })

  it('access requests, by email', async () => {
    const id = uniqueId().toLowerCase()
    const [literal] = await db
      .insert(accessRequests)
      .values({ email: `a_b.${id}@example.test` })
      .returning()
    await db.insert(accessRequests).values({ email: `aXb.${id}@example.test`.toLowerCase() })
    const { items } = await listAccessRequests(db, { ...page, q: `a_b.${id}` })
    expect(items.map(r => r.id)).toEqual([literal?.id])
  })

  it('a search of wildcards alone matches nothing it does not literally contain', async () => {
    const id = uniqueId().toLowerCase()
    await createTestTenant(db, { name: `Lit ${id}` })
    const { items } = await listAdminTenants(db, { ...page, q: '%%%' })
    expect(items.some(t => t.name === `Lit ${id}`)).toBe(false)
  })
})
