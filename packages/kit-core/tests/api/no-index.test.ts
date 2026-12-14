/**
 * `NO_INDEX` through the app's real composition: the var in the env reaches `loadConfig`, and the
 * app's middleware stack (`api/index.ts`, with the response-headers step mounted) answers with
 * `X-Robots-Tag` only when it is `true`.
 */

import { APP_RESPONSE_HEADERS } from '@kit-app/api/response-headers'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { NO_INDEX_ROBOTS } from '../../src/http/middleware/security-headers'

describe('NO_INDEX on the app', () => {
  it('adds X-Robots-Tag to an API answer when true, and nothing when unset', async () => {
    const on = await request('/api/health', {}, { env: createTestEnv({ NO_INDEX: 'true' }) })
    expect(on.status).toBe(200)
    expect(on.headers.get('X-Robots-Tag')).toBe(NO_INDEX_ROBOTS)
    const off = await request('/api/health', {}, { env: createTestEnv() })
    // Unset, the kit adds nothing: what is left is the app's own value, if it sets one.
    expect(off.headers.get('X-Robots-Tag')).toBe(APP_RESPONSE_HEADERS['X-Robots-Tag'] ?? null)
    // The kit's own security headers are still there.
    expect(on.headers.get('X-Frame-Options')).toBe('DENY')
  })
})
