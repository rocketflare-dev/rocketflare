/**
 * The remote MCP servers' contracts and an installation's admin-entered address
 * (`src/integrations.ts`, `src/routes/integrations.ts`): what an admin may enter, what a new server
 * defaults to, what no response carries, and the audit row's shape. The tables' side (isolation,
 * the slug's unique index, the cascades) is `packages/kit-integrations/tests/api/integrations-mcp-tables.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import {
  addIntegrationMcpServerRequestSchema,
  integrationBaseUrlSchema,
  integrationMcpAuthSchema,
  integrationMcpExposureChangedSchema,
  integrationMcpServerSchema,
  integrationMcpServerSlugSchema,
  integrationMcpServerUrlSchema,
  integrationPolicySchema,
  isPublicHostname,
  mcpToolSideEffects,
  publicHttpsUrlProblem,
  updateIntegrationInstallationRequestSchema,
  updateIntegrationMcpPolicyRequestSchema,
  updateIntegrationMcpToolsRequestSchema,
} from '../../src/integrations'
import * as routes from '../../src/routes/integrations'

const REFUSED = [
  'http://mcp.acme.com/mcp',
  'https://mcp.acme.com:8443/mcp',
  'https://user:secret@mcp.acme.com/mcp',
  'https://token@mcp.acme.com/mcp',
  'https://localhost/mcp',
  'https://127.0.0.1/mcp',
  'https://10.0.0.8/mcp',
  'https://169.254.169.254/latest',
  'https://[::1]/mcp',
  'https://0x7f.1/mcp',
  'https://2130706433/mcp',
  'https://intranet/mcp',
  'https://tools.internal/mcp',
  'https://printer.local/mcp',
  'https://box.home.arpa/mcp',
  'ftp://mcp.acme.com/mcp',
  'not a url',
]

const SERVER = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'acme',
  title: 'Acme tracker',
  url: 'https://mcp.acme.com/mcp',
  auth: { kind: 'api_key', place: 'bearer' },
  ownership: 'org',
  trust: 'untrusted',
  toolsFetchedAt: null,
  toolCount: 0,
  exposedToolCount: 0,
  createdAt: '2026-12-22T00:00:00Z',
  updatedAt: '2026-12-22T00:00:00Z',
  createdByUserId: null,
  updatedByUserId: null,
}

describe('an address an admin enters', () => {
  it('R1 an admin-entered address is refused unless it is https, on the default port, with no user name, on a public host, by one rule for both kinds of address', () => {
    for (const value of REFUSED) {
      expect(publicHttpsUrlProblem(value), value).not.toBeNull()
      expect(integrationBaseUrlSchema.safeParse(value).success, value).toBe(false)
      expect(integrationMcpServerUrlSchema.safeParse(value).success, value).toBe(false)
    }
    expect(publicHttpsUrlProblem('https://mcp.acme.com/mcp')).toBeNull()
    // The default port is no port: the URL parser drops it.
    expect(integrationBaseUrlSchema.parse('https://jira.acme.com:443')).toBe(
      'https://jira.acme.com'
    )
    expect(isPublicHostname('jira.acme.com')).toBe(true)
    expect(isPublicHostname('jira.acme.com.')).toBe(true)
  })

  it('a base URL is kept whole, path and query, without a trailing slash; a fragment is refused', () => {
    expect(
      integrationBaseUrlSchema.parse(' https://Jira.Acme.com/secure/Dashboard.jspa?x=1 ')
    ).toBe('https://jira.acme.com/secure/Dashboard.jspa?x=1')
    expect(integrationBaseUrlSchema.parse('https://hooks.acme.com/services/T0/B0/')).toBe(
      'https://hooks.acme.com/services/T0/B0'
    )
    expect(integrationBaseUrlSchema.parse('https://jira.acme.com/')).toBe('https://jira.acme.com')
    expect(integrationBaseUrlSchema.safeParse('https://jira.acme.com/x#y').success).toBe(false)
  })

  it('a server URL keeps its path without a trailing slash, and refuses a query or a fragment', () => {
    expect(integrationMcpServerUrlSchema.parse('https://MCP.acme.com/v1/mcp/')).toBe(
      'https://mcp.acme.com/v1/mcp'
    )
    expect(integrationMcpServerUrlSchema.parse('https://mcp.acme.com')).toBe('https://mcp.acme.com')
    for (const value of [
      'https://mcp.acme.com/mcp?key=sk-1',
      'https://mcp.acme.com/mcp#x',
      'https://mcp.acme.com/mcp?',
    ]) {
      expect(integrationMcpServerUrlSchema.safeParse(value).success, value).toBe(false)
    }
  })

  it('an installation update takes a base URL through the same check, and null clears it', () => {
    expect(
      updateIntegrationInstallationRequestSchema.parse({ baseUrl: 'https://jira.acme.com/x' })
    ).toEqual({ baseUrl: 'https://jira.acme.com/x' })
    expect(updateIntegrationInstallationRequestSchema.parse({ baseUrl: null })).toEqual({
      baseUrl: null,
    })
    expect(
      updateIntegrationInstallationRequestSchema.safeParse({ baseUrl: 'http://10.0.0.1' }).success
    ).toBe(false)
  })
})

describe('adding a remote MCP server', () => {
  it('R2 a new server is untrusted and the organisation’s unless the admin says otherwise', () => {
    const added = addIntegrationMcpServerRequestSchema.parse({
      slug: 'acme',
      title: 'Acme tracker',
      url: 'https://mcp.acme.com/mcp',
      auth: { kind: 'none' },
    })
    expect(added.trust).toBe('untrusted')
    expect(added.ownership).toBe('org')
    expect(addIntegrationMcpServerRequestSchema.parse({ ...added, trust: 'trusted' }).trust).toBe(
      'trusted'
    )
  })

  it('a slug is one name part, so a tool name splits at its first underscore, and `mcp` is reserved', () => {
    for (const slug of ['acme', 'acme-tracker', 'a1', 'x'.repeat(24)]) {
      expect(integrationMcpServerSlugSchema.safeParse(slug).success, slug).toBe(true)
    }
    for (const slug of [
      'acme_tracker',
      'Acme',
      '1acme',
      '-acme',
      'acme-',
      'a--b',
      'mcp',
      'x'.repeat(25),
      '',
    ]) {
      expect(integrationMcpServerSlugSchema.safeParse(slug).success, slug).toBe(false)
    }
  })

  it('an API key goes as a bearer or in a named header that is not the transport’s or the protocol’s, and only with api_key sign-in', () => {
    expect(integrationMcpAuthSchema.safeParse({ kind: 'api_key', place: 'bearer' }).success).toBe(
      true
    )
    expect(
      integrationMcpAuthSchema.safeParse({
        kind: 'api_key',
        place: 'header',
        headerName: 'X-Api-Key',
      }).success
    ).toBe(true)
    for (const auth of [
      { kind: 'api_key', place: 'header' },
      { kind: 'api_key', place: 'bearer', headerName: 'X-Api-Key' },
      { kind: 'api_key', place: 'header', headerName: 'Cookie' },
      { kind: 'api_key', place: 'header', headerName: 'Mcp-Session-Id' },
      { kind: 'api_key', place: 'header', headerName: 'Bad Header' },
      { kind: 'api_key', place: 'query', headerName: 'key' },
      { kind: 'oauth2', clientSecret: 'x' },
    ]) {
      expect(integrationMcpAuthSchema.safeParse(auth).success, JSON.stringify(auth)).toBe(false)
    }
    expect(
      addIntegrationMcpServerRequestSchema.safeParse({
        slug: 'acme',
        title: 'Acme',
        url: 'https://mcp.acme.com/mcp',
        auth: { kind: 'none' },
        apiKey: 'sk-1',
      }).success
    ).toBe(false)
  })

  it('no response carries a credential: a key slipped into a server is dropped by its schema', () => {
    const parsed = integrationMcpServerSchema.parse({ ...SERVER, apiKey: 'sk-live-1', token: 't' })
    expect(JSON.stringify(parsed)).not.toContain('sk-live-1')
    expect(Object.keys(integrationMcpServerSchema.shape)).not.toContain('apiKey')
    expect(
      integrationMcpAuthSchema.safeParse({ kind: 'api_key', place: 'bearer', key: 'sk' }).success
    ).toBe(false)
  })
})

describe('tools, trust and the policy', () => {
  it('a tool with no readOnlyHint is a write, and the admin’s override wins over the server’s hint', () => {
    expect(mcpToolSideEffects({ readOnlyHint: null }, null)).toBe('write')
    expect(mcpToolSideEffects({ readOnlyHint: false }, null)).toBe('write')
    expect(mcpToolSideEffects({ readOnlyHint: true }, null)).toBe('read')
    expect(mcpToolSideEffects({ readOnlyHint: true }, 'write')).toBe('write')
    expect(mcpToolSideEffects({ readOnlyHint: null }, 'read')).toBe('read')
  })

  it('an exposure change names each tool once', () => {
    const tool = { name: 'search', exposed: true, sideEffects: null }
    expect(updateIntegrationMcpToolsRequestSchema.safeParse({ tools: [tool] }).success).toBe(true)
    expect(updateIntegrationMcpToolsRequestSchema.safeParse({ tools: [tool, tool] }).success).toBe(
      false
    )
    expect(updateIntegrationMcpToolsRequestSchema.safeParse({ tools: [] }).success).toBe(false)
  })

  it('R7 the MCP server policy is the organisation’s own setting, not an installation’s', () => {
    expect(updateIntegrationMcpPolicyRequestSchema.parse({ mcpServers: 'trusted_only' })).toEqual({
      mcpServers: 'trusted_only',
    })
    expect(updateIntegrationMcpPolicyRequestSchema.safeParse({ mcpServers: 'all' }).success).toBe(
      false
    )
    expect(Object.keys(integrationPolicySchema.shape)).not.toContain('mcpServers')
    expect(routes.updateIntegrationMcpPolicyRoute.path).toBe('/api/integrations/mcp/policy')
    expect(routes.updateIntegrationMcpPolicyRoute.errors?.map(e => e.status)).toContain(403)
  })

  it('the exposure audit row carries the trust and each changed tool, before and after', () => {
    const data = {
      serverId: SERVER.id,
      slug: 'acme',
      trust: { before: 'untrusted', after: 'trusted' },
      tools: [
        { name: 'search', before: null, after: { exposed: true, sideEffects: null } },
        { name: 'delete', before: { exposed: true, sideEffects: 'write' }, after: null },
      ],
    }
    expect(integrationMcpExposureChangedSchema.parse(data)).toEqual(data)
    expect(
      integrationMcpExposureChangedSchema.safeParse({ ...data, trust: { before: 'untrusted' } })
        .success
    ).toBe(false)
  })
})

describe('the routes', () => {
  const mcpRoutes = Object.values(routes).filter(r => r.path.startsWith('/api/integrations/mcp/'))

  it('R2 every way to manage a server is a route beside the foundation’s, and every change names its 403', () => {
    expect(mcpRoutes.map(r => `${r.method} ${r.path}`).sort()).toEqual([
      'DELETE /api/integrations/mcp/servers/:id',
      'GET /api/integrations/mcp/policy',
      'GET /api/integrations/mcp/servers',
      'GET /api/integrations/mcp/servers/:id/tools',
      'POST /api/integrations/mcp/servers',
      'POST /api/integrations/mcp/servers/:id/connections',
      'POST /api/integrations/mcp/servers/:id/tools/refresh',
      'PUT /api/integrations/mcp/policy',
      'PUT /api/integrations/mcp/servers/:id/tools',
      'PUT /api/integrations/mcp/servers/:id/trust',
    ])
    expect(new Set(Object.values(routes).map(r => r.id)).size).toBe(Object.values(routes).length)
    for (const route of mcpRoutes) {
      const statuses = route.errors?.map(e => e.status) ?? []
      expect(statuses, route.id).toContain(404) // dark without the flag
      if (route.method !== 'GET' || route.path.endsWith('/tools')) {
        expect(statuses, route.id).toContain(403)
      }
    }
  })
})
