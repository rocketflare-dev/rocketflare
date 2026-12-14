/**
 * `cspSources` through the app's real assembly (`createApp` over the app's units and a fixture
 * unit): a unit's sources reach the policy the app sends, on top of whatever the app declares
 * itself (`APP_CSP_SOURCES`), and a refused source stops the app where it is built. The rules
 * themselves are `tests/config/csp-sources.test.ts`.
 */

import { createApp } from '@kit-app/api/index'
import { kit } from '@kit-app/kit'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'

const env = createTestEnv()

const fixture = (cspSources: unknown) =>
  ({
    id: 'csp-fixture',
    kind: 'plugin',
    shared: { id: 'csp-fixture', label: 'CSP fixture' },
    cspSources,
  }) as never

describe("a unit's cspSources in the app's policy", () => {
  it('reach the content security policy of an app response', async () => {
    const app = createApp([
      ...kit.units,
      fixture({
        scriptSrc: ['https://js.csp-fixture.example'],
        frameSrc: ['https://frames.csp-fixture.example'],
      }),
    ])
    const res = await request('/api/health', {}, { app: app as never, env })
    const policy = res.headers.get('Content-Security-Policy') ?? ''
    const directive = (name: string) => policy.split('; ').find(d => d.startsWith(`${name} `)) ?? ''
    expect(directive('script-src').split(' ')).toContain('https://js.csp-fixture.example')
    expect(directive('script-src').split(' ')).not.toContain("'unsafe-eval'")
    expect(directive('frame-src').split(' ')).toContain('https://frames.csp-fixture.example')
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'")
  })

  it('refuse a source that would weaken it, when the app is built', () => {
    expect(() => createApp([...kit.units, fixture({ scriptSrc: ["'unsafe-inline'"] })])).toThrow(
      /"'unsafe-inline'" \(the unit 'csp-fixture'\)/
    )
  })
})
