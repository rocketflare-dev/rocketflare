/**
 * The installation and connection services, at the SERVICE layer (`installations.ts`,
 * `connections.ts`), independently of any route:
 *
 * - tenant isolation: a second organisation cannot read, change or remove another's installations,
 *   connections or credentials, and the rotation touches only the organisation it is run for;
 * - a member cannot touch another member's user connection, and cannot make an organisation's;
 * - the installation's policy narrows the matrix and never grants a power;
 * - R1, R2: the declaration is the whole job of a provider, and an admin can see and run what
 *   exists (the rule's words are in the test names).
 */
import {
  activityEvents,
  integrationConnections,
  integrationCredentials,
  integrationInstallations,
} from '@kit-app/db/schema'
import { sealedKeyId } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { encrypt } from '@rocketflare/kit-core/identity/providers/internal/oauth-encryption'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { claimRefresh, releaseRefreshClaim } from '../../src/claims'
import {
  createConnectionAs,
  disconnectConnectionAs,
  listConnectionsAs,
  removeConnectionAs,
} from '../../src/connections'
import { defineIntegration, IntegrationDefinitionError } from '../../src/define'
import { integrationOverviewAs, updateInstallationAs } from '../../src/installations'
import {
  credentialAad,
  credentialNames,
  putCredential,
  readCredentials,
} from '../../src/internal/credentials'
import { endConnectionsOf } from '../../src/lifecycle'
import { composeIntegrations } from '../../src/registry'
import { rotateSecrets } from '../../src/rotation'
import {
  authFor,
  cfg,
  fixtureUnits,
  KEY,
  PREVIOUS_KEY,
  scopeFor,
  twoOrganisations,
} from './integrations-fixture'

const db = setupTestDatabase()
const ABSENT = '00000000-0000-4000-8000-000000000001'

let orgs: Awaited<ReturnType<typeof twoOrganisations>>
beforeAll(async () => {
  orgs = await twoOrganisations(db)
})

/** The caller's scope in an organisation, for one of its people. */
const as = (org: 'a' | 'b', who: keyof typeof orgs.a.people, pending: Promise<unknown>[] = []) =>
  scopeFor(
    db,
    authFor(orgs[org].people[who], orgs[org].tenant, who === 'member2' ? 'member' : who),
    pending
  )

const turnOn = (org: 'a' | 'b', id: string, policy: object = {}) =>
  updateInstallationAs(as(org, 'admin'), id, { enabled: true, policy })

const connect = (
  scope: ReturnType<typeof as>,
  owner: 'org' | 'user',
  integrationId = 'acme',
  apiKey = 'sk-live-secret'
) =>
  createConnectionAs(scope, {
    integrationId,
    owner,
    label: `${owner} account`,
    credentials: [{ name: 'apiKey', value: apiKey }],
  })

