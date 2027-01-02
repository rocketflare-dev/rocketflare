/**
 * The MCP administration rules no request can show (`src/admin.ts`). The mounts answer the dark 404
 * too, and an app may rewrite or drop a mount, so the service's own flag check is asked here: it
 * comes before the ability, the session and the database (the handle throws on any use). Who may
 * do what, and in which organisation: `ai-routes-guards`, `mcp-settings`, `mcp-oauth-admission`.
 */
import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { describe, expect, it } from 'vitest'
import {
  getMcpSettingsAs,
  listMcpToolCallsAs,
  listMcpToolsAs,
  listMyMcpConnectionsAs,
  listTenantMcpConnectionsAs,
  mcpSettingsEvents,
  revokeAllTenantMcpConnectionsAs,
  revokeMyMcpConnectionAs,
  revokeTenantMcpConnectionAs,
  updateMcpSettingsAs,
} from '../../src/admin'
import { DEFAULT_MCP_SETTINGS } from '../../src/internal/settings'

const env = mcpTestEnv()
const cfg = loadConfig(env)
const dark = loadConfig(createTestEnv({ FEATURES_DISABLED: 'mcp' }))
const units = kit.units
const TENANT = '00000000-0000-4000-8000-0000000000aa'
const BAD = 'not-a-uuid'
const DARK = { statusCode: 404, code: 'feature_disabled' }

const db = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the gates (${String(prop)})`)
  },
})

/** Somebody of an organisation without the `mcp` flag. */
function authFor(role: 'owner' | 'member', isGlobalAdmin = false, session = 'test-session') {
  return {
    user: { id: '00000000-0000-4000-8000-000000000001' },
    tenantId: TENANT,
    tenantUser: { role },
    tenant: { id: TENANT, name: 'A', slug: 'a' },
    session: { id: session },
    accessRequestStatus: null,
    ability: buildAbility({ role, isGlobalAdmin, features: [], domainRoles: {} }, units),
    isGlobalAdmin,
    features: [],
    groups: [],
    domainRoles: {},
    domains: [],
    grantedDomains: [],
  } as unknown as AuthContext
}

describe('the flag comes first', () => {
  it("an organisation's surface is dark without the tenant flag, for every caller", async () => {
    for (const auth of [
      authFor('owner'),
      authFor('member', true),
      { ...authFor('owner'), ability: emptyAbility() },
    ]) {
      const deps = { db, tenantId: TENANT, auth }
      for (const call of [
        () => getMcpSettingsAs({ ...deps, cfg }),
        () => updateMcpSettingsAs({ ...deps, cfg, defer: () => {} }, { enabled: true }),
        () =>
          listMcpToolsAs({
            ...deps,
            cfg,
            env,
            platform: testPlatform(env),
            units: testHost.units,
            contracts: testHost.contracts,
          }),
        () => listMcpToolCallsAs(deps, { limit: 10 }),
        () => listTenantMcpConnectionsAs({ ...deps, cfg }, 'live'),
        () => revokeTenantMcpConnectionAs(deps, BAD),
        () => revokeAllTenantMcpConnectionsAs(deps),
      ]) {
        await expect(call()).rejects.toMatchObject(DARK)
      }
    }
  })

  it("a person's own connections are dark where the deployment does not ship MCP, before the session check", async () => {
    const auth = authFor('owner', false, 'api-key:x')
    for (const call of [
      () => listMyMcpConnectionsAs({ db, cfg: dark, units, auth }, 'live'),
      () => revokeMyMcpConnectionAs({ db, cfg: dark, units, auth }, BAD),
    ]) {
      await expect(call()).rejects.toMatchObject(DARK)
    }
  })
})

describe('the activity of a settings change', () => {
  it('names each kind of change once', () => {
    const before = DEFAULT_MCP_SETTINGS
    expect(mcpSettingsEvents(before, before)).toEqual([])
    expect(
      mcpSettingsEvents(before, {
        ...before,
        enabled: true,
        exposure: 'selected',
        exposedTools: ['a'],
        connectPolicy: 'groups',
        connectGroupIds: ['g'],
      }).map(e => e.type)
    ).toEqual(['mcp.enabled', 'mcp.exposure_changed', 'mcp.connect_policy_changed'])
  })
})
