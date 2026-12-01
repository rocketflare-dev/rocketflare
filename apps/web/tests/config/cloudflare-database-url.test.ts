/**
 * Which connection string a Cloudflare invocation's database opens, by driver and by what is
 * bound: under `postgres` a preview branch's URL, then the Hyperdrive binding's, then the
 * `DATABASE_URL` secret; under `neon` the binding is ignored. No database: the URL is resolved,
 * never connected.
 */
import { describe, expect, it } from 'vitest'
import type { AppConfig } from '@/config'
import { resolveDatabaseUrl } from '@/db/client'
import { cloudflareDatabaseEnv } from '@/platform/cloudflare/database'

type Case = {
  driver?: string
  hyperdrive?: string
  preview?: string
  url?: string
  expected: string | RegExp
}

const CASES: Case[] = [
  { hyperdrive: 'postgres://h', url: 'postgres://d', expected: 'postgres://h' },
  { driver: 'postgres', hyperdrive: 'postgres://h', expected: 'postgres://h' },
  { url: 'postgres://d', expected: 'postgres://d' },
  {
    preview: 'postgres://p',
    hyperdrive: 'postgres://h',
    url: 'postgres://d',
    expected: 'postgres://p',
  },
  { driver: 'neon', hyperdrive: 'postgres://h', url: 'postgres://d', expected: 'postgres://d' },
  { driver: 'neon', preview: 'postgres://p', hyperdrive: 'postgres://h', expected: 'postgres://p' },
  { hyperdrive: '', url: 'postgres://d', expected: 'postgres://d' },
  { expected: /set the HYPERDRIVE binding or DATABASE_URL secret/ },
  {
    driver: 'neon',
    hyperdrive: 'postgres://h',
    expected: /DATABASE_DRIVER=neon needs the DATABASE_URL/,
  },
]

/** The env one invocation's opener resolves from: the app's config plus its bindings. */
function resolveFor(c: Case): string {
  const config = {
    DATABASE_DRIVER: c.driver,
    PREVIEW_DATABASE_URL: c.preview,
    DATABASE_URL: c.url,
  }
  const env = c.hyperdrive === undefined ? {} : { HYPERDRIVE: { connectionString: c.hyperdrive } }
  return resolveDatabaseUrl(cloudflareDatabaseEnv(env as never, config as unknown as AppConfig))
}

describe('the Cloudflare database URL', () => {
  it.each(CASES)('%o', c => {
    if (typeof c.expected === 'string') expect(resolveFor(c)).toBe(c.expected)
    else expect(() => resolveFor(c)).toThrow(c.expected)
  })
})