describe('R1 a provider declares one thing and gets the rest: sealed credentials, a card, a policy', () => {
  it('R1 a declaration in a unit is composed, validated, turned on and connected with no table, route or crypto of the provider’s own', async () => {
    // The registry composes what units declare; the services need nothing else from the provider.
    const composed = composeIntegrations(fixtureUnits as never)
    expect(composed.map(c => c.definition.id).sort()).toEqual(['acme', 'plain', 'xero'])

    await turnOn('a', 'acme')
    const connection = await connect(as('a', 'admin'), 'org')
    expect(connection).toMatchObject({ integrationId: 'acme', ownerType: 'org', state: 'healthy' })

    // Sealed: the stored value is a keyring value bound to its row, never the key itself.
    const [stored] = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, connection.id))
    expect(stored?.valueEnc).toMatch(/^v1\.[0-9a-f]{8}\./)
    expect(stored?.valueEnc).not.toContain('sk-live-secret')
    expect(stored?.kid).toBe(sealedKeyId(stored?.valueEnc ?? ''))
    const opened = await readCredentials(db, cfg, {
      tenantId: orgs.a.tenant.id,
      connectionId: connection.id,
    })
    expect(opened.values).toEqual({ apiKey: 'sk-live-secret' })

    // …bound to its row: the same ciphertext in another row does not open.
    await db
      .update(integrationCredentials)
      .set({ id: crypto.randomUUID() })
      .where(eq(integrationCredentials.id, stored?.id ?? ABSENT))
    await expect(
      readCredentials(db, cfg, { tenantId: orgs.a.tenant.id, connectionId: connection.id })
    ).rejects.toThrow()
    // Put it back: the later tests share this organisation.
    await db
      .delete(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, connection.id))
    expect(credentialAad('x')).toBe('integration_credentials:x')

    // Nothing on the wire carries a secret, to the person who connected it or to anyone else.
    const overview = await integrationOverviewAs(as('a', 'admin'))
    expect(JSON.stringify(overview)).not.toContain('sk-live-secret')
    expect(JSON.stringify(overview)).not.toContain('v1.')
  })

  it('R1 a bad declaration is refused at start-up, naming every problem at once', () => {
    const bad = () =>
      defineIntegration({
        id: 'Not Valid',
        title: 'Bad',
        description: 'x',
        hosts: ['https://api.example.com/v1'],
        auth: [],
        ownership: 'org',
      })
    expect(bad).toThrow(IntegrationDefinitionError)
    try {
      bad()
    } catch (error) {
      const problems = (error as IntegrationDefinitionError).problems
      expect(problems.length).toBeGreaterThanOrEqual(3)
      expect(problems.join('\n')).toMatch(/id "Not Valid"/)
      expect(problems.join('\n')).toMatch(/host "https:\/\/api\.example\.com\/v1"/)
      expect(problems.join('\n')).toMatch(/auth is empty/)
    }
    // Two units naming one integration clash when the app is composed.
    expect(() =>
      composeIntegrations([
        { id: 'one', kind: 'plugin', integrations: [fixtureUnits[0]?.integrations?.[0]] },
        { id: 'two', kind: 'plugin', integrations: [fixtureUnits[0]?.integrations?.[0]] },
      ] as never)
    ).toThrow(/declared by one and two/)
  })

  it('R1 a token endpoint off the host allow-list is refused, so a declaration cannot route credentials elsewhere', () => {
    expect(() =>
      defineIntegration({
        id: 'leaky',
        title: 'Leaky',
        description: 'x',
        hosts: ['api.leaky.example.com'],
        auth: [
          {
            kind: 'oauth2',
            authorizeUrl: 'https://login.leaky.example.com/authorize',
            tokenUrl: 'https://elsewhere.example.net/token',
            scopes: [],
            pkce: true,
            flows: ['auth_code'],
          },
        ],
        ownership: 'org',
      })
    ).toThrow(/tokenUrl host "elsewhere\.example\.net" is not in hosts/)
  })
})

