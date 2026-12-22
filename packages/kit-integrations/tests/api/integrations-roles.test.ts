/**
 * R5: roles can be added and changed in an app. An app built on the kit scopes a role to ONE
 * integration with `withCells` / `withAppRoles` in its `kit.ts`, and the services honour it with no
 * change of their own: they check by instance (`assertCanOn`) and list through `rulesToSql`, never
 * by a role name.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  checkMatrix,
  kitRoles,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  createConnectionAs,
  disconnectConnectionAs,
  listConnectionsAs,
} from '../../src/connections'
import { integrationOverviewAs, updateInstallationAs } from '../../src/installations'
import { authFor, scopeFor, twoOrganisations } from './integrations-fixture'

const db = setupTestDatabase()
let orgs: Awaited<ReturnType<typeof twoOrganisations>>
beforeAll(async () => {
  orgs = await twoOrganisations(db)
  const admin = scopeFor(db, authFor(orgs.a.people.admin, orgs.a.tenant, 'admin'))
  for (const id of ['acme', 'plain']) await updateInstallationAs(admin, id, { enabled: true })
})

describe('R5 an app scopes a role to one integration with withCells and withAppRoles', () => {
  // The app's `kit.ts`: a new role that manages ONE integration, and the member narrowed to read it.
  const ROLES = buildRoleContracts({
    acmeSteward: { label: 'Acme steward', rank: 40, like: 'member' },
  })
  const matrix = checkMatrix(
    withCells(
      withAppRoles(kitRoles, ROLES),
      'acmeSteward' as never,
      {
        Integration: [{ actions: ['read', 'update'], when: { integrationId: 'acme' } }],
        IntegrationConnection: [{ actions: ['manage'], when: { integrationId: 'acme' } }],
      } as never
    )
  )
  const steward = () =>
    scopeFor(db, authFor(orgs.a.people.member, orgs.a.tenant, 'acmeSteward', { matrix }))

  it('R5 the steward sees, configures and connects acme, and nothing else', async () => {
    const overview = await integrationOverviewAs(steward())
    expect(overview.items.map(i => i.integration.id)).toEqual(['acme'])
    await expect(
      updateInstallationAs(steward(), 'acme', { policy: { allowUserConnections: true } })
    ).resolves.toMatchObject({ integrationId: 'acme' })
    // Another integration is hidden: the same 404 as one that does not exist, never a 403.
    await expect(
      updateInstallationAs(steward(), 'plain', { enabled: false })
    ).rejects.toMatchObject({
      statusCode: 404,
    })
    const made = await createConnectionAs(steward(), {
      integrationId: 'acme',
      owner: 'org',
      label: 'steward made',
      credentials: [{ name: 'apiKey', value: 'k' }],
    })
    await expect(
      createConnectionAs(steward(), { integrationId: 'plain', owner: 'org', label: 'x' })
    ).rejects.toMatchObject({ statusCode: 403 })

    // A list is the SQL form of the same rule: acme's connections, none of plain's.
    const admin = scopeFor(db, authFor(orgs.a.people.admin, orgs.a.tenant, 'admin'))
    const other = await createConnectionAs(admin, {
      integrationId: 'plain',
      owner: 'org',
      label: 'plain one',
    })
    const ids = (await listConnectionsAs(steward(), { owner: 'all', page: 1, pageSize: 100 })).items
    expect(ids.map(c => c.id)).toContain(made.id)
    expect(ids.map(c => c.id)).not.toContain(other.id)
    expect(ids.every(c => c.integrationId === 'acme')).toBe(true)
    await expect(disconnectConnectionAs(steward(), other.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(disconnectConnectionAs(steward(), made.id)).resolves.toMatchObject({
      state: 'disconnected',
    })
  })

  it('R5 the built-in member, narrowed in the app with withCells, loses what the app took away', async () => {
    const narrowed = checkMatrix(withCells(kitRoles, 'member', { Integration: [] } as never))
    const member = scopeFor(
      db,
      authFor(orgs.a.people.member, orgs.a.tenant, 'member', { matrix: narrowed })
    )
    expect((await integrationOverviewAs(member)).items).toEqual([])
    // The same service, the same call, the kit's default matrix: the member sees every integration.
    const standard = scopeFor(db, authFor(orgs.a.people.member, orgs.a.tenant, 'member'))
    expect((await integrationOverviewAs(standard)).items.length).toBeGreaterThanOrEqual(3)
    // And the service never named a role: a row is only ever written by the ability's say.
    const rows = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, orgs.a.tenant.id))
    expect(rows.length).toBeGreaterThan(0)
  })
})
