/**
 * `plugin check`'s advice names the entry a plugin should import instead of a kit module it
 * reached for (`SUGGESTED_ENTRY` in `packages/kit-tools/src/plugins/internal/surface.mjs`, longest prefix of the resolved
 * target). A key naming a path that no longer exists never matches, and the plugin gets the
 * generic catch-all instead: after the kit packages moved, every key named an old path. Each key
 * must name a file (without its extension) or a folder of this checkout.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/suggested-entry.test.ts`,
 * which keeps the answers `suggestionFor` gives): these read this checkout's tree.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FORMER_SUGGESTED_ENTRY,
  SUGGESTED_ENTRY,
} from '../../../../../packages/kit-tools/src/plugins/internal/surface.mjs'

const REPO = path.resolve(__dirname, '../../../../..')
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']

describe('SUGGESTED_ENTRY', () => {
  it('names only files and folders that exist', () => {
    const missing = SUGGESTED_ENTRY.map(([key]) => key).filter(
      key => !EXTENSIONS.some(ext => existsSync(path.join(REPO, `${key}${ext}`)))
    )
    expect(missing).toEqual([])
  })
})

describe('FORMER_SUGGESTED_ENTRY', () => {
  it('names only paths that are gone, so a key is in exactly one list', () => {
    const present = FORMER_SUGGESTED_ENTRY.map(([key]) => key).filter(key =>
      ['.ts', '.tsx'].some(ext => existsSync(path.join(REPO, `${key}${ext}`)))
    )
    const both = FORMER_SUGGESTED_ENTRY.map(([key]) => key).filter(key =>
      SUGGESTED_ENTRY.some(([current]) => current === key)
    )
    expect({ present, both }).toEqual({ present: [], both: [] })
  })
})
