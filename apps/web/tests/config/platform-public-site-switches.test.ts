/**
 * The public-site switches member of the platform seam, without a database. The rules every
 * implementation keeps (null until written, the last write read back, units apart, no expiry) are
 * the conformance suite's (`@testkit/conformance/platform/switches`, run by
 * `platform-switches-conformance.test.ts`). Here: Cloudflare's builder (and the app's
 * `kit.platform`) yields the switches whenever `RATE_LIMIT_KV` is bound and not without it, and
 * stores each unit's value under `public-site-switch:<unit id>` (a stored format) with no TTL;
 * and the kit-core service writes a fresh value each time and reads back null with no store.
 */

import { EMPTY_PLATFORM } from '@rocketflare/kit-core/platform/types'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import {
  createTestEnv,
  MemoryKV,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { readKitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import {
  bumpPublicSiteSwitch,
  readPublicSiteSwitch,
} from '../../../../packages/kit-core/src/org/public-site-switch'

describe('Cloudflare: the platform builder', () => {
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

  it('stores each unit’s value under public-site-switch:<unit id>, with no TTL', async () => {
    const kv = new MemoryKV()
    const env = createTestEnv({ RATE_LIMIT_KV: kv as unknown as KVNamespace })
    const switches = cloudflarePlatform(env, loadConfig(env)).publicSiteSwitches
    await switches?.write('sites', 'v1')
    expect([...kv.store.keys()]).toEqual(['public-site-switch:sites'])
    expect(kv.store.get('public-site-switch:sites')).toMatchObject({ value: 'v1' })
    expect(kv.store.get('public-site-switch:sites')?.expiresAt).toBeUndefined()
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
    const source = readKitFile('kit-core/org/public-site-switch')
    expect(source).not.toMatch(/RATE_LIMIT_KV|KVNamespace|AppBindings/)
  })
})
