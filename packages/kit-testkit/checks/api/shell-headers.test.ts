/**
 * The SPA shell carries the security headers the Worker sends. A browser navigation outside
 * `run_worker_first` is answered by the asset layer with `index.html`, before the Worker runs, so
 * the security-headers middleware never sees it: its headers come from `src/ui/public/_headers`,
 * which the build copies into the assets. This check asks the app the Worker serves (its units'
 * and the app's `cspSources` included) for its headers on a deployed environment and holds the
 * file's `/*` rule to the same values: framing, the content-security policy, sniffing, referrer,
 * permissions and HSTS.
 *
 * A kit check (the always tier). Harm: without them the shell can be framed and runs under no
 * policy, and a policy that lacks the app's sources blocks what the app loads. It fails when the
 * app adds `cspSources` without the same origins in `_headers`, or edits or removes the file;
 * the failure prints the lines to write.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { setupTestDatabase } from '../../src/fixtures/db'
import { request } from '../../src/fixtures/request'
import { WEB_ROOT } from '../../src/fixtures/source-files'

setupTestDatabase()

const HEADERS_FILE = 'src/ui/public/_headers'

/** The headers the security-headers middleware sets on every app response, by name. */
const SECURITY_HEADERS = [
  'Content-Security-Policy',
  'X-Frame-Options',
  'X-Content-Type-Options',
  'Referrer-Policy',
  'Permissions-Policy',
  'Strict-Transport-Security',
] as const

/** The headers of the `_headers` rule for `/*`, lower-cased names; null when the file is absent. */
function allPathsRule(file: string): Map<string, string> | null {
  if (!fs.existsSync(file)) return null
  const rule = new Map<string, string>()
  let inRule = false
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    if (!/^\s/.test(line)) {
      inRule = line.trim() === '/*'
      continue
    }
    if (!inRule) continue
    const colon = line.indexOf(':')
    if (colon > 0) {
      rule.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
    }
  }
  return rule
}

describe('the SPA shell’s static headers', () => {
  it('match the security headers the Worker sends', async () => {
    const appUrl = 'https://app.shell-headers.test'
    const env = createTestEnv({ APP_ENV: 'staging', APP_URL: appUrl } as never)
    const res = await request(`${appUrl}/api/shell-headers-probe`, {}, { env })
    const expected = SECURITY_HEADERS.map(name => [name, res.headers.get(name)] as const)
    for (const [name, value] of expected) {
      expect(value, `the Worker sends no ${name}`).toBeTruthy()
    }
    const lines = ['/*', ...expected.map(([name, value]) => `  ${name}: ${value}`)].join('\n')
    const rule = allPathsRule(path.join(WEB_ROOT, HEADERS_FILE))
    const fix = `apps/web/${HEADERS_FILE} must hold, for every path:\n${lines}`
    expect(rule, fix).not.toBeNull()
    for (const [name, value] of expected) {
      expect(rule?.get(name.toLowerCase()), fix).toBe(value)
    }
  })
})
