/**
 * The kit's config defaults come from its brand file (`src/brand.ts`), so the names it shows and
 * runs under are one decision: `APP_SLUG` and `APP_NAME` when the env sets neither, a mailbox for
 * the sender, and a slug that is no slug refused. Kit-only: an app's brand and config are its own;
 * the names it runs under are a kit check (`packages/kit-testkit/checks/config/runtime-names.test.ts`).
 */
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { describe, expect, it } from 'vitest'
import { BRAND } from '@/brand'
import { loadConfig } from '@/config'

/** The app's config as the test env loads it: `APP_SLUG` from `src/brand.ts`. */
const cfg = loadConfig(createTestEnv())

describe('config defaults', () => {
  it('name the app when the env sets no APP_NAME or APP_SLUG, and send from a mailbox', () => {
    const env = createTestEnv()
    const { APP_NAME: _name, EMAIL_FROM: _from, ...rest } = env as Record<string, unknown>
    const defaults = loadConfig({ ...rest })
    expect(defaults.APP_SLUG).toBe(BRAND.slug)
    expect(defaults.APP_NAME).toBe(BRAND.name)
    // The sender is the app's to choose (`src/config.ts`): a mailbox, bare or with a display name.
    // The kit's own default is pinned kit-only (`tests/kit-only/app-config-defaults.test.ts`).
    expect(defaults.EMAIL_FROM).toMatch(/^(?:[^<>]+ <[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/)
  })

  it('come from the app’s brand file, so the names it shows and runs under are one decision', () => {
    expect(cfg.APP_SLUG).toBe(BRAND.slug)
    const {
      APP_NAME: _name,
      EMAIL_FROM: _from,
      ...rest
    } = createTestEnv() as Record<string, unknown>
    expect(loadConfig({ ...rest }).APP_NAME).toBe(BRAND.name)
  })

  it('refuse an APP_SLUG that is no slug', () => {
    for (const bad of ['My App', 'my_app', 'my-app-', '-app', '1app', '']) {
      expect(() => loadConfig(createTestEnv({ APP_SLUG: bad } as never)), bad).toThrow(/APP_SLUG/)
    }
    expect(loadConfig(createTestEnv({ APP_SLUG: 'acme-ops' } as never)).APP_SLUG).toBe('acme-ops')
  })
})
