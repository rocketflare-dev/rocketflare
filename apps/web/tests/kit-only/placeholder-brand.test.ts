/**
 * Preflight's placeholder-brand warning recognises the kit's rocket by a fingerprint of its
 * drawing (`KIT_PLACEHOLDER_MARK`). Kit-only: it holds the fingerprint to the kit's own three
 * files, which an app replaces.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  KIT_PLACEHOLDER_MARK,
  PLACEHOLDER_BRAND_FILES,
  placeholderBrandWarnings,
} from '../../../../packages/kit-tools/src/setup/bootstrap-lib.mjs'

const REPO = path.resolve(__dirname, '../../../..')

describe("the kit's placeholder brand", () => {
  it.each(PLACEHOLDER_BRAND_FILES)('%s draws the rocket the fingerprint names', file => {
    const text = readFileSync(path.join(REPO, file), 'utf8')
    expect(text.replace(/\s+/g, '')).toContain(KIT_PLACEHOLDER_MARK)
  })

  it('is warned about once a toml sets APP_LOGO_URL', () => {
    const brandFiles = Object.fromEntries(
      PLACEHOLDER_BRAND_FILES.map(file => [file, readFileSync(path.join(REPO, file), 'utf8')])
    )
    const tomls = { 'wrangler.toml': '[vars]\nAPP_LOGO_URL = "https://cdn.example.com/logo.png"\n' }
    expect(placeholderBrandWarnings({ tomls, brandFiles })).toHaveLength(1)
  })
})
