/**
 * The kit's own units sit in the app's unit list (`host.units`, the kit's first), and none of
 * them is ever the app's to govern: not grantable, not restricted, not turned off, never in a list
 * an admin sees, never among the units a person may open. Each assertion runs through the real
 * app, whose request carries the whole list, kit units included.
 */
import { domainGrantListResponseSchema } from '@rocketflare/shared/domain-grants'
import { describe, expect, it } from 'vitest'
import { assertGrantableUnit, setDomainGrant } from '@/api/services/domain-grants'
import { openDomainsFor, unitSettingsView } from '@/api/services/domain-settings'
import { isGovernedUnit, KIT_UNIT_IDS } from '@/api/units'
import { host } from '@/host'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'
import { json, request } from '../helpers/request'

const db = setupTestDatabase()
const KIT_IDS: string[] = Object.values(KIT_UNIT_IDS)
const GOVERNED_IDS = host.units.filter(isGovernedUnit).map(u => u.id)

describe('the kit units in host.units', () => {
  it('are in the list a request carries', () => {
    expect(host.units.map(u => u.id)).toEqual(expect.arrayContaining(KIT_IDS))
    expect(GOVERNED_IDS.length).toBeGreaterThan(0)
  })

  it('are not listed, grantable or switchable on /api/domain-grants', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/api/domain-grants', { headers: cookie })
    expect(res.status).toBe(200)
    const listed = domainGrantListResponseSchema.parse(await json(res))
    expect(listed.units.map(u => u.id)).toEqual(GOVERNED_IDS)
    expect(listed.settings.map(s => s.domain)).toEqual(GOVERNED_IDS)
  })

  it('keeps the list behind a session and `manage Group`', async () => {
    expect((await request('/api/domain-grants')).status).toBe(401)
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/api/domain-grants', { headers: cookie })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, error: expect.any(String) })
  })

  it('are refused by the grant and settings services, even when named directly', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    for (const id of KIT_IDS) {
      expect(() => assertGrantableUnit(host.units, id)).toThrow(
        expect.objectContaining({ code: 'unknown_domain' })
      )
      await expect(
        setDomainGrant(db, tenant.id, host.units, {
          domain: id,
          groupId: crypto.randomUUID(),
          role: 'admin',
          grantedByUserId: user.id,
        })
      ).rejects.toMatchObject({ code: 'unknown_domain' })
    }
    const view = await unitSettingsView(db, tenant.id, host.units)
    expect(view.map(s => s.domain)).toEqual(GOVERNED_IDS)
  })

  it('never appear among the units a person may open, on a cookie or an API key', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const session = (await json(await request('/auth/session', { headers: cookie }))) as {
      domains?: string[]
    }
    expect(session.domains).toEqual(GOVERNED_IDS)

    const { key } = await createTestApiKey(db, tenant.id, user.id, { scopes: ['*'] })
    const res = await request('/api/home/summary', { headers: bearerHeader(key) })
    expect(res.status).toBe(200)

    // A kit unit named in a stored setting or grant is still not opened: only governed units are.
    const open = openDomainsFor(host.units, {
      tenantRole: 'member',
      bypass: true,
      grants: KIT_IDS.map(domain => ({ domain, role: 'admin' as const })),
      settings: KIT_IDS.map(domain => ({ domain, access: 'tenant' as const, enabled: true })),
    })
    expect(open.domains).toEqual(GOVERNED_IDS)
  })
})
