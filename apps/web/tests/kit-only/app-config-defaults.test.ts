/**
 * The kit's own config defaults, pinned exactly here because the app's test
 * (`config/runtime-names.test.ts`) holds only their shape: an app chooses its own sender in
 * `src/config.ts`. Kit-only: a copy's defaults are its own.
 */
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { describe, expect, it } from 'vitest'
import { BRAND } from '@/brand'
import { loadConfig } from '@/config'

describe("the kit's config defaults", () => {
  it('send mail as the app’s name from noreply@example.com', () => {
    const {
      APP_NAME: _name,
      EMAIL_FROM: _from,
      ...rest
    } = createTestEnv() as Record<string, unknown>
    expect(loadConfig({ ...rest }).EMAIL_FROM).toBe(`${BRAND.name} <noreply@example.com>`)
  })
})
