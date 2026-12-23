/**
 * The kit's own tree has a schema reach (`packages/kit-tools/src/upgrade/schema-reach.mjs`): the
 * plugin barrel's JSDoc example and `@rocketflare/shared`'s `./*` export once made it null, so an
 * upgrade deferred `drizzle-kit generate` for a marker in any file. Kit-only: a copy's tree is its
 * own.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { schemaReach } from '../../../../packages/kit-tools/src/upgrade/schema-reach.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../../..')

describe("the kit's schema reach", () => {
  it('is known, holds the table files and leaves the tests out', () => {
    const reach = schemaReach(ROOT)
    expect(reach).not.toBeNull()
    const files = [...(reach ?? [])]
    expect(files).toEqual(
      expect.arrayContaining([
        'apps/web/src/db/schema/index.ts',
        'apps/web/src/plugins/schema.ts',
        'packages/kit-core/src/org/tables/tenants.ts',
        'packages/kit-ai/src/knowledge/tables/documents.ts',
        'packages/kit-agents/src/runs/tables/agent-runs.ts',
      ])
    )
    expect(files.filter(f => /\/tests\//.test(f))).toEqual([])
    expect(reach?.unresolved).toEqual([])
  })
})
