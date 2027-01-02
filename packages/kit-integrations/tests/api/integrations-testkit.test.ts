/**
 * `@testkit/integrations` (`@rocketflare/kit-testkit/integrations`), proved on the fixture
 * integrations: the fake vendor pins hosts and records who each call ran as, `connectAs` connects
 * without OAuth, and the copyable isolation and over-MCP cases pass for an integration written as
 * the scaffold writes one.
 *
 * R3: who a call ran as is recorded by the fake vendor, so a test can assert it.
 */
import { integrationCredentials } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import {
  connectAs,
  fakeVendor,
  overMcpCases,
  tenantIsolationCases,
} from '@rocketflare/kit-testkit/integrations'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { toolUnits, zed } from './integrations-vendor'
import { world } from './integrations-world'

const db = setupTestDatabase()
const routes = { 'GET /things': [{ id: 1 }], '/me': { id: 'u1', name: 'Una' } }

describe('fakeVendor', () => {
  it('R3: records each call with who it ran as', async () => {
    const vendor = fakeVendor({ hosts: ['api.zed.example.com'], routes })
    await vendor.fetchAs('person')('https://api.zed.example.com/things')
    await vendor.fetchAs('system:digest')('https://api.zed.example.com/me', { method: 'POST' })
    expect(vendor.calls.map(c => [c.method, c.url.pathname, c.ranAs, c.route])).toEqual([
      ['GET', '/things', 'person', 'GET /things'],
      ['POST', '/me', 'system:digest', '/me'],
    ])
    expect(vendor.callsAs('person')).toHaveLength(1)
  })

  it('R1: fails the test at once on a host that is not pinned, whatever the code caught', async () => {
    const vendor = fakeVendor({ hosts: ['api.zed.example.com'], routes })
    for (const url of [
      'https://evil.example.com/things',
      'http://api.zed.example.com/things',
      'https://api.zed.example.com:8443/things',
      'https://u:p@api.zed.example.com/things',
    ]) {
      await expect(vendor.fetch(url)).rejects.toThrow(/not one of hosts/)
    }
    expect(vendor.calls).toHaveLength(0)
  })

  it('answers 404 for a route it does not have, and records it as unmatched', async () => {
    const vendor = fakeVendor({ hosts: ['api.zed.example.com'], routes })
    const res = await vendor.fetch('https://api.zed.example.com/nope')
    expect(res.status).toBe(404)
    expect(vendor.calls[0]?.route).toBeNull()
  })

  it('ends a call its caller gave up on, as a real fetch does', async () => {
    const never = () => new Promise<never>(() => {})
    const vendor = fakeVendor({
      hosts: ['api.zed.example.com'],
      routes: { '/slow': never, '/me': { id: 'u1' } },
    })
    const caller = new AbortController()
    const init = { signal: caller.signal }
    const slow = vendor.fetch('https://api.zed.example.com/slow', init)
    expect((await vendor.fetch('https://api.zed.example.com/me', init)).status).toBe(200)
    caller.abort(new Error('enough'))
    await expect(slow).rejects.toThrow('enough')
    await expect(vendor.fetch('https://api.zed.example.com/me', init)).rejects.toThrow('enough')
    expect(vendor.calls).toHaveLength(3)
  })
})

describe('connectAs', () => {
  it('R2: connects without OAuth, seals the credentials, and gives the real client over the vendor', async () => {
    const w = await world(db)
    const vendor = fakeVendor({ hosts: ['api.zed.example.com'], routes })
    const connected = await connectAs(
      db,
      w.tenant,
      w.people.member,
      zed,
      { access: 'plain-access' },
      {
        vendor,
        units: toolUnits,
      }
    )
    const stored = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, connected.connection.id))
    expect(stored).toHaveLength(1)
    expect(stored[0]?.valueEnc).not.toContain('plain-access')
    const res = await connected.client().fetch('https://api.zed.example.com/things')
    expect(await res.json()).toEqual([{ id: 1 }])
    expect(vendor.calls[0]).toMatchObject({ ranAs: 'person' })
    expect(vendor.calls[0]?.headers.get('authorization')).toBe('Bearer plain-access')
  })
})

describe('the copyable cases', () => {
  tenantIsolationCases(async () => {
    const a = await world(db)
    const b = await world(db)
    return {
      db,
      integration: zed,
      creds: { access: 'secret-a' },
      a: { tenant: a.tenant, user: a.people.member },
      b: { tenant: b.tenant, user: b.people.member },
    }
  })
})

describe('over MCP', () => {
  withServerPlugins([{ shared: { id: 'fixture-zed', label: 'Fixture zed' }, integrations: [zed] }])
  const vendor = fakeVendor({ hosts: ['api.zed.example.com'], routes })
  overMcpCases(async () => {
    const w = await world(db)
    return {
      db,
      integration: zed,
      tenant: w.tenant,
      user: w.people.member,
      other: w.people.member2,
      vendor,
      creds: { access: 'tok' },
      readTool: 'list_things',
      writeTool: 'create_thing',
    }
  })
})