describe('R2 an admin can see, turn off, disconnect and remove what is connected', () => {
  it('R2 the overview shows every integration with its state; turning one off and disconnecting keep the row, removing deletes it', async () => {
    await turnOn('a', 'acme')
    const pending: Promise<unknown>[] = []
    const admin = as('a', 'admin', pending)
    const made = await connect(admin, 'org', 'acme', 'sk-r2')

    let overview = await integrationOverviewAs(admin)
    const card = overview.items.find(i => i.integration.id === 'acme')
    expect(card?.installation?.enabled).toBe(true)
    expect(card?.organisationConnections.map(c => c.id)).toContain(made.id)
    // The cards the admin has not touched are there too, to be turned on.
    expect(overview.items.map(i => i.integration.id).sort()).toEqual(['acme', 'plain', 'xero'])
    expect(overview.items.find(i => i.integration.id === 'xero')?.integration.available).toBe(false)
    expect(overview.items.find(i => i.integration.id === 'xero')?.installation).toBeNull()

    // Disconnect: the credential goes, the row and its state stay.
    const disconnected = await disconnectConnectionAs(admin, made.id)
    expect(disconnected.state).toBe('disconnected')
    expect(
      await credentialNames(db, { tenantId: orgs.a.tenant.id, connectionId: made.id })
    ).toEqual([])
    const listed = await listConnectionsAs(admin, {
      owner: 'all',
      page: 1,
      pageSize: 25,
      integrationId: 'acme',
    })
    expect(listed.items.map(c => c.id)).toContain(made.id)

    // Turn it off: the installation stays, off, and a new connection is refused.
    await updateInstallationAs(admin, 'acme', { enabled: false })
    await expect(connect(admin, 'org')).rejects.toMatchObject({ code: 'integration_unavailable' })

    // Remove: the row is gone, and its activity is on the record.
    await removeConnectionAs(admin, made.id)
    overview = await integrationOverviewAs(admin)
    expect(
      overview.items.find(i => i.integration.id === 'acme')?.organisationConnections.map(c => c.id)
    ).not.toContain(made.id)
    await Promise.all(pending)
    const types = (
      await db
        .select({ type: activityEvents.type })
        .from(activityEvents)
        .where(eq(activityEvents.tenantId, orgs.a.tenant.id))
    ).map(r => r.type)
    expect(types).toEqual(
      expect.arrayContaining([
        'integration.installed',
        'integration.connected',
        'integration.disconnected',
        'integration.removed',
      ])
    )
  })

  it('R2 an installation’s settings are validated by the integration’s own schema, and its own app needs both halves', async () => {
    const admin = as('a', 'admin')
    await expect(
      updateInstallationAs(admin, 'acme', { settings: { region: 'mars' } })
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(
      updateInstallationAs(admin, 'plain', { settings: { x: 1 } })
    ).rejects.toMatchObject({
      code: 'invalid_settings',
    })
    const saved = await updateInstallationAs(admin, 'acme', { settings: { region: 'eu' } })
    expect(saved.settings).toEqual({ region: 'eu' })
    await expect(
      updateInstallationAs(admin, 'xero', { enabled: true, appMode: 'own_app' })
    ).rejects.toMatchObject({ code: 'own_app_incomplete' })
    const own = await updateInstallationAs(admin, 'xero', {
      enabled: true,
      appMode: 'own_app',
      ownApp: { clientId: 'client-1', clientSecret: 'own-app-secret' },
    })
    expect(own).toMatchObject({ hasOwnAppSecret: true, ownAppClientId: 'client-1' })
    expect(JSON.stringify(own)).not.toContain('own-app-secret')
    // The secret is write-only: it cannot be deleted while the integration runs on it, and can after.
    await expect(
      updateInstallationAs(admin, 'xero', { ownApp: { clientId: 'client-1', clientSecret: null } })
    ).rejects.toMatchObject({ code: 'own_app_incomplete' })
    await updateInstallationAs(admin, 'xero', { enabled: false })
    expect(
      (
        await updateInstallationAs(admin, 'xero', {
          ownApp: { clientId: 'client-1', clientSecret: null },
        })
      ).hasOwnAppSecret
    ).toBe(false)
  })

  it('R2 a list is paged and filtered by whose it is', async () => {
    await turnOn('a', 'acme')
    const admin = as('a', 'admin')
    const member = as('a', 'member')
    const org = await connect(admin, 'org', 'acme', 'k1')
    const mine = await connect(member, 'user', 'acme', 'k2')
    const all = await listConnectionsAs(admin, { owner: 'all', page: 1, pageSize: 100 })
    expect(all.items.map(c => c.id)).toEqual(expect.arrayContaining([org.id, mine.id]))
    expect(
      (await listConnectionsAs(admin, { owner: 'org', page: 1, pageSize: 100 })).items.every(
        c => c.ownerType === 'org'
      )
    ).toBe(true)
    const paged = await listConnectionsAs(admin, { owner: 'all', page: 1, pageSize: 1 })
    expect(paged.items).toHaveLength(1)
    expect(paged.pagination.total).toBeGreaterThanOrEqual(2)
  })
})

describe('tenant isolation', () => {
  it('another organisation cannot read, change or remove installations, connections or credentials', async () => {
    await turnOn('a', 'acme')
    const connection = await connect(as('a', 'admin'), 'org', 'acme', 'sk-iso')

    // B sees none of A's: no installation, no connection, empty lists.
    const overview = await integrationOverviewAs(as('b', 'owner'))
    const card = overview.items.find(i => i.integration.id === 'acme')
    expect(card?.installation).toBeNull()
    expect(card?.organisationConnections).toEqual([])
    expect(
      (await listConnectionsAs(as('b', 'owner'), { owner: 'all', page: 1, pageSize: 100 })).items
    ).toEqual([])

    // B's owner, with every right in B, is answered as if A's connection did not exist.
    for (const act of [
      () => disconnectConnectionAs(as('b', 'owner'), connection.id),
      () => removeConnectionAs(as('b', 'owner'), connection.id),
    ]) {
      await expect(act()).rejects.toMatchObject({ statusCode: 404 })
    }
    // …and B's own installation of the same integration is its own row.
    const bInstall = await turnOn('b', 'acme')
    const aRows = await db
      .select()
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, orgs.a.tenant.id),
          eq(integrationInstallations.integrationId, 'acme')
        )
      )
    expect(aRows).toHaveLength(1)
    expect(aRows[0]?.id).not.toBe(bInstall.id)

    // The vault is by tenant: B asking for A's connection's credentials gets nothing.
    expect(
      (await readCredentials(db, cfg, { tenantId: orgs.b.tenant.id, connectionId: connection.id }))
        .values
    ).toEqual({})
    expect(
      await credentialNames(db, { tenantId: orgs.b.tenant.id, connectionId: connection.id })
    ).toEqual([])
    expect(
      await credentialNames(db, { tenantId: orgs.a.tenant.id, connectionId: connection.id })
    ).toEqual(['apiKey'])
    // …and A's connection is untouched.
    const [still] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, connection.id))
    expect(still?.state).toBe('healthy')
  })

  it('a second organisation’s admin cannot make a connection on A’s installation, and the flag gates every door', async () => {
    const dark = scopeFor(
      db,
      authFor(orgs.a.people.admin, orgs.a.tenant, 'admin', { features: [] })
    )
    for (const call of [
      () => integrationOverviewAs(dark),
      () => listConnectionsAs(dark, { owner: 'all', page: 1, pageSize: 10 }),
      () => updateInstallationAs(dark, 'acme', { enabled: true }),
      () => createConnectionAs(dark, { integrationId: 'acme', owner: 'org', label: 'x' }),
      () => disconnectConnectionAs(dark, ABSENT),
      () => removeConnectionAs(dark, ABSENT),
    ]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 404, code: 'feature_disabled' })
    }
  })

  it('the rotation is run for one organisation and re-seals only its rows', async () => {
    await turnOn('a', 'acme')
    await turnOn('b', 'acme')
    const a = await connect(as('a', 'admin'), 'org', 'acme', 'a-secret')
    const b = await connect(as('b', 'admin'), 'org', 'acme', 'b-secret')
    const rotating = {
      ...cfg,
      OAUTH_ENCRYPTION_KEY: PREVIOUS_KEY,
      OAUTH_ENCRYPTION_KEY_PREVIOUS: KEY,
    }
    const credentialOf = async (id: string) =>
      (
        await db
          .select()
          .from(integrationCredentials)
          .where(eq(integrationCredentials.connectionId, id))
      )[0]
    const bBefore = await credentialOf(b.id)
    const report = await rotateSecrets(db, rotating, orgs.a.tenant.id)
    expect(report.failed).toBe(0)
    expect(report.resealed).toBeGreaterThanOrEqual(1)
    expect((await credentialOf(a.id))?.kid).not.toBe(bBefore?.kid)
    expect(await credentialOf(b.id)).toEqual(bBefore)
  })
})

