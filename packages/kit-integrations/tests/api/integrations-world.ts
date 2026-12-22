/**
 * An organisation with an admin and two members, `zed` turned on, and helpers to connect it with
 * the credentials a test names, so each test starts from its own world.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { and, eq } from 'drizzle-orm'
import { createIntegrationClient } from '../../src/client/client'
import type { ClientEnv } from '../../src/client/env'
import { createConnectionAs, type IntegrationsScope } from '../../src/connections'
import { updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import { registeredIntegration } from '../../src/registry'
import { authFor, cfg, scopeFor } from './integrations-fixture'
import { toolUnits } from './integrations-vendor'

export const cfgZ = {
  ...cfg,
  ZED_CLIENT_ID: 'zed-client',
  ZED_CLIENT_SECRET: 'zed-secret',
} as unknown as IntegrationsScope['cfg']

type Db = Parameters<typeof createTestTenant>[0]

export async function world(db: Db) {
  const tenant = await createTestTenant(db)
  const admin = await createTestUser(db)
  const member = await createTestUser(db)
  const member2 = await createTestUser(db)
  await linkUserToTenant(db, admin.id, tenant.id, 'admin')
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  await linkUserToTenant(db, member2.id, tenant.id, 'member')
  return { db, tenant, people: { admin, member, member2 } }
}
export type World = Awaited<ReturnType<typeof world>>

export function scopeIn(
  w: World,
  who: keyof World['people'],
  pending: Promise<unknown>[] = [],
  extra: Partial<IntegrationsScope> = {}
): IntegrationsScope {
  const role = who === 'admin' ? 'admin' : 'member'
  return {
    ...scopeFor(w.db as never, authFor(w.people[who], w.tenant, role), pending),
    cfg: cfgZ,
    units: toolUnits,
    ...extra,
  }
}

export async function turnOn(w: World, id = 'zed', policy: object = {}) {
  await updateInstallationAs(scopeIn(w, 'admin'), id, { enabled: true, policy })
}

export interface Seed {
  integrationId?: string
  owner: 'org' | 'user'
  who?: keyof World['people']
  creds: { name: string; value: string; expiresAt?: Date | null }[]
}

/** A connection with the given sealed credentials; returns its row. */
export async function connectWith(w: World, seed: Seed) {
  const integrationId = seed.integrationId ?? 'zed'
  await turnOn(w, integrationId)
  const who = seed.who ?? (seed.owner === 'org' ? 'admin' : 'member')
  const made = await createConnectionAs(scopeIn(w, who), {
    integrationId,
    owner: seed.owner,
    label: `${seed.owner} ${integrationId}`,
  })
  for (const c of seed.creds) {
    await putCredential(w.db as never, cfgZ, { tenantId: w.tenant.id, connectionId: made.id }, c)
  }
  return rowOf(w, made.id)
}

export async function rowOf(w: World, id: string) {
  const [row] = await w.db
    .select()
    .from(integrationConnections)
    .where(and(eq(integrationConnections.tenantId, w.tenant.id), eq(integrationConnections.id, id)))
  if (!row) throw new Error('no such connection')
  return row
}

export function clientFor(
  w: World,
  row: Awaited<ReturnType<typeof rowOf>>,
  env: Partial<ClientEnv>,
  acting: { userId: string | null; actingAs: string; runId?: string | null } = {
    userId: null,
    actingAs: 'system:fixture-zed',
  }
) {
  const full: ClientEnv = { db: w.db as never, cfg: cfgZ, units: toolUnits, ...env }
  const registered = registeredIntegration(toolUnits, row.integrationId)
  if (!registered) throw new Error('unregistered')
  return createIntegrationClient(full, {
    registered,
    row,
    acting: { actor: systemActor('fixture-zed'), ...acting },
    baseUrl: null,
  })
}
