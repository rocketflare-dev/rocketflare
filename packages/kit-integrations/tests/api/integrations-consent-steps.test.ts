/**
 * Multi-step consent: the redirect of an admin-consent flow is a claim (its `tenant` is whatever the
 * browser sent), so a provider may answer `{ continue: { url, state } }` and prove the tenant on a
 * second sign-in (m365: an `id_token`, its `tid`, the nonce and an admin role). The kit signs the
 * next step, follows it from the callback, hands the result back to the hook and binds the tenant
 * only after the proof. A fake vendor stands in for Entra; nothing here is a plugin's.
 *
 * R1 and R2 are the person's own rules: a foundation that makes an integration quick and safe to
 * build (the hook gets what it needs and nothing can bind a tenant it did not prove), and one an
 * operator can manage (a refusal leaves nothing to clean up and tells the person what to do).
 */
import { integrationConnections, integrationInstallations } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { finishCallback } from '../../src/callback'
import { startConnectAs, stepConnectAs } from '../../src/connect'
import { defineIntegration, oauth2Auth } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import type { IntegrationUnit } from '../../src/registry'
import { fakeVendor, json, tokens } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

describe('a vendor that sends the person back with nothing', () => {
  const said = (code: string) => `${code}: words of the vendor’s own. Trace ID: 0`
  it.each([
    ['consent_required', undefined, 'consent_refused'],
    ['access_denied', said('AADSTS90094'), 'consent_refused'],
    ['access_denied', said('AADSTS90095'), 'consent_refused'],
    ['interaction_required', said('AADSTS65001'), 'consent_refused'],
    ['invalid_client', said('AADSTS65001'), 'consent_refused'],
    // A person who said no.
    ['access_denied', said('AADSTS65004'), 'access_denied'],
    ['consent_required', said('AADSTS65004'), 'access_denied'],
    ['access_denied', undefined, 'access_denied'],
    // Another step was needed (a second factor), or a longer code that only starts the same.
    ['interaction_required', said('AADSTS50076'), 'access_denied'],
    ['access_denied', said('AADSTS650011'), 'access_denied'],
    ['server_error', undefined, 'access_denied'],
  ])('%s, %s: %s', async (error, error_description, expected) => {
    const w = await world(db)
    const scope = scopeIn(w, 'admin')
    await updateInstallationAs(scope, 'zed', { enabled: true })
    const { url } = await startConnectAs(scope, {
      integrationId: 'zed',
      owner: 'org',
      flow: 'auth_code',
      redirectUri: REDIRECT,
    })
    const state = new URL(url).searchParams.get('state') as string
    const query = { state, error, ...(error_description && { error_description }) }
    expect(await finishCallback(scope as never, query, cfgZ as never)).toBe(
      `/settings/integrations?integration_error=${expected}`
    )
  })
})
const REDIRECT = 'https://app.example.com/api/integrations/callback'
const ADMIN_ROLE = '62e90394-69f5-4237-9190-012177145e10'

/** What the vendor's second-step token endpoint says about the person who signed in. */
interface Claims {
  tid: string
  nonce: string
  wids: string[]
}