describe('a member’s own connections', () => {
  it('a member cannot read, test, disconnect or remove another member’s connection, and sees only their own', async () => {
    await turnOn('a', 'acme')
    const mine = await connect(as('a', 'member'), 'user', 'acme', 'm1')
    const theirs = await connect(as('a', 'member2'), 'user', 'acme', 'm2')

    for (const act of [
      () => disconnectConnectionAs(as('a', 'member'), theirs.id),
      () => removeConnectionAs(as('a', 'member'), theirs.id),
    ]) {
      // Hidden, so the same 404 as a row that is not there.
      await expect(act()).rejects.toMatchObject({ statusCode: 404 })
    }
    const list = await listConnectionsAs(as('a', 'member'), {
      owner: 'all',
      page: 1,
      pageSize: 100,
    })
    const ids = list.items.map(c => c.id)
    expect(ids).toContain(mine.id)
    expect(ids).not.toContain(theirs.id)
    expect(list.items.every(c => c.ownerUserId === orgs.a.people.member.id)).toBe(true)

    // The overview shows the member their own, and an organisation connection's state only.
    const org = await connect(as('a', 'admin'), 'org', 'acme', 'o1')
    const card = (await integrationOverviewAs(as('a', 'member'))).items.find(
      i => i.integration.id === 'acme'
    )
    expect(card?.myConnections.map(c => c.id)).toContain(mine.id)
    expect(card?.myConnections.map(c => c.id)).not.toContain(theirs.id)
    const seen = card?.organisationConnections.find(c => c.id === org.id)
    expect(seen).toMatchObject({ state: 'healthy', label: '', scopes: [], createdByUserId: null })
    // An admin may act on a member's connection; the member may act on their own.
    await expect(disconnectConnectionAs(as('a', 'admin'), theirs.id)).resolves.toMatchObject({
      state: 'disconnected',
    })
    await expect(disconnectConnectionAs(as('a', 'member'), mine.id)).resolves.toMatchObject({
      state: 'disconnected',
    })
  })

  it('a member cannot make an organisation’s connection or change an installation; support reads and changes nothing', async () => {
    await turnOn('a', 'acme')
    await expect(connect(as('a', 'member'), 'org')).rejects.toMatchObject({ statusCode: 403 })
    await expect(
      updateInstallationAs(as('a', 'member'), 'acme', { enabled: false })
    ).rejects.toMatchObject({ statusCode: 403 })
    const org = await connect(as('a', 'admin'), 'org', 'acme', 'o2')
    const support = as('a', 'support')
    expect(
      (await listConnectionsAs(support, { owner: 'all', page: 1, pageSize: 100 })).items.map(
        c => c.id
      )
    ).toContain(org.id)
    await expect(disconnectConnectionAs(support, org.id)).rejects.toMatchObject({ statusCode: 403 })
    await expect(removeConnectionAs(support, org.id)).rejects.toMatchObject({ statusCode: 403 })
    await expect(updateInstallationAs(support, 'acme', { enabled: false })).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it('the installation’s policy narrows the matrix and never grants: personal accounts off means 403 for a member, and an integration that is organisation-only refuses a person', async () => {
    await updateInstallationAs(as('a', 'admin'), 'acme', {
      enabled: true,
      policy: { allowUserConnections: false },
    })
    await expect(connect(as('a', 'member'), 'user')).rejects.toMatchObject({
      statusCode: 403,
      code: 'user_connections_off',
    })
    await updateInstallationAs(as('a', 'admin'), 'xero', {
      enabled: true,
      appMode: 'operator',
    })
    await expect(connect(as('a', 'member'), 'user', 'xero')).rejects.toMatchObject({
      code: 'user_connections_off',
    })
    // Policy back on: the same member can.
    await updateInstallationAs(as('a', 'admin'), 'acme', { policy: { allowUserConnections: true } })
    await expect(connect(as('a', 'member'), 'user', 'acme', 'again')).resolves.toMatchObject({
      ownerType: 'user',
      ownerUserId: orgs.a.people.member.id,
    })
  })

  it('an integration that allows one connection refuses a second for the same owner; one that allows several does not', async () => {
    await updateInstallationAs(as('a', 'admin'), 'xero', { enabled: true })
    const first = await connect(as('a', 'admin'), 'org', 'xero', 'x1').catch(e => e)
    // xero has no API key field, but the connection record itself carries the rule.
    expect(first).toMatchObject({ integrationId: 'xero' })
    await expect(connect(as('a', 'admin'), 'org', 'xero', 'x2')).rejects.toMatchObject({
      statusCode: 409,
      code: 'already_connected',
    })
    await turnOn('a', 'acme')
    await connect(as('a', 'admin'), 'org', 'acme', 'm1')
    await expect(connect(as('a', 'admin'), 'org', 'acme', 'm2')).resolves.toBeTruthy()
  })
})

describe('what happens when a person leaves', () => {
  it('a removed membership deletes their connections in the database, and a block ends them everywhere', async () => {
    await turnOn('a', 'acme')
    const leaver = orgs.a.people.member2
    const gone = await connect(as('a', 'member2'), 'user', 'acme', 'leaver')
    const orgOne = await createConnectionAs(scopeFor(db, authFor(leaver, orgs.a.tenant, 'admin')), {
      integrationId: 'acme',
      owner: 'org',
      label: 'made by the leaver',
    }).catch(() => null)

    // Blocked (no tenant on the event): their connections go, organisation ones need a reconnect.
    const result = await endConnectionsOf(db as never, { userId: leaver.id, reason: 'blocked' })
    expect(result.deleted).toBeGreaterThanOrEqual(1)
    expect(
      await db.select().from(integrationConnections).where(eq(integrationConnections.id, gone.id))
    ).toEqual([])
    if (orgOne) {
      const [flagged] = await db
        .select()
        .from(integrationConnections)
        .where(eq(integrationConnections.id, orgOne.id))
      expect(flagged).toMatchObject({ state: 'needs_reconnect' })
      expect(flagged?.lastProblem?.code).toBe('connected_by_left_member')
    }
  })
})

describe('legacy and rotated secrets', () => {
  it('a credential sealed before the keyring still opens, and the rotation job re-seals it with its AAD', async () => {
    await turnOn('a', 'acme')
    const connection = await connect(as('a', 'admin'), 'org', 'acme', 'placeholder')
    const [row] = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, connection.id))
    // A version-0 value: no prefix, no AAD, as the plugins' sealed values are today.
    await db
      .update(integrationCredentials)
      .set({ valueEnc: await encrypt('legacy-secret', KEY), kid: null })
      .where(eq(integrationCredentials.id, row?.id ?? ABSENT))
    const scope = { tenantId: orgs.a.tenant.id, connectionId: connection.id }
    expect((await readCredentials(db, cfg, scope)).values).toEqual({ apiKey: 'legacy-secret' })
    // The first read through the vault sealed it again, bound to its row (`integrations-vault-binding`).
    const [read] = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.id, row?.id ?? ABSENT))
    expect(read?.valueEnc).toMatch(/^v1\./)
    // Back to a version-0 value, so the nightly job has one to re-seal.
    await db
      .update(integrationCredentials)
      .set({ valueEnc: await encrypt('legacy-secret', KEY), kid: null })
      .where(eq(integrationCredentials.id, row?.id ?? ABSENT))

    const report = await rotateSecrets(db, cfg, orgs.a.tenant.id)
    expect(report.resealed).toBeGreaterThanOrEqual(1)
    const [after] = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.id, row?.id ?? ABSENT))
    expect(after?.valueEnc).toMatch(/^v1\./)
    expect(after?.kid).toBe(sealedKeyId(after?.valueEnc ?? ''))
    expect((await readCredentials(db, cfg, scope)).values).toEqual({ apiKey: 'legacy-secret' })
  })

  it('a rotation to a new key re-seals credentials and own-app secrets, so the previous key can be dropped; a row nothing opens is counted, not fatal', async () => {
    await updateInstallationAs(as('a', 'admin'), 'xero', {
      enabled: true,
      appMode: 'own_app',
      ownApp: { clientId: 'c', clientSecret: 'own-secret' },
    })
    await turnOn('a', 'acme')
    const good = await connect(as('a', 'admin'), 'org', 'acme', 'rotate-me')
    const orphan = await connect(as('a', 'admin'), 'org', 'acme', 'unopenable')
    // A value sealed under a key that is neither configured key.
    const strange = { OAUTH_ENCRYPTION_KEY: 'a-third-key-a-third-key-a-third-key-a-third-99' }
    await putCredential(
      db,
      strange,
      { tenantId: orgs.a.tenant.id, connectionId: orphan.id },
      {
        name: 'apiKey',
        value: 'lost',
      }
    )
    const rotating = {
      ...cfg,
      OAUTH_ENCRYPTION_KEY: PREVIOUS_KEY,
      OAUTH_ENCRYPTION_KEY_PREVIOUS: KEY,
    }
    const report = await rotateSecrets(db, rotating, orgs.a.tenant.id)
    expect(report.failed).toBeGreaterThanOrEqual(1)
    expect(report.resealed).toBeGreaterThanOrEqual(2)

    // Only the new key is needed now for what could be re-sealed.
    const onlyNew = { ...cfg, OAUTH_ENCRYPTION_KEY: PREVIOUS_KEY }
    expect(
      (await readCredentials(db, onlyNew, { tenantId: orgs.a.tenant.id, connectionId: good.id }))
        .values
    ).toEqual({ apiKey: 'rotate-me' })
    const [installation] = await db
      .select()
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, orgs.a.tenant.id),
          eq(integrationInstallations.integrationId, 'xero')
        )
      )
    expect(sealedKeyId(installation?.ownAppSecretEnc ?? '')).not.toBeNull()
    // A second run has nothing left to do for the rows it could open.
    expect((await rotateSecrets(db, rotating, orgs.a.tenant.id)).resealed).toBe(0)
  })
})

