/**
 * The public-site switches member of the platform seam, without a database: the Cloudflare
 * builder (and the app's `kit.platform`) yields it whenever `RATE_LIMIT_KV` is bound and not
 * without it; it stores each unit's value under `public-site-switch:<unit id>` (a stored format)
 * with no expiry; and the kit-core service writes a fresh value each time and reads back null
 * with no store.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { bumpPublicSiteSwitch, readPublicSiteSwitch } from '@/api/services/public-site-switch'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import { EMPTY_PLATFORM } from '@/platform/types'
import { createTestEnv, MemoryKV } from '../mocks/bindings'

describe('the platform builder', () => {
  it('yields the switches whenever RATE_LIMIT_KV is bound, and none without it', () => {
    const env = createTestEnv()
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.publicSiteSwitches).not.toBeNull()
    }
    const bare = createTestEnv({ RATE_LIMIT_KV: undefined })
    expect(cloudflarePlatform(bare, loadConfig(bare)).publicSiteSwitches).toBeNull()
    expect(EMPTY_PLATFORM.publicSiteSwitches).toBeNull()
  })

  it('stores each unit’s value under public-site-switch:<unit id>, unexpiring', async () => {
    const kv = new MemoryKV()
    const env = createTestEnv({ RATE_LIMIT_KV: kv as unknown as KVNamespace })
    const switches = cloudflarePlatform(env, loadConfig(env)).publicSiteSwitches
    expect(await switches?.read('sites')).toBeNull()
    await switches?.write('sites', 'v1')
    expect([...kv.store.keys()]).toEqual(['public-site-switch:sites'])
    expect(kv.store.get('public-site-switch:sites')).toMatchObject({ value: 'v1' })
    expect(kv.store.get('public-site-switch:sites')?.expiresAt).toBeUndefined()
    expect(await switches?.read('sites')).toBe('v1')
    expect(await switches?.read('other')).toBeNull()
  })
})

describe('the kill switch service', () => {
  it('writes a fresh value on each bump, and reads null with no store', async () => {
    const env = createTestEnv()
    const switches = cloudflarePlatform(env, loadConfig(env)).publicSiteSwitches
    await bumpPublicSiteSwitch(switches, 'sites')
    const first = await readPublicSiteSwitch(switches, 'sites')
    expect(first).toMatch(/^[0-9a-z]+[0-9a-f]{8}$/)
    await bumpPublicSiteSwitch(switches, 'sites')
    expect(await readPublicSiteSwitch(switches, 'sites')).not.toBe(first)
    await expect(bumpPublicSiteSwitch(null, 'sites')).resolves.toBeUndefined()
    expect(await readPublicSiteSwitch(null, 'sites')).toBeNull()
  })

  it('names no KV and reads no binding', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../../src/api/services/public-site-switch.ts', import.meta.url)),
      'utf8'
    )
    expect(source).not.toMatch(/RATE_LIMIT_KV|KVNamespace|AppBindings/)
  })
})