/** A tenant-proving consent in two steps, shaped as m365's was: the vendor's own answer is the proof. */
const ent = defineIntegration({
  id: 'ent',
  title: 'Ent',
  description: 'A vendor whose consent redirect is only a claim.',
  hosts: ['login.ent.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.ent.example.com/{tenant}/authorize',
      tokenUrl: 'https://login.ent.example.com/{tenant}/token',
      adminConsentUrl: 'https://login.ent.example.com/consent',
      scopes: ['ent/.default'],
      pkce: true,
      flows: ['admin_consent'],
      operatorApp: { clientIdKey: 'ENT_CLIENT_ID', clientSecretKey: 'ENT_CLIENT_SECRET' },
    }),
  ],
  ownership: 'org',
  async completeConsent({ params, redirectUri, app, fetch, nonce, continuation }) {
    if (params.error) throw new Error(params.error)
    if (!continuation) {
      if (params.admin_consent !== 'True' || !params.tenant) throw new Error('not consented')
      const url = new URL(`https://login.ent.example.com/${params.tenant}/authorize`)
      url.searchParams.set('client_id', app.clientId)
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('nonce', nonce)
      return { continue: { url: url.toString(), state: { tenant: params.tenant } } }
    }
    const tenant = continuation.tenant ?? ''
    if (!params.code) throw new Error('no sign-in')
    const res = await fetch(`https://login.ent.example.com/${tenant}/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: redirectUri,
        client_id: app.clientId,
        client_secret: app.clientSecret ?? '',
      }),
    })
    const claims = ((await res.json()) as { claims: Claims }).claims
    if (claims.tid !== tenant) throw new Error('wrong tenant')
    if (claims.nonce !== nonce) throw new Error('wrong nonce')
    if (!claims.wids.includes(ADMIN_ROLE)) throw new Error('not an administrator')
    return { externalTenantId: tenant }
  },
})

const units = [
  { id: 'fixture-ent', kind: 'plugin', integrations: [ent] },
] as unknown as readonly IntegrationUnit[]
// The vendor's answer needs the nonce the kit minted, which only the first step's URL shows.
let lastNonce = ''
const claimsFor = (tenant: string): Claims => ({
  tid: tenant,
  nonce: lastNonce,
  wids: [ADMIN_ROLE],
})
const cfgEnt = { ...cfgZ, ENT_CLIENT_ID: 'ent-client', ENT_CLIENT_SECRET: 'ent-secret' }

/** The vendor: a second-step sign-in answers with `claims` (a function of the nonce asked for). */
function entVendor(claims: () => Claims) {
  const vendor = fakeVendor(call => {
    if (call.url.pathname.endsWith('/authorize')) return json({})
    const body = new URLSearchParams(call.body ?? '')
    if (body.get('grant_type') === 'authorization_code') {
      return json({ claims: claims() })
    }
    return tokens('app-token', { scope: 'ent/.default' })
  })
  return vendor
}

async function entScope(w: World, fetchImpl: typeof fetch) {
  const scope = {
    ...scopeIn(w, 'admin', [], { units, cfg: cfgEnt as never }),
    client: { fetch: fetchImpl },
  }
  await updateInstallationAs(scope, 'ent', { enabled: true, policy: {} })
  return scope
}

async function begin(scope: Awaited<ReturnType<typeof entScope>>) {
  const url = new URL(
    (
      await startConnectAs(scope, {
        integrationId: 'ent',
        owner: 'org',
        flow: 'admin_consent',
        redirectUri: REDIRECT,
      })
    ).url
  )
  return url.searchParams.get('state') as string
}

/** Step one: the consent redirect, answered by the vendor's `admin_consent=True&tenant=…`. */
async function firstStep(scope: Awaited<ReturnType<typeof entScope>>, tenant: string) {
  const state = await begin(scope)
  const step = await stepConnectAs(scope, {
    state,
    params: { admin_consent: 'True', tenant },
  })
  if (!('continueAt' in step)) throw new Error('expected a further step')
  const next = new URL(step.continueAt)
  lastNonce = next.searchParams.get('nonce') as string
  return { first: state, next, state2: next.searchParams.get('state') as string }
}

async function bound(w: World) {
  const [installation] = await db
    .select()
    .from(integrationInstallations)
    .where(eq(integrationInstallations.tenantId, w.tenant.id))
  const connections = await db
    .select()
    .from(integrationConnections)
    .where(eq(integrationConnections.tenantId, w.tenant.id))
  return { tenant: installation?.externalTenantId ?? null, connections: connections.length }
}

describe('multi-step consent', () => {
  it('two-step consent binds the tenant only after the second step proves it', async () => {
    const w = await world(db)
    const TENANT = crypto.randomUUID()
    const vendor = entVendor(() => claimsFor(TENANT))
    const scope = await entScope(w, vendor.fetch)
    const { next, state2 } = await firstStep(scope, TENANT)
    // The browser is sent to the vendor's own sign-in on a declared host, with the nonce, the
    // redirect URI and a fresh signed state; nothing is bound yet.
    expect(next.host).toBe('login.ent.example.com')
    expect(next.pathname).toBe(`/${TENANT}/authorize`)
    expect(next.searchParams.get('client_id')).toBe('ent-client')
    expect(next.searchParams.get('redirect_uri')).toBe(REDIRECT)
    expect(next.searchParams.get('nonce')).toMatch(/^[0-9a-f-]{36}$/)
    expect(await bound(w)).toEqual({ tenant: null, connections: 0 })
    expect(vendor.calls.filter(c => c.url.pathname.endsWith('/token'))).toHaveLength(0)

    const done = await stepConnectAs(scope, { state: state2, params: { code: 'c-1' } })
    expect(done).toMatchObject({ connected: { integrationId: 'ent', ownerType: 'org' } })
    expect(await bound(w)).toEqual({ tenant: TENANT, connections: 1 })
    // The hook's `fetch` went to the vendor's host with the app's own credentials.
    const exchange = vendor.calls.find(
      c => new URLSearchParams(c.body ?? '').get('grant_type') === 'authorization_code'
    )
    expect(new URLSearchParams(exchange?.body ?? '').get('client_secret')).toBe('ent-secret')
  })

  it('the next step is signed for five minutes, bound to the organisation, the person and the installation', async () => {
    const w = await world(db)
    const TENANT = crypto.randomUUID()
    const scope = await entScope(w, entVendor(() => claimsFor(TENANT)).fetch)
    const { state2 } = await firstStep(scope, TENANT)
    const body = JSON.parse(
      atob((state2.split('.')[0] as string).replace(/-/g, '+').replace(/_/g, '/'))
    )
    expect(body).toMatchObject({
      tenantId: w.tenant.id,
      userId: w.people.admin.id,
      integrationId: 'ent',
      flow: 'admin_consent',
    })
    expect(body.cont.data).toEqual({ tenant: TENANT })
    const ttl = body.exp - Math.floor(Date.now() / 1000)
    expect(ttl).toBeGreaterThan(240)
    expect(ttl).toBeLessThanOrEqual(300)
    // Another person in the same organisation cannot follow it.
    await expect(
      stepConnectAs(scopeIn(w, 'member', [], { units, cfg: cfgEnt as never }), {
        state: state2,
        params: { code: 'c' },
      })
    ).rejects.toMatchObject({ code: 'state_mismatch' })
    expect(await bound(w)).toEqual({ tenant: null, connections: 0 })
  })

  it('a tampered continuation is refused and nothing is bound', async () => {
    const w = await world(db)
    const TENANT = crypto.randomUUID()
    const scope = await entScope(w, entVendor(() => claimsFor(TENANT)).fetch)
    const { state2 } = await firstStep(scope, TENANT)
    const [body, sig] = state2.split('.') as [string, string]
    // Swap the tenant the hook asked to have back for another one, keeping the old signature.
    const forged = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')))
    forged.cont.data.tenant = 'aaaaaaaa-2222-4333-8444-555555555555'
    const swapped = btoa(JSON.stringify(forged))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    await expect(
      stepConnectAs(scope, { state: `${swapped}.${sig}`, params: { code: 'c' } })
    ).rejects.toMatchObject({ code: 'invalid_state' })
    await expect(
      stepConnectAs(scope, { state: `${body}.${sig.slice(0, -2)}AA`, params: { code: 'c' } })
    ).rejects.toMatchObject({ code: 'invalid_state' })
    expect(await bound(w)).toEqual({ tenant: null, connections: 0 })
  })

  it('a replayed continuation is refused, whether or not its first use bound anything', async () => {
    const w = await world(db)
    const TENANT = crypto.randomUUID()
    const good = entVendor(() => claimsFor(TENANT))
    const scope = await entScope(w, good.fetch)
    const first = await firstStep(scope, TENANT)
    await stepConnectAs(scope, { state: first.state2, params: { code: 'c-1' } })
    const before = await bound(w)
    await expect(
      stepConnectAs(scope, { state: first.state2, params: { code: 'c-1' } })
    ).rejects.toMatchObject({ code: 'invalid_state' })
    expect(await bound(w)).toEqual(before)

    // A first use that failed the proof spends it too: the same link cannot be retried.
    const v = await world(db)
    const bad = entVendor(() => ({ tid: TENANT, nonce: 'someone-elses', wids: [ADMIN_ROLE] }))
    const second = await entScope(v, bad.fetch)
    const again = await firstStep(second, TENANT)
    await expect(
      stepConnectAs(second, { state: again.state2, params: { code: 'c' } })
    ).rejects.toMatchObject({ code: 'consent_refused' })
    const good2 = { ...second, client: { fetch: entVendor(() => claimsFor(TENANT)).fetch } }
    await expect(
      stepConnectAs(good2, { state: again.state2, params: { code: 'c' } })
    ).rejects.toMatchObject({ code: 'invalid_state' })
    expect(await bound(v)).toEqual({ tenant: null, connections: 0 })
  })

  it('a wrong nonce, another tenant or a missing admin claim is refused and nothing is bound', async () => {
    const TENANT = crypto.randomUUID()
    for (const claims of [
      () => ({ tid: TENANT, nonce: 'not-the-nonce', wids: [ADMIN_ROLE] }),
      () => ({ ...claimsFor('bbbbbbbb-2222-4333-8444-555555555555') }),
      () => ({ ...claimsFor(TENANT), wids: [] }),
    ]) {
      const w = await world(db)
      const scope = await entScope(w, entVendor(claims).fetch)
      const { state2 } = await firstStep(scope, TENANT)
      await expect(
        stepConnectAs(scope, { state: state2, params: { code: 'c' } })
      ).rejects.toMatchObject({ code: 'consent_refused' })
      expect(await bound(w)).toEqual({ tenant: null, connections: 0 })
    }
  })

  it('one extra step at most, and only to a host the integration declared', async () => {
    const w = await world(db)
    const TENANT = crypto.randomUUID()
    const endless = defineIntegration({
      ...ent,
      id: 'endless',
      completeConsent: async ({ nonce }) => ({
        continue: { url: `https://login.ent.example.com/x?nonce=${nonce}` },
      }),
    })
    const offsite = defineIntegration({
      ...ent,
      id: 'offsite',
      completeConsent: async () => ({ continue: { url: 'https://evil.example.net/x' } }),
    })
    const many = [
      { id: 'fixture-many', kind: 'plugin', integrations: [endless, offsite] },
    ] as unknown as readonly IntegrationUnit[]
    const scope = {
      ...scopeIn(w, 'admin', [], { units: many, cfg: cfgEnt as never }),
      client: { fetch: entVendor(() => claimsFor(TENANT)).fetch },
    }
    for (const id of ['endless', 'offsite']) {
      await updateInstallationAs(scope, id, { enabled: true, policy: {} })
    }
    const start = async (id: string) =>
      new URL(
        (
          await startConnectAs(scope, {
            integrationId: id,
            owner: 'org',
            flow: 'admin_consent',
            redirectUri: REDIRECT,
          })
        ).url
      ).searchParams.get('state') as string
    const params = { admin_consent: 'True', tenant: TENANT }
    const step = await stepConnectAs(scope, { state: await start('endless'), params })
    const next = 'continueAt' in step ? step.continueAt : ''
    expect(next).toContain('login.ent.example.com')
    await expect(
      stepConnectAs(scope, {
        state: new URL(next).searchParams.get('state') as string,
        params,
      })
    ).rejects.toMatchObject({ code: 'consent_refused' })
    await expect(
      stepConnectAs(scope, { state: await start('offsite'), params })
    ).rejects.toMatchObject({ code: 'consent_refused' })
  })

  it('R1 a provider gets the redirect URI, the app, a pinned fetch and a nonce, and the callback follows the step', async () => {
    const w = await world(db)
    const TENANT = crypto.randomUUID()
    const scope = await entScope(w, entVendor(() => claimsFor(TENANT)).fetch)
    const pending: Promise<unknown>[] = []
    const callbackScope = { ...scope, defer: (p: () => Promise<unknown>) => void pending.push(p()) }
    const state = await begin(scope)
    // The callback route's own service: a consent step answers WHERE TO SEND THE BROWSER next.
    const where = await finishCallback(
      callbackScope as never,
      {
        state,
        admin_consent: 'True',
        tenant: TENANT,
      },
      cfgEnt as never
    )
    const next = new URL(where)
    expect(next.host).toBe('login.ent.example.com')
    lastNonce = next.searchParams.get('nonce') as string
    const done = await finishCallback(
      callbackScope as never,
      {
        state: next.searchParams.get('state') as string,
        code: 'c-1',
      },
      cfgEnt as never
    )
    expect(done).toBe('/settings/integrations?connected=ent')
    expect(await bound(w)).toEqual({ tenant: TENANT, connections: 1 })
    await Promise.all(pending)
  })

  it('R2 a refused consent is a plain code on Settings, leaves nothing to clean up and may be started again', async () => {
    const w = await world(db)
    const TENANT = crypto.randomUUID()
    const vendor = entVendor(() => ({ tid: TENANT, nonce: 'wrong', wids: [] }))
    const scope = await entScope(w, vendor.fetch)
    const callbackScope = { ...scope, defer: () => undefined }
    const state = await begin(scope)
    const where = await finishCallback(
      callbackScope as never,
      {
        state,
        admin_consent: 'True',
        tenant: TENANT,
      },
      cfgEnt as never
    )
    const refused = await finishCallback(
      callbackScope as never,
      {
        state: new URL(where).searchParams.get('state') as string,
        code: 'c-1',
      },
      cfgEnt as never
    )
    expect(refused).toBe('/settings/integrations?integration_error=consent_refused')
    expect(await bound(w)).toEqual({ tenant: null, connections: 0 })
    // The admin starts again from Settings; the earlier link is dead, a fresh one works.
    const again = await firstStep(scope, TENANT)
    expect(again.next.host).toBe('login.ent.example.com')
  })
})