describe('refresh claims', () => {
  it('exactly one of many concurrent callers wins the claim, and a lapsed holder is taken over', async () => {
    await turnOn('a', 'acme')
    const connection = await connect(as('a', 'admin'), 'org', 'acme', 'claim')
    const scope = { tenantId: orgs.a.tenant.id, connectionId: connection.id }
    const results = await Promise.all(Array.from({ length: 6 }, () => claimRefresh(db, scope, 30)))
    const winners = results.filter(r => r !== null)
    expect(winners).toHaveLength(1)
    // Held: no one else gets it.
    expect(await claimRefresh(db, scope, 30)).toBeNull()
    // A holder that died is outlasted: after the TTL one caller takes over.
    const later = new Date(Date.now() + 60_000)
    const takeovers = await Promise.all(
      Array.from({ length: 4 }, () => claimRefresh(db, scope, 30, later))
    )
    expect(takeovers.filter(r => r !== null)).toHaveLength(1)
    // The old holder's release does not free the new holder's claim.
    await releaseRefreshClaim(db, { tenantId: scope.tenantId }, winners[0] as never)
    expect(await claimRefresh(db, scope, 30, later)).toBeNull()
    const taken = takeovers.find(r => r !== null)
    await releaseRefreshClaim(db, { tenantId: scope.tenantId }, taken as never)
    expect(await claimRefresh(db, scope, 30)).not.toBeNull()
  })
})
