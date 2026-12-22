/**
 * What the integrations API tests share: a fixture unit declaring two integrations of their own
 * (never a plugin's keys), people in two organisations, and the auth context a route would hand a
 * service, built from a real role matrix.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import type { RoleMatrix } from '@rocketflare/kit-core/permissions/internal'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { z } from 'zod'
import type { IntegrationsScope } from '../../src/connections'
import { apiKeyAuth, defineIntegration, noAuth, oauth2Auth } from '../../src/define'
import type { IntegrationUnit } from '../../src/registry'

export const KEY = 'integrations-test-key-integrations-test-key-0123'
export const PREVIOUS_KEY = 'integrations-previous-key-integrations-previous-45'

export const cfg = { ...loadConfig(createTestEnv()), OAUTH_ENCRYPTION_KEY: KEY }

/** An API-key integration both an organisation and a person may connect, several accounts each. */
export const acme = defineIntegration({
  id: 'acme',
  title: 'Acme',
  description: 'Read orders from Acme.',
  hosts: ['api.acme.example.com'],
  auth: [
    apiKeyAuth({
      fields: [{ name: 'apiKey', label: 'API key', secret: true }],
      place: 'bearer',
    }),
  ],
  ownership: 'both',
  many: true,
  settings: z.object({ region: z.enum(['eu', 'us']) }).strict(),
  permissions: ['Can read orders'],
})

/** An OAuth integration only the organisation connects, one account. */
export const xero = defineIntegration({
  id: 'xero',
  title: 'Xero',
  description: 'Read invoices from Xero.',
  hosts: ['api.xero.example.com', 'identity.xero.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.xero.example.com/authorize',
      tokenUrl: 'https://identity.xero.example.com/token',
      scopes: ['accounting.read'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'XERO_CLIENT_ID', clientSecretKey: 'XERO_CLIENT_SECRET' },
    }),
  ],
  ownership: 'org',
})

/** A third, for scoping a role to one of several. */
export const plain = defineIntegration({
  id: 'plain',
  title: 'Plain',
  description: 'A public API.',
  hosts: ['api.plain.example.com'],
  auth: [noAuth],
  ownership: 'both',
})

/** The fixture unit the services read integrations from. */
export const fixtureUnits = [
  { id: 'fixture-integrations', kind: 'plugin', integrations: [acme, xero, plain] },
] as unknown as readonly IntegrationUnit[]

type Tenant = Awaited<ReturnType<typeof createTestTenant>>
type Person = Awaited<ReturnType<typeof createTestUser>>

/** The auth context a route would hand a service: a person in an organisation, at a role. */
export function authFor(
  user: Pick<Person, 'id'>,
  tenant: Pick<Tenant, 'id' | 'name' | 'slug'>,
  role: string,
  opts: { features?: string[]; matrix?: RoleMatrix<string> } = {}
): AuthContext {
  const features = opts.features ?? ['integrations']
  const units = opts.matrix
    ? [createKitCoreUnit(opts.matrix)]
    : (kit.units as unknown as Parameters<typeof buildAbility>[1])
  const actor = {
    kind: 'person',
    via: 'session',
    userId: user.id,
    tenantId: tenant.id,
    role,
    groupIds: [],
  } as const
  return {
    user,
    tenantId: tenant.id,
    tenantUser: { role },
    tenant,
    session: { id: 'test-session' },
    accessRequestStatus: null,
    ability: buildAbility(
      {
        role: role as never,
        isGlobalAdmin: false,
        features,
        domainRoles: {},
        actor: actor as never,
      },
      units as never
    ),
    actor,
    isGlobalAdmin: false,
    features,
    groups: [],
    domainRoles: {},
    domains: [],
    grantedDomains: [],
  } as unknown as AuthContext
}

/** Two organisations, each with an owner, an admin, two members and a support person. */
export async function twoOrganisations(db: Parameters<typeof createTestTenant>[0]) {
  const make = async () => {
    const tenant = await createTestTenant(db)
    const people: Record<'owner' | 'admin' | 'member' | 'member2' | 'support', Person> = {
      owner: await createTestUser(db),
      admin: await createTestUser(db),
      member: await createTestUser(db),
      member2: await createTestUser(db),
      support: await createTestUser(db),
    }
    await linkUserToTenant(db, people.owner.id, tenant.id, 'owner')
    await linkUserToTenant(db, people.admin.id, tenant.id, 'admin')
    await linkUserToTenant(db, people.member.id, tenant.id, 'member')
    await linkUserToTenant(db, people.member2.id, tenant.id, 'member')
    await linkUserToTenant(db, people.support.id, tenant.id, 'support')
    return { tenant, people }
  }
  return { a: await make(), b: await make() }
}

/** A scope whose deferred work (activity rows) can be awaited. */
export function scopeFor(
  db: IntegrationsScope['db'],
  auth: AuthContext,
  pending: Promise<unknown>[] = []
): IntegrationsScope {
  return {
    db,
    cfg: cfg as unknown as IntegrationsScope['cfg'],
    units: fixtureUnits,
    auth,
    defer: fn => {
      pending.push(fn())
    },
  }
}
