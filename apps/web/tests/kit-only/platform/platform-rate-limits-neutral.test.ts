/**
 * The neutral side of the limits names no KV.
 * Moved from `packages/kit-platform-cloudflare/tests/config/platform-rate-limits.test.ts` (kit 1.6): it reads files across the kit's packages and the checkout's
 * routes, a claim about the kit's tree rather than the package over the fixture app.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../../..')

describe('the neutral side names no KV', () => {
  // These hold the policy and its callers; only `src/platform/cloudflare/` may know it is KV.
  const NEUTRAL = [
    'kit-core/platform/types',
    'kit-core/http/middleware/rate-limit',
    'kit-core/identity/sign-in/magic-link-sign-in',
    'kit-core/org/tenant-admin',
    'kit-core/admin/admin-console',
    'kit-mcp/server',
    'kit-ai/models/configs',
    'kit-mcp/oauth-router',
    'kit-mcp/mcp-router',
    'apps/web/src/api/routes/ai-config.ts',
    'apps/web/src/api/routes/auth/magic-link.ts',
    'apps/web/src/api/routes/tenant.ts',
    'apps/web/src/api/routes/tenants.ts',
    'apps/web/src/api/routes/admin.ts',
  ]
  /** A kit key's or an app path's text (`packages/kit-tools/src/repository/kit-files.mjs`), wherever the file is. */
  const source = (file: string) => readFileSync(path.join(REPO, fileOf(file)), 'utf8')

  it.each(NEUTRAL)('%s', file => {
    const text = source(file)
    expect(text).not.toMatch(/\bKVNamespace\b/)
    expect(text).not.toMatch(/\bRateLimitKv\b/)
    expect(text).not.toMatch(/\.RATE_LIMIT_KV\b/)
    expect(text).not.toMatch(/from '[^']*(platform\/cloudflare|kit-platform-cloudflare)(\/|')/)
  })

  it('the KV implementation loads outside the Workers runtime', () => {
    // Like the hub's files: `pnpm seed` and the plugin API reach `cloudflarePlatform` under Node.
    const text = source('kit-platform-cloudflare/internal/rate-limits')
    expect(text).not.toMatch(/from 'cloudflare:workers'/)
    expect(text).not.toMatch(/^import (?!type )/m)
  })
})
