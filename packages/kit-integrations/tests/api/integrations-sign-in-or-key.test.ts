/**
 * An integration that takes a sign-in or a key: what the overview offers when the sign-in is not
 * set up, and that whichever was used last is the only credential sent.
 */

import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { beforeEach, describe, expect, it } from 'vitest'
import { completeConnectAs, startConnectAs } from '../../src/connect'
import { disconnectConnectionAs, type IntegrationsScope } from '../../src/connections'
import { apiKeyAuth, defineIntegration, oauth2Auth } from '../../src/define'
import { integrationOverviewAs, updateInstallationAs } from '../../src/installations'
import { credentialNames } from '../../src/internal/credentials'
import { startConnectionAs } from '../../src/management'
import { probeConnection } from '../../src/probe'
import type { IntegrationUnit } from '../../src/registry'
import { cfg } from './integrations-fixture'
import { fakeVendor, json, tokens } from './integrations-vendor'
import { rowOf, scopeIn, type World, world } from './integrations-world'

const hub = defineIntegration({
  id: 'hub',
  title: 'Hub',
  description: 'Issues in Hub.',
  hosts: ['api.hub.example.com', 'login.hub.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.hub.example.com/authorize',
      tokenUrl: 'https://login.hub.example.com/token',
      scopes: ['issues'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'HUB_CLIENT_ID', clientSecretKey: 'HUB_CLIENT_SECRET' },
    }),
    apiKeyAuth({ fields: [{ name: 'token', label: 'Key', secret: true }], place: 'bearer' }),
  ],
  ownership: 'both',
  account: ({ idToken }) => ({ id: idToken, label: `${idToken}@acme.com`, domain: 'acme.com' }),
  health: async client => {
    const res = await client.fetch('https://api.hub.example.com/me')
    return res.ok ? { ok: true } : { ok: false, code: 'refused', message: 'No.' }
  },
})
const units = [
  { id: 'fixture-hub', kind: 'plugin', integrations: [hub] },
] as unknown as readonly IntegrationUnit[]
const withApp = {
  ...cfg,
  HUB_CLIENT_ID: 'hub-client',
  HUB_CLIENT_SECRET: 'hub-secret',
} as unknown as IntegrationsScope['cfg']
const withoutApp = cfg as unknown as IntegrationsScope['cfg']

const db = setupTestDatabase()
let w: World
beforeEach(async () => {
  w = await world(db)
  await updateInstallationAs(scopeIn(w, 'admin', [], { units, cfg: withApp }), 'hub', {
    enabled: true,
  })
})

const vendorFor = () =>
  fakeVendor(call =>
    call.url.pathname === '/token'
      ? tokens('signed-in-access', { refresh_token: 'signed-in-refresh', id_token: 'ada' })
      : json({ ok: true })
  )
const scope = (
  who: 'admin' | 'member',
  vendor = vendorFor(),
  config: IntegrationsScope['cfg'] = withApp
) => scopeIn(w, who, [], { units, cfg: config, client: { fetch: vendor.fetch } })

async function signIn(who: 'admin' | 'member', owner: 'org' | 'user', reconnectId?: string) {
  const redirectUri = 'https://app.example.com/api/integrations/callback'
  const { url } = await startConnectAs(scope(who), {
    integrationId: 'hub',
    owner,
    flow: 'auth_code',
    redirectUri,
    ...(reconnectId ? { reconnectId } : {}),
  })
  return completeConnectAs(scope(who), {
    state: new URL(url).searchParams.get('state') as string,
    params: { code: 'c' },
  })
}
const useKey = async (
  who: 'admin' | 'member',
  owner: 'org' | 'user',
  extra: { connectionId?: string } = {},
  s = scope(who)
) => {
  const answer = await startConnectionAs(s, 'hub', {
    method: 'api_key',
    owner,
    fields: { token: 'the-key' },
    ...extra,
  })
  if (answer.kind !== 'connected') throw new Error('expected a connection')
  return answer.connection
}
/** What the vendor is sent when the connection's own health runs. */
async function sentBy(connectionId: string) {
  const vendor = vendorFor()
  await probeConnection(
    { db: db as never, cfg: withApp, units, fetch: vendor.fetch },
    await rowOf(w, connectionId),
    { scheduled: systemActor('fixture-hub') }
  )
  return vendor.calls.map(c => c.headers.get('authorization'))
}
const described = async (config: IntegrationsScope['cfg']) =>
  (await integrationOverviewAs(scope('admin', vendorFor(), config))).items.find(
    i => i.integration.id === 'hub'
  )?.integration

