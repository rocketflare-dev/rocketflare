/**
 * `plugin check`'s advice names the entry a plugin should import instead of a kit module it
 * reached for (`SUGGESTED_ENTRY` in `packages/kit-tools/src/plugins/internal/surface.mjs`, longest prefix of the resolved
 * target): a moved module and a path an earlier plugin climbs to get their entry, not the
 * generic catch-all. That every key names a path of the checkout (and every former key one that
 * is gone) is kit-only: `apps/web/tests/kit-only/kit-tools/suggested-entry.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { suggestionFor } from '../../src/plugins/internal/surface.mjs'

describe('SUGGESTED_ENTRY', () => {
  it('answers a moved module with its entry, not the catch-all', () => {
    expect(suggestionFor('packages/kit-core/src/jobs/internal/producer')).toContain('ctx.enqueue')
    expect(suggestionFor('packages/kit-ai/src/models/internal/client')).toContain('recordUsage')
  })
})

describe('FORMER_SUGGESTED_ENTRY', () => {
  it('still answers the path an earlier plugin climbs to', () => {
    expect(suggestionFor('apps/web/src/db/schema/rls')).toBe(
      "import { tenantIsolation } from '@rocketflare/kit-sdk/schema-symbols'"
    )
    expect(suggestionFor('apps/web/src/api/services/jobs')).toContain('ctx.enqueue')
  })
})
