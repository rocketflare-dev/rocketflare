/**
 * The migration from a server's trust and a tool's switch to one choice per tool
 * (`0064_kit-integrations-mcp-approval.sql`): as shipped, nothing an organisation offered changes.
 * It reads the checkout's `apps/web/migrations/`, which the fixture app does not have, and finds
 * its statements by their text, as the run-domain backfill test does: a copy generates its own
 * migration files and hand-ports these statements into one.
 *
 * The columns it reads (`trust`, `exposed`) are gone after the next migration, so the test puts
 * them back inside a transaction, runs the statements over this test's own organisations, checks,
 * and rolls everything back.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const STARTS = [
  'INSERT INTO "integration_mcp_tool_exposures" ("tenant_id", "server_id", "tool_name", "exposed", "approval")',
  'UPDATE "integration_mcp_tool_exposures" AS e SET "approval" = CASE',
  `UPDATE "integration_org_settings" SET "mcp_servers" = 'any' WHERE "mcp_servers" = 'trusted_only'`,
]

/** Each statement of every migration, its comment lines dropped. */
function statements(): string[] {
  const dir = fileURLToPath(new URL('../../../migrations/', import.meta.url))
  return readdirSync(dir)
    .filter(name => name.endsWith('.sql'))
    .sort()
    .flatMap(name => readFileSync(`${dir}${name}`, 'utf8').split('--> statement-breakpoint'))
    .map(text =>
      text
        .split('\n')
        .filter(line => !line.trimStart().startsWith('--'))
        .join('\n')
        .trim()
        .replace(/;$/, '')
    )
}

class RollBack extends Error {}

const TOOLS = [
  { name: 'read', readOnlyHint: true },
  { name: 'write', readOnlyHint: false },
  { name: 'unknown', readOnlyHint: null },
  { name: 'overridden', readOnlyHint: false },
  { name: 'hidden', readOnlyHint: true },
  { name: 'undecided', readOnlyHint: true },
].map(t => ({ ...t, title: null, description: null, inputSchema: { type: 'object' } }))

describe('the approval migration', () => {
  it('maps a server’s trust and a tool’s switch to one choice per tool, so that nothing offered changes', async () => {
    const found = STARTS.map(start => statements().find(s => s.startsWith(start)))
    expect(
      found.every(Boolean),
      "a migration lacks the approval mapping: hand-port it from the kit's 0064_kit-integrations-mcp-approval.sql"
    ).toBe(true)

    const any = (await createTestTenant(db)).id
    const trustedOnly = (await createTestTenant(db)).id
    const never = (await createTestTenant(db)).id
    let seen: Record<string, Record<string, string>> = {}
    let settings: Record<string, string> = {}
    await db
      .transaction(async tx => {
        await tx.execute(
          sql.raw(`ALTER TABLE "integration_mcp_servers" ADD COLUMN "trust" text NOT NULL DEFAULT 'untrusted';
            ALTER TABLE "integration_mcp_tool_exposures" ADD COLUMN "exposed" boolean NOT NULL DEFAULT false`)
        )
        await tx.execute(sql`
          INSERT INTO integration_org_settings (tenant_id, mcp_servers)
          VALUES (${any}, 'any'), (${trustedOnly}, 'trusted_only')`)
        const servers: Record<string, string> = {}
        for (const [tenant, label] of [
          [any, 'any'],
          [trustedOnly, 'trusted_only'],
          [never, 'never'],
        ] as const) {
          for (const trust of ['trusted', 'untrusted'] as const) {
            const rows = await tx.execute(sql`
              INSERT INTO integration_mcp_servers (tenant_id, slug, title, url, auth, trust, tools)
              VALUES (${tenant}, ${trust}, ${trust}, 'https://mcp.example.com/mcp', '{"kind":"none"}',
                ${trust}, ${JSON.stringify(TOOLS)}::jsonb)
              RETURNING id`)
            const id = (rows as unknown as { id: string }[])[0]?.id as string
            servers[id] = `${label}/${trust}`
            await tx.execute(sql`
              INSERT INTO integration_mcp_tool_exposures (tenant_id, server_id, tool_name, exposed, side_effects)
              VALUES (${tenant}, ${id}, 'read', true, null), (${tenant}, ${id}, 'write', true, null),
                (${tenant}, ${id}, 'unknown', true, null), (${tenant}, ${id}, 'overridden', true, 'read'),
                (${tenant}, ${id}, 'hidden', false, null)`)
          }
        }
        for (const statement of found) await tx.execute(sql.raw(statement as string))
        const rows = (await tx.execute(sql`
          SELECT server_id, tool_name, approval FROM integration_mcp_tool_exposures
          WHERE tenant_id IN (${any}, ${trustedOnly}, ${never})`)) as unknown as {
          server_id: string
          tool_name: string
          approval: string
        }[]
        seen = {}
        for (const row of rows) {
          const label = servers[row.server_id] as string
          seen[label] = { ...seen[label], [row.tool_name]: row.approval }
        }
        const policy = (await tx.execute(sql`
          SELECT tenant_id, mcp_servers FROM integration_org_settings
          WHERE tenant_id IN (${any}, ${trustedOnly})`)) as unknown as {
          tenant_id: string
          mcp_servers: string
        }[]
        settings = Object.fromEntries(
          policy.map(p => [p.tenant_id === any ? 'any' : 'trusted_only', p.mcp_servers])
        )
        throw new RollBack()
      })
      .catch(err => {
        if (!(err instanceof RollBack)) throw err
      })

    // A trusted server's read ran freely (allow), everything else it exposed asked (ask);
    // an untrusted server's every exposed tool asked; hidden and undecided tools were never offered.
    const trusted = {
      read: 'allow',
      write: 'ask',
      unknown: 'ask',
      overridden: 'allow',
      hidden: 'off',
      undecided: 'off',
    }
    const untrusted = {
      read: 'ask',
      write: 'ask',
      unknown: 'ask',
      overridden: 'ask',
      hidden: 'off',
      undecided: 'off',
    }
    const offNothing = Object.fromEntries(Object.keys(untrusted).map(k => [k, 'off']))
    expect(seen).toEqual({
      'any/trusted': trusted,
      'any/untrusted': untrusted,
      'never/trusted': trusted,
      'never/untrusted': untrusted,
      'trusted_only/trusted': trusted,
      // Under trusted_only an untrusted server offered nothing: it stays so.
      'trusted_only/untrusted': offNothing,
    })
    // trusted_only now means "every tool asks first": the organisation that chose it moves to
    // `any`, so its trusted reads keep running without asking.
    expect(settings).toEqual({ any: 'any', trusted_only: 'any' })
  })
})
