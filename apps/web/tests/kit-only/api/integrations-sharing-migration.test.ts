/**
 * The migration that keeps an existing install lending the organisation's account
 * (`0085_share-existing-accounts.sql`), run as shipped over this test's own rows and rolled back. It
 * finds its statements by their text, as the approval migration's test does.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { rows } from '@rocketflare/kit-sdk/db'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const STARTS = [
  'UPDATE "integration_installations"\nSET "policy" = "policy" ||',
  'UPDATE "integration_mcp_servers" SET "share_organisation_account" = true',
]

function statements(): string[] {
  const dir = fileURLToPath(new URL('../../../migrations/', import.meta.url))
  return readdirSync(dir)
    .filter(name => name.endsWith('.sql'))
    .flatMap(name => readFileSync(`${dir}${name}`, 'utf8').split('--> statement-breakpoint'))
    .map(text => text.replace(/^\s*--.*$/gm, '').trim())
}

class RollBack extends Error {}

describe('the sharing migration', () => {
  it('marks what an organisation had as shared, and leaves its policy and an admin’s own word alone', async () => {
    const found = STARTS.map(start => statements().find(s => s.startsWith(start)))
    expect(found.every(Boolean), 'a migration lacks the sharing backfill').toBe(true)
    const tenant = (await createTestTenant(db)).id
    let policies: unknown[] = []
    let servers: unknown[] = []
    await db
      .transaction(async tx => {
        await tx.execute(sql`
          INSERT INTO integration_installations (tenant_id, integration_id, enabled, policy) VALUES
            (${tenant}, 'before', true, '{"allowUserConnections":false,"extraScopes":["x"]}'),
            (${tenant}, 'decided', true, '{"allowUserConnections":true,"extraScopes":[],"shareOrganisationAccount":false}'),
            (${tenant}, 'mcp', true, '{"allowUserConnections":true,"extraScopes":[]}')`)
        await tx.execute(sql`
          INSERT INTO integration_mcp_servers (tenant_id, slug, title, url, auth, ownership) VALUES
            (${tenant}, 'both', 'B', 'https://b.example.com', '{"kind":"none"}', 'both'),
            (${tenant}, 'org', 'O', 'https://o.example.com', '{"kind":"none"}', 'org'),
            (${tenant}, 'user', 'U', 'https://u.example.com', '{"kind":"none"}', 'user')`)
        for (const statement of found) await tx.execute(sql.raw(statement as string))
        policies = rows(
          await tx.execute(
            sql`SELECT integration_id AS id, policy FROM integration_installations WHERE tenant_id = ${tenant} ORDER BY 1`
          )
        )
        servers = rows(
          await tx.execute(
            sql`SELECT slug, share_organisation_account AS shared FROM integration_mcp_servers WHERE tenant_id = ${tenant} ORDER BY 1`
          )
        )
        throw new RollBack()
      })
      .catch(error => {
        if (!(error instanceof RollBack)) throw error
      })
    expect(policies).toEqual([
      {
        id: 'before',
        policy: { allowUserConnections: false, extraScopes: ['x'], shareOrganisationAccount: true },
      },
      {
        id: 'decided',
        policy: { allowUserConnections: true, extraScopes: [], shareOrganisationAccount: false },
      },
      { id: 'mcp', policy: { allowUserConnections: true, extraScopes: [] } },
    ])
    expect(servers).toEqual([
      { slug: 'both', shared: true },
      { slug: 'org', shared: false },
      { slug: 'user', shared: false },
    ])
  })
})
