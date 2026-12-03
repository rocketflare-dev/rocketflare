/**
 * `plugin check`'s advice names the entry a plugin should import instead of a kit module it
 * reached for (`SUGGESTED_ENTRY` in `scripts/lib/surface.mjs`, longest prefix of the resolved
 * target). A key naming a path that no longer exists never matches, and the plugin gets the
 * generic catch-all instead: after the kit packages moved, every key named an old path. Each key
 * must name a file (without its extension) or a folder of this checkout.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SUGGESTED_ENTRY, suggestionFor } from '../../../../scripts/lib/surface.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']

describe('SUGGESTED_ENTRY', () => {
  it('names only files and folders that exist', () => {
    const missing = SUGGESTED_ENTRY.map(([key]) => key).filter(
      key => !EXTENSIONS.some(ext => existsSync(path.join(REPO, `${key}${ext}`)))
    )
    expect(missing).toEqual([])
  })

  it('answers a moved module with its entry, not the catch-all', () => {
    expect(suggestionFor('packages/kit-core/src/jobs/internal/producer')).toContain('ctx.enqueue')
    expect(suggestionFor('packages/kit-ai/src/models/internal/client')).toContain('recordUsage')
  })
})