describe('what the overview offers', () => {
  it('both, where the operator set the sign-in up', async () => {
    const it = await described(withApp)
    expect(it).toMatchObject({ available: true, auth: ['oauth2', 'api_key'] })
    expect(it?.signInUnavailable).toBeUndefined()
    expect(it?.needsOwnApp).toBeUndefined()
  })

  it('the key alone where nobody did, and the sign-in again once the organisation saves its app', async () => {
    expect(await described(withoutApp)).toMatchObject({
      available: true,
      signInUnavailable: true,
      needsOwnApp: true,
    })
    const made = await useKey('admin', 'org', {}, scope('admin', vendorFor(), withoutApp))
    expect(made.state).toBe('healthy')
    await updateInstallationAs(scope('admin'), 'hub', {
      appMode: 'own_app',
      ownApp: { clientId: 'org-app', clientSecret: 'org-secret' },
    })
    const own = await described(withoutApp)
    expect(own).toMatchObject({ available: true, needsOwnApp: true })
    expect(own?.signInUnavailable).toBeUndefined()
  })
})

describe.each([
  ['the organisation’s', 'admin', 'org'],
  ['a person’s own', 'member', 'user'],
] as const)('%s connection', (_whose, who, owner) => {
  it('takes a key', async () => {
    const made = await useKey(who, owner)
    expect(made).toMatchObject({ ownerType: owner, state: 'healthy' })
    expect(await sentBy(made.id)).toEqual(['Bearer the-key'])
  })

  it('reconnected with a key sends the key, and keeps nothing of the sign-in', async () => {
    const signed = await signIn(who, owner)
    expect(signed).toMatchObject({ label: 'ada@acme.com', externalAccountId: 'ada' })
    expect(await sentBy(signed.id)).toEqual(['Bearer signed-in-access'])
    const keyed = await useKey(who, owner, { connectionId: signed.id })
    expect(keyed).toMatchObject({ id: signed.id, label: 'Hub', externalAccountId: null })
    expect((await rowOf(w, signed.id)).accountDomain).toBeNull()
    expect(
      await credentialNames(db as never, { tenantId: w.tenant.id, connectionId: signed.id })
    ).toEqual(['token'])
    expect(await sentBy(signed.id)).toEqual(['Bearer the-key'])
  })

  it('reconnected with a sign-in sends its token, and keeps nothing of the key', async () => {
    const keyed = await useKey(who, owner)
    await signIn(who, owner, keyed.id)
    expect(
      await credentialNames(db as never, { tenantId: w.tenant.id, connectionId: keyed.id })
    ).toEqual(['access', 'grant', 'refresh'])
    expect(await sentBy(keyed.id)).toEqual(['Bearer signed-in-access'])
  })

  it('a key renews a connection that was turned off, with no id named', async () => {
    const signed = await signIn(who, owner)
    await disconnectConnectionAs(scope(who), signed.id)
    expect((await useKey(who, owner)).id).toBe(signed.id)
  })
})

describe('an organisation that limits which accounts connect', () => {
  it('takes no key, which cannot say whose it is, not even over an allowed sign-in', async () => {
    const signed = await signIn('member', 'user')
    await updateInstallationAs(scope('admin'), 'hub', { policy: { allowedDomains: ['acme.com'] } })
    for (const extra of [{}, { connectionId: signed.id }]) {
      await expect(useKey('member', 'user', extra)).rejects.toMatchObject({
        statusCode: 403,
        code: 'account_not_allowed',
      })
    }
    expect(await sentBy(signed.id)).toEqual(['Bearer signed-in-access'])
  })
})

it('a member cannot connect the organisation with a key', async () => {
  await expect(useKey('member', 'org')).rejects.toMatchObject({ statusCode: 403 })
  // Nor put a key behind another person's sign-in.
  const theirs = await signIn('member', 'user')
  const other = scopeIn(w, 'member2', [], { units, cfg: withApp })
  await expect(
    startConnectionAs(other, 'hub', {
      method: 'api_key',
      owner: 'user',
      fields: { token: 'x' },
      connectionId: theirs.id,
    })
  ).rejects.toMatchObject({ statusCode: 404 })
})
